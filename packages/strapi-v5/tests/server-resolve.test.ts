import { describe, expect, it, vi } from 'vitest';
import serverPlugin from '../server/src';
import { createV5ResolvePort } from '../server/src/services/resolve';
import { V5_COMPONENTS, V5_CONTENT_TYPES } from './fixtures/strapi-v5-schema';

interface FakePermissionChecker {
  can: { read: (entity?: unknown) => boolean };
  cannot: { read: (entity?: unknown) => boolean };
  sanitizedQuery: { read: (query: Record<string, unknown>) => Promise<Record<string, unknown>> };
  sanitizeOutput: (entity: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

interface FakeResolveStrapiOptions {
  documents?: Record<string, Record<string, unknown>[]>;
  uploadFiles?: Record<string, unknown>[];
  canReadModel?: boolean | ((modelUid: string) => boolean);
  canReadEntity?: (modelUid: string, entity: Record<string, unknown>) => boolean;
  sanitizeOutput?: (modelUid: string, entity: Record<string, unknown>) => Record<string, unknown>;
  componentConfigurations?: Record<string, Record<string, unknown>>;
}

function createFakeStrapi(options: FakeResolveStrapiOptions = {}) {
  const {
    documents = {},
    uploadFiles = [],
    canReadModel = true,
    canReadEntity = () => true,
    sanitizeOutput = (_uid, entity) => entity,
    componentConfigurations = {},
  } = options;

  const docFindManyCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];
  const dbQueryFindManyCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];
  const sanitizedQueryCalls: Array<{ model: string; query: Record<string, unknown> }> = [];

  const checkModelRead = (modelUid: string): boolean =>
    typeof canReadModel === 'function' ? canReadModel(modelUid) : canReadModel;

  const permissionCheckerFactory = vi.fn(({ model }: { userAbility: unknown; model: string }) => {
    const checker: FakePermissionChecker = {
      can: {
        read: (entity?: unknown) =>
          entity
            ? checkModelRead(model) && canReadEntity(model, entity as Record<string, unknown>)
            : checkModelRead(model),
      },
      cannot: {
        read: (entity?: unknown) =>
          entity
            ? !(checkModelRead(model) && canReadEntity(model, entity as Record<string, unknown>))
            : !checkModelRead(model),
      },
      sanitizedQuery: {
        read: async (query: Record<string, unknown>) => {
          sanitizedQueryCalls.push({ model, query });
          return query;
        },
      },
      sanitizeOutput: async (entity: Record<string, unknown>) => sanitizeOutput(model, entity),
    };
    return checker;
  });

  const strapi = {
    contentTypes: V5_CONTENT_TYPES,
    components: V5_COMPONENTS,
    getModel: (uid: string) =>
      (V5_CONTENT_TYPES as Record<string, unknown>)[uid] ??
      (V5_COMPONENTS as Record<string, unknown>)[uid],
    config: {
      get: (key: string, defaultVal?: unknown) => {
        if (key === 'plugin::component-copier') {
          return { ...serverPlugin.config.default };
        }
        return defaultVal;
      },
    },
    plugin: (name: string) => {
      if (name === 'content-manager') {
        return {
          service: (serviceName: string) => {
            if (serviceName === 'permission-checker') {
              return { create: permissionCheckerFactory };
            }
            if (serviceName === 'components') {
              return {
                findConfiguration: async (component: { uid: string }) => {
                  const cfg = componentConfigurations[component.uid];
                  return cfg ? structuredClone(cfg) : { uid: component.uid, metadatas: {} };
                },
              };
            }
            throw new Error(`Unexpected CM service: ${serviceName}`);
          },
        };
      }
      if (name === 'component-copier') {
        return {
          service: (serviceName: string) => {
            if (serviceName === 'copier') {
              return serverPlugin.services.copier({ strapi: strapi as never });
            }
            throw new Error(`Unexpected plugin service: ${serviceName}`);
          },
        };
      }
      throw new Error(`Unexpected plugin: ${name}`);
    },
    db: {
      query: (uid: string) => ({
        findMany: async (params: Record<string, unknown>) => {
          dbQueryFindManyCalls.push({ uid, params });
          if (uid !== 'plugin::upload.file') {
            return [];
          }
          const where = (params['where'] ?? {}) as Record<string, unknown>;
          const idFilter = where['id'] as { $in?: number[] } | undefined;
          const allowedIds = Array.isArray(idFilter?.$in) ? new Set(idFilter.$in) : null;
          const select = Array.isArray(params['select']) ? (params['select'] as string[]) : null;

          return uploadFiles
            .filter((file) => !allowedIds || allowedIds.has(Number(file['id'])))
            .map((file) => {
              if (!select) {
                return { ...file };
              }
              const projected: Record<string, unknown> = {};
              for (const field of select) {
                if (field in file) {
                  projected[field] = file[field];
                }
              }
              return projected;
            });
        },
      }),
    },
    documents: (uid: string) => ({
      findOne: async () => null,
      findFirst: async () => null,
      findMany: async (params: Record<string, unknown>) => {
        docFindManyCalls.push({ uid, params });
        const list = documents[uid] ?? [];
        const filters = (params['filters'] ?? {}) as Record<string, unknown>;
        const docIdFilter = filters['documentId'] as { $in?: string[] } | undefined;
        const idFilter = filters['id'] as { $in?: number[] } | undefined;
        const allowedDocIds = Array.isArray(docIdFilter?.$in) ? new Set(docIdFilter.$in) : null;
        const allowedIds = Array.isArray(idFilter?.$in) ? new Set(idFilter.$in) : null;
        const fields = Array.isArray(params['fields']) ? (params['fields'] as string[]) : null;

        return list
          .filter((doc) => {
            const matchDocId =
              !allowedDocIds ||
              (typeof doc['documentId'] === 'string' && allowedDocIds.has(doc['documentId']));
            const matchId = !allowedIds || allowedIds.has(Number(doc['id']));
            const matchLocale =
              params['locale'] === undefined || doc['locale'] === params['locale'];
            const matchStatus =
              params['status'] === undefined || doc['status'] === params['status'];
            return matchDocId && matchId && matchLocale && matchStatus;
          })
          .map((doc) => {
            if (!fields) {
              return { ...doc };
            }
            const projected: Record<string, unknown> = {};
            for (const field of fields) {
              if (field in doc) {
                projected[field] = doc[field];
              }
            }
            // Preserve ownerId if present for row-level RBAC evaluation on the entity
            if ('ownerId' in doc) {
              projected['ownerId'] = doc['ownerId'];
            }
            return projected;
          });
      },
    }),
  };

  return {
    strapi,
    docFindManyCalls,
    dbQueryFindManyCalls,
    sanitizedQueryCalls,
    permissionCheckerFactory,
  };
}

function createFakeCtx(body: unknown, userAbility: unknown = { can: true }) {
  const ctx = {
    request: { body },
    state: { userAbility },
    status: 200,
    body: undefined as unknown,
    badRequest: vi.fn((msg?: string) => {
      ctx.status = 400;
      ctx.body = { error: { status: 400, message: msg ?? 'Bad Request' } };
    }),
    forbidden: vi.fn((msg?: string) => {
      ctx.status = 403;
      ctx.body = { error: { status: 403, message: msg ?? 'Forbidden' } };
    }),
    notFound: vi.fn((msg?: string) => {
      ctx.status = 404;
      ctx.body = { error: { status: 404, message: msg ?? 'Not Found' } };
    }),
  };
  return ctx;
}


const USER_ABILITY = { can: () => true };

function queryFor(
  overrides: Partial<Parameters<ReturnType<typeof createV5ResolvePort>['findRelationTargets']>[0]>,
) {
  return {
    targetUid: 'api::article.article',
    ids: [],
    documentIds: [],
    localized: true,
    sourceLocale: 'en',
    targetLocale: null,
    ...overrides,
  };
}

describe('Strapi v5 resolve port', () => {
  describe('findMediaAssets', () => {
    it('looks Media Assets up by numeric id in plugin::upload.file, never through the Document Service', async () => {
      const fake = createFakeStrapi({
        uploadFiles: [
          { id: 101, name: 'hero.png', url: '/uploads/hero.png', mime: 'image/png', secret: 'x' },
          { id: 102, name: 'other.png', url: '/uploads/other.png', mime: 'image/png' },
        ],
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const assets = await port.findMediaAssets([101, 404]);

      expect(assets).toEqual([
        expect.objectContaining({ id: 101, name: 'hero.png', url: '/uploads/hero.png' }),
      ]);
      expect(assets[0]).not.toHaveProperty('secret');
      expect(fake.dbQueryFindManyCalls).toEqual([
        expect.objectContaining({
          uid: 'plugin::upload.file',
          params: expect.objectContaining({ where: { id: { $in: [101, 404] } } }),
        }),
      ]);
      expect(fake.docFindManyCalls).toHaveLength(0);
    });

    it('returns no Media Assets, without querying, when the editor cannot read the Media Library', async () => {
      const fake = createFakeStrapi({
        canReadModel: (uid) => uid !== 'plugin::upload.file',
        uploadFiles: [{ id: 101, name: 'confidential.pdf', url: '/uploads/confidential.pdf' }],
      });
      const port = createV5ResolvePort(fake.strapi as never, {
        userAbility: {
          can: (action: string) =>
            action !== 'plugin::upload.read' && action !== 'plugin::upload.assets.download',
        },
      });

      expect(await port.findMediaAssets([101])).toEqual([]);
      expect(fake.dbQueryFindManyCalls).toHaveLength(0);
    });
  });

  describe('findRelationTargets, looked up as-is', () => {
    it('finds targets by documentId in the source locale and requested status with a minimal projection, keyed by documentId', async () => {
      const fake = createFakeStrapi({
        documents: {
          'api::article.article': [
            { id: 11, documentId: 'art-lead', title: 'Lead Published', body: 'long', locale: 'en', status: 'published', publishedAt: '2026-11-01T10:00:00.000Z' },
            { id: 99, documentId: 'art-lead', title: 'Lead Draft', locale: 'en', status: 'draft', publishedAt: null },
            { id: 12, documentId: 'art-lead', title: 'Lead TR', locale: 'tr', status: 'published', publishedAt: '2026-11-01T10:00:00.000Z' },
          ],
        },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const lookup = await port.findRelationTargets(
        queryFor({ ids: [99, 13], documentIds: ['art-lead', 'art-deleted'], status: 'published' }),
      );

      expect(lookup).toEqual({
        found: {
          'art-lead': {
            id: 11,
            documentId: 'art-lead',
            mainField: 'Lead Published',
            publishedAt: '2026-11-01T10:00:00.000Z',
            locale: 'en',
          },
        },
        missingLocalization: [],
      });
      expect(fake.docFindManyCalls).toEqual([
        {
          uid: 'api::article.article',
          params: {
            filters: { documentId: { $in: ['art-lead', 'art-deleted'] } },
            locale: 'en',
            status: 'published',
            fields: ['id', 'documentId', 'title', 'publishedAt', 'locale'],
          },
        },
      ]);
      for (const call of fake.sanitizedQueryCalls) {
        expect(call.query).not.toHaveProperty('fields');
        expect(call.query).not.toHaveProperty('populate');
      }
    });

    it('defaults to the draft status, and sends neither locale nor status for a non-localized target without draft and publish', async () => {
      const fake = createFakeStrapi({
        documents: {
          'api::author.author': [
            { id: 31, documentId: 'auth-ada', fullName: 'Ada', locale: 'en', status: 'draft', publishedAt: null },
          ],
          'api::category.category': [{ id: 21, documentId: 'cat-tech', name: 'Technology', slug: 'tech' }],
        },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const authors = await port.findRelationTargets(
        queryFor({ targetUid: 'api::author.author', documentIds: ['auth-ada'] }),
      );
      const categories = await port.findRelationTargets(
        queryFor({ targetUid: 'api::category.category', documentIds: ['cat-tech'], localized: false }),
      );

      expect(authors.found['auth-ada']).toMatchObject({ id: 31, mainField: 'Ada' });
      expect(categories.found).toEqual({
        'cat-tech': { id: 21, documentId: 'cat-tech', mainField: 'Technology' },
      });
      expect(fake.docFindManyCalls.map((c) => [c.uid, c.params['locale'], c.params['status'], c.params['fields']])).toEqual([
        ['api::author.author', 'en', 'draft', ['id', 'documentId', 'fullName', 'publishedAt', 'locale']],
        ['api::category.category', undefined, undefined, ['id', 'documentId', 'name']],
      ]);
    });

    it('falls back to an id lookup keyed by id when no documentIds are given', async () => {
      const fake = createFakeStrapi({
        documents: { 'api::category.category': [{ id: 21, documentId: 'cat-tech', name: 'Technology' }] },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const lookup = await port.findRelationTargets(
        queryFor({ targetUid: 'api::category.category', ids: [21, 22], localized: false }),
      );

      expect(lookup.found).toEqual({
        '21': { id: 21, documentId: 'cat-tech', mainField: 'Technology' },
      });
      expect(fake.docFindManyCalls[0]?.params['filters']).toEqual({ id: { $in: [21, 22] } });
    });

    it('returns nothing, without querying, when the editor cannot read the target content type', async () => {
      const fake = createFakeStrapi({
        canReadModel: (uid) => uid !== 'api::author.author',
        documents: { 'api::author.author': [{ id: 9, documentId: 'auth-secret', fullName: 'Secret', locale: 'en', status: 'draft' }] },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const lookup = await port.findRelationTargets(
        queryFor({ targetUid: 'api::author.author', documentIds: ['auth-secret'] }),
      );

      expect(lookup).toEqual({ found: {}, missingLocalization: [] });
      expect(fake.docFindManyCalls).toHaveLength(0);
    });

    it('omits rows the editor cannot read and sanitizes the rest through field-level permissions', async () => {
      const fake = createFakeStrapi({
        canReadEntity: (_uid, entity) => entity['ownerId'] === 7,
        sanitizeOutput: (_uid, { title: _title, ...rest }) => rest,
        documents: {
          'api::article.article': [
            { id: 1, documentId: 'art-allowed', title: 'Secret Title', locale: 'en', status: 'draft', publishedAt: null, ownerId: 7 },
            { id: 2, documentId: 'art-other', title: 'Other Owner', locale: 'en', status: 'draft', publishedAt: null, ownerId: 999 },
          ],
        },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const lookup = await port.findRelationTargets(
        queryFor({ documentIds: ['art-allowed', 'art-other'] }),
      );

      expect(lookup).toEqual({
        found: { 'art-allowed': { id: 1, documentId: 'art-allowed', publishedAt: null, locale: 'en' } },
        missingLocalization: [],
      });
    });
  });

  describe('findRelationTargets, with Locale Resolution', () => {
    it('returns each target in the target locale and reports a missing localization only for targets readable in the source locale', async () => {
      const fake = createFakeStrapi({
        canReadEntity: (_uid, entity) => entity['ownerId'] !== 999,
        documents: {
          'api::article.article': [
            { id: 10, documentId: 'art-localized', title: 'English', locale: 'en', status: 'draft', publishedAt: null },
            { id: 110, documentId: 'art-localized', title: 'Türkçe', locale: 'tr', status: 'draft', publishedAt: null },
            { id: 11, documentId: 'art-no-tr', title: 'English only', locale: 'en', status: 'draft', publishedAt: null },
            // Readable in the source locale; the tr localization exists but is hidden by RBAC.
            { id: 13, documentId: 'art-hidden-tr', title: 'Visible EN', locale: 'en', status: 'draft', publishedAt: null },
            { id: 113, documentId: 'art-hidden-tr', title: 'Hidden TR', locale: 'tr', status: 'draft', publishedAt: null, ownerId: 999 },
            // Unreadable in the source locale: dropped, never disclosed as missing.
            { id: 14, documentId: 'art-hidden-en', title: 'Hidden EN', locale: 'en', status: 'draft', publishedAt: null, ownerId: 999 },
          ],
        },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const lookup = await port.findRelationTargets(
        queryFor({
          documentIds: ['art-localized', 'art-no-tr', 'art-hidden-tr', 'art-hidden-en', 'art-deleted'],
          targetLocale: 'tr',
          status: 'draft',
        }),
      );

      expect(lookup).toEqual({
        found: {
          'art-localized': {
            id: 110,
            documentId: 'art-localized',
            mainField: 'Türkçe',
            publishedAt: null,
            locale: 'tr',
          },
        },
        missingLocalization: ['art-no-tr', 'art-hidden-tr'],
      });
      expect(fake.docFindManyCalls.map((c) => c.params)).toEqual([
        expect.objectContaining({ locale: 'tr', status: 'draft' }),
        {
          filters: { documentId: { $in: ['art-no-tr', 'art-hidden-tr', 'art-hidden-en', 'art-deleted'] } },
          locale: 'en',
          fields: ['id', 'documentId'],
        },
      ]);
    });

    it('skips the source-locale check when every target has a target-locale localization', async () => {
      const fake = createFakeStrapi({
        documents: {
          'api::article.article': [
            { id: 110, documentId: 'art-localized', title: 'Türkçe', locale: 'tr', status: 'draft', publishedAt: null },
          ],
        },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const lookup = await port.findRelationTargets(
        queryFor({ documentIds: ['art-localized'], targetLocale: 'tr' }),
      );

      expect(Object.keys(lookup.found)).toEqual(['art-localized']);
      expect(fake.docFindManyCalls).toHaveLength(1);
    });
  });
});

describe('Strapi v5 server adapter — POST /component-copier/resolve (smoke)', () => {
  it('serves resolve behind admin auth and target-model RBAC, resolving references through core', async () => {
    const resolveRoute = serverPlugin.routes.admin.routes.find(
      (r) => r.method === 'POST' && r.path === '/resolve',
    );
    expect(resolveRoute?.handler).toBe('copier.resolve');
    expect(resolveRoute?.config?.policies).toContain('admin::isAuthenticatedAdmin');

    const controllerFor = (fake: ReturnType<typeof createFakeStrapi>) =>
      serverPlugin.controllers.copier({ strapi: fake.strapi as never }) as unknown as {
        resolve: (ctx: unknown) => Promise<void>;
      };
    const mediaRef = { kind: 'media', path: 'cover', multiple: false, ids: [10], metadata: [] };

    const denied = createFakeStrapi({ canReadModel: false });
    const deniedCtx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      externalRefs: [mediaRef],
    });
    await controllerFor(denied).resolve(deniedCtx);
    expect(deniedCtx.status).toBe(403);
    expect(denied.dbQueryFindManyCalls).toHaveLength(0);

    const fake = createFakeStrapi({
      documents: {
        'api::category.category': [{ id: 50, documentId: 'cat-global', name: 'Global News' }],
      },
    });
    const invalidCtx = createFakeCtx({ targetModelUid: '', externalRefs: 'not-array' });
    await controllerFor(fake).resolve(invalidCtx);
    expect(invalidCtx.status).toBe(400);

    const unknownCtx = createFakeCtx({
      targetModelUid: 'api::gone.gone',
      sourceLocale: 'en',
      targetLocale: 'en',
      externalRefs: [],
    });
    await controllerFor(fake).resolve(unknownCtx);
    expect(unknownCtx.status).toBe(404);

    // The Clipboard Item says the category is localized; the current schema says it is not.
    const ctx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'tr',
      targetStatus: 'draft',
      externalRefs: [
        {
          kind: 'relation',
          path: 'primaryCategory',
          targetUid: 'api::category.category',
          relationType: 'manyToOne',
          isLocalizedTarget: true,
          items: [{ id: 50, documentId: 'cat-global', mainField: 'Old', locale: 'en' }],
        },
      ],
    });
    await controllerFor(fake).resolve(ctx);

    expect(ctx.status).toBe(200);
    expect(ctx.body).toEqual({
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'primaryCategory',
          targetUid: 'api::category.category',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          mainFieldName: 'name',
          items: [{ id: 50, documentId: 'cat-global', mainField: 'Global News' }],
        },
      ],
      warnings: [],
    });
    expect(fake.docFindManyCalls[0]?.params['locale']).toBeUndefined();
  });

  it('implements mainFieldFor from Content Manager component configuration and selects that field in findRelationTargets', async () => {
    const fake = createFakeStrapi({
      componentConfigurations: {
        'sections.hero': {
          uid: 'sections.hero',
          metadatas: {
            featuredArticles: { edit: { mainField: 'slug' } },
          },
        },
      },
      documents: {
        'api::article.article': [
          {
            id: 10,
            documentId: 'art-1',
            title: 'Article Title',
            slug: 'article-slug',
            locale: 'en',
            status: 'draft',
            publishedAt: null,
          },
        ],
      },
    });
    const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

    expect(await port.mainFieldFor?.('sections.hero', 'featuredArticles')).toBe('slug');
    expect(await port.mainFieldFor?.('sections.hero', 'unconfigured')).toBeUndefined();

    const lookup = await port.findRelationTargets(
      queryFor({
        targetUid: 'api::article.article',
        mainFieldName: 'slug',
        documentIds: ['art-1'],
        status: 'draft',
      }),
    );

    expect(fake.docFindManyCalls[0]?.params['fields']).toEqual([
      'id',
      'documentId',
      'slug',
      'publishedAt',
      'locale',
    ]);
    expect(lookup.found['art-1']).toEqual({
      id: 10,
      documentId: 'art-1',
      mainField: 'article-slug',
      publishedAt: null,
      locale: 'en',
    });
  });

  it('ignores an unknown client-supplied mainFieldName when componentUid is omitted and the target has no string fields', async () => {
    const fake = createFakeStrapi({
      documents: {
        'api::counter.counter': [{ id: 7, documentId: 'cnt-7', value: 99 }],
      },
    });
    fake.strapi.contentTypes = {
      ...V5_CONTENT_TYPES,
      'api::counter.counter': {
        uid: 'api::counter.counter',
        options: { draftAndPublish: false },
        pluginOptions: { i18n: { localized: false } },
        attributes: { value: { type: 'integer' } },
      },
    };
    const controller = serverPlugin.controllers.copier({ strapi: fake.strapi as never }) as unknown as {
      resolve: (ctx: unknown) => Promise<void>;
    };
    const ctx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: null,
      targetLocale: null,
      externalRefs: [
        {
          kind: 'relation',
          path: 'counter',
          targetUid: 'api::counter.counter',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          mainFieldName: 'removedField',
          items: [{ id: 7, documentId: 'cnt-7' }],
        },
      ],
    });

    await controller.resolve(ctx);

    expect(ctx.status).toBe(200);
    expect(fake.docFindManyCalls).toHaveLength(1);
    expect(fake.docFindManyCalls[0]?.params['fields']).toEqual(['id', 'documentId']);
    expect(ctx.body).toEqual({
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'counter',
          targetUid: 'api::counter.counter',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          items: [{ id: 7, documentId: 'cnt-7' }],
        },
      ],
      warnings: [],
    });
  });
});
