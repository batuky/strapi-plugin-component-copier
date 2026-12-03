import { describe, expect, it, vi } from 'vitest';
import serverPlugin from '../server/src';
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
}

function createFakeStrapi(options: FakeResolveStrapiOptions = {}) {
  const {
    documents = {},
    uploadFiles = [],
    canReadModel = true,
    canReadEntity = () => true,
    sanitizeOutput = (_uid, entity) => entity,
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

describe('Strapi v5 server adapter — POST /component-copier/resolve (Seam 2)', () => {
  it('registers admin-authenticated resolve route, enforces target model RBAC (403), validates payloads (400), and fast-paths empty externalRefs', async () => {
    const resolveRoute = serverPlugin.routes.admin.routes.find(
      (r) => r.method === 'POST' && r.path === '/resolve',
    );
    expect(resolveRoute).toBeDefined();
    expect(resolveRoute?.handler).toBe('copier.resolve');
    expect(resolveRoute?.config?.policies).toContain('admin::isAuthenticatedAdmin');

    // 1. Target model RBAC 403 — zero DB/Document Service queries executed
    const denied = createFakeStrapi({ canReadModel: false });
    const deniedController = serverPlugin.controllers.copier({ strapi: denied.strapi as never }) as unknown as {
      resolve: (ctx: unknown) => Promise<void>;
    };
    const deniedCtx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      targetStatus: 'draft',
      externalRefs: [
        { kind: 'media', path: 'cover', multiple: false, ids: [10], metadata: [] },
      ],
    });

    await deniedController.resolve(deniedCtx);
    expect(deniedCtx.status).toBe(403);
    expect(denied.docFindManyCalls).toHaveLength(0);
    expect(denied.dbQueryFindManyCalls).toHaveLength(0);

    // 2. Invalid payloads return 400
    const allowed = createFakeStrapi();
    const controller = serverPlugin.controllers.copier({ strapi: allowed.strapi as never }) as unknown as {
      resolve: (ctx: unknown) => Promise<void>;
    };

    const invalidBodyCtx = createFakeCtx({ targetModelUid: '', externalRefs: 'not-array' });
    await controller.resolve(invalidBodyCtx);
    expect(invalidBodyCtx.status).toBe(400);

    const invalidStatusCtx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      targetStatus: 'archived',
      externalRefs: [],
    });
    await controller.resolve(invalidStatusCtx);
    expect(invalidStatusCtx.status).toBe(400);

    // 3. Empty externalRefs succeeds with zero DB/Document Service queries
    const emptyCtx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      targetStatus: 'draft',
      externalRefs: [],
    });
    await controller.resolve(emptyCtx);
    expect(emptyCtx.status).toBe(200);
    expect(emptyCtx.body).toEqual({
      resolvedRefs: [],
      warnings: [],
      targetMainFields: {},
    });
    expect(allowed.docFindManyCalls).toHaveLength(0);
    expect(allowed.dbQueryFindManyCalls).toHaveLength(0);
  });

  it('batches Media Asset lookups via plugin::upload.file numeric id (never Document Service), preserves existing single/multiple/nested media, and warns on deleted files', async () => {
    const { strapi, dbQueryFindManyCalls, docFindManyCalls } = createFakeStrapi({
      uploadFiles: [
        {
          id: 101,
          documentId: 'upload-doc-should-never-leak',
          name: 'hero-cover.webp',
          url: '/uploads/hero-cover.webp',
          mime: 'image/webp',
          width: 1920,
          height: 1080,
          formats: { thumbnail: { url: '/uploads/thumb_hero-cover.webp' } },
          alternativeText: 'Hero cover',
          caption: null,
          provider_metadata: { bucket: 'internal-secret' },
        },
        {
          id: 102,
          documentId: 'upload-doc-2',
          name: 'gallery-1.png',
          url: '/uploads/gallery-1.png',
          mime: 'image/png',
          width: 800,
          height: 600,
        },
        {
          id: 104,
          documentId: 'upload-doc-4',
          name: 'nested-icon.svg',
          url: '/uploads/nested-icon.svg',
          mime: 'image/svg+xml',
        },
      ],
    });

    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });
    const ctx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      targetStatus: 'draft',
      externalRefs: [
        {
          kind: 'media',
          path: 'cover',
          multiple: false,
          ids: [101],
          metadata: [{ id: 101, name: 'old-name.webp', url: '/uploads/old.webp' }],
        },
        {
          kind: 'media',
          path: 'gallery',
          multiple: true,
          ids: [102, 999], // 999 was deleted from Media Library
          metadata: [
            { id: 102, name: 'gallery-1.png', url: '/uploads/gallery-1.png' },
            { id: 999, name: 'deleted.png', url: '/uploads/deleted.png' },
          ],
        },
        {
          kind: 'media',
          path: 'items[0].nestedCard.icon',
          multiple: false,
          ids: [104],
          metadata: [{ id: 104, name: 'nested-icon.svg', url: '/uploads/nested-icon.svg' }],
        },
        {
          kind: 'media',
          path: 'items[0].nestedCard.attachments',
          multiple: true,
          ids: [101, 888], // 101 shared (deduplicated in query), 888 deleted
          metadata: [
            { id: 101, name: 'hero-cover.webp', url: '/uploads/hero-cover.webp' },
            { id: 888, name: 'gone.pdf', url: '/uploads/gone.pdf' },
          ],
        },
      ],
    });

    await controller.resolve(ctx as never);

    expect(ctx.status).toBe(200);
    // Single batched query to plugin::upload.file by numeric id; NEVER Document Service!
    expect(docFindManyCalls).toHaveLength(0);
    expect(dbQueryFindManyCalls).toHaveLength(1);
    expect(dbQueryFindManyCalls[0]?.uid).toBe('plugin::upload.file');
    const whereIds = (
      (dbQueryFindManyCalls[0]?.params['where'] as Record<string, unknown>)['id'] as {
        $in: number[];
      }
    ).$in;
    expect(whereIds.sort((a, b) => a - b)).toEqual([101, 102, 104, 888, 999]);

    const body = ctx.body as {
      resolvedRefs: Array<{
        kind: 'media';
        path: string;
        multiple: boolean;
        ids: number[];
        metadata: Array<Record<string, unknown>>;
      }>;
      warnings: Array<{ code: string; path?: string; count?: number }>;
    };

    expect(body.resolvedRefs).toHaveLength(4);
    expect(body.resolvedRefs[0]).toMatchObject({
      kind: 'media',
      path: 'cover',
      multiple: false,
      ids: [101],
    });
    expect(body.resolvedRefs[0]?.metadata[0]?.['id']).toBe(101);
    expect(body.resolvedRefs[0]?.metadata[0]?.['name']).toBe('hero-cover.webp');
    expect(body.resolvedRefs[0]?.metadata[0]?.['documentId']).toBeUndefined();
    expect(body.resolvedRefs[0]?.metadata[0]?.['provider_metadata']).toBeUndefined();

    // Deleted 999 stripped from gallery, existing 102 kept
    expect(body.resolvedRefs[1]).toMatchObject({
      kind: 'media',
      path: 'gallery',
      multiple: true,
      ids: [102],
    });

    // Deeply nested media resolved with numeric ids
    expect(body.resolvedRefs[2]).toMatchObject({
      kind: 'media',
      path: 'items[0].nestedCard.icon',
      ids: [104],
    });
    expect(body.resolvedRefs[3]).toMatchObject({
      kind: 'media',
      path: 'items[0].nestedCard.attachments',
      ids: [101],
    });

    // Warnings emitted for both deleted media references
    const mediaWarnings = body.warnings.filter((w) => w.code === 'MISSING_MEDIA_ASSET');
    expect(mediaWarnings).toHaveLength(2);
    expect(mediaWarnings.map((w) => w.path)).toEqual(['gallery', 'items[0].nestedCard.attachments']);
  });

  it('batches Relation Target lookups via Document Service findMany with minimal projection across all cardinalities, preserves non-localized targets, and warns on deleted targets', async () => {
    const { strapi, docFindManyCalls } = createFakeStrapi({
      documents: {
        'api::article.article': [
          {
            id: 11,
            documentId: 'art-lead',
            title: 'Lead Article Published',
            slug: 'lead-article',
            locale: 'en',
            status: 'published',
            publishedAt: '2026-11-01T10:00:00.000Z',
          },
          {
            id: 12,
            documentId: 'art-feat-1',
            title: 'Featured One Published',
            slug: 'featured-one',
            locale: 'en',
            status: 'published',
            publishedAt: '2026-11-02T10:00:00.000Z',
          },
          {
            id: 99,
            documentId: 'art-lead',
            title: 'Lead Article Draft',
            slug: 'lead-article',
            locale: 'en',
            status: 'draft',
            publishedAt: null,
          },
        ],
        'api::category.category': [
          {
            id: 21,
            documentId: 'cat-tech',
            name: 'Technology',
            slug: 'tech',
          },
          {
            id: 22,
            documentId: 'cat-cloud',
            name: 'Cloud',
            slug: 'cloud',
          },
        ],
        'api::author.author': [
          {
            id: 31,
            documentId: 'auth-ada',
            fullName: 'Ada Lovelace',
            bio: 'Huge bio should not be projected',
            locale: 'en',
            status: 'published',
            publishedAt: '2026-10-01T00:00:00.000Z',
          },
        ],
      },
    });

    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });
    const ctx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      targetStatus: 'published',
      externalRefs: [
        {
          kind: 'relation',
          path: 'leadArticle',
          targetUid: 'api::article.article',
          relationType: 'oneToOne',
          isLocalizedTarget: true,
          items: [{ id: 99, documentId: 'art-lead', mainField: 'Old Title', locale: 'en' }],
        },
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [
            { id: 12, documentId: 'art-feat-1', mainField: 'Featured One', locale: 'en' },
            { id: 13, documentId: 'art-deleted', mainField: 'Deleted Article', locale: 'en' },
          ],
        },
        {
          kind: 'relation',
          path: 'primaryCategory',
          targetUid: 'api::category.category',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          items: [{ id: 21, documentId: 'cat-tech', mainField: 'Technology' }],
        },
        {
          kind: 'relation',
          path: 'categories',
          targetUid: 'api::category.category',
          relationType: 'manyToMany',
          isLocalizedTarget: false,
          items: [
            { id: 21, documentId: 'cat-tech', mainField: 'Technology' },
            { id: 22, documentId: 'cat-cloud', mainField: 'Cloud' },
          ],
        },
        {
          kind: 'relation',
          path: 'items[0].nestedCard.linkedArticle',
          targetUid: 'api::article.article',
          relationType: 'oneToOne',
          isLocalizedTarget: true,
          items: [{ id: 11, documentId: 'art-lead', mainField: 'Lead', locale: 'en' }],
        },
        {
          kind: 'relation',
          path: 'items[0].nestedCard.relatedAuthors',
          targetUid: 'api::author.author',
          relationType: 'manyToMany',
          isLocalizedTarget: true,
          items: [{ id: 31, documentId: 'auth-ada', mainField: 'Ada Lovelace', locale: 'en' }],
        },
      ],
    });

    await controller.resolve(ctx as never);

    expect(ctx.status).toBe(200);
    // Exactly 1 batched findMany call per distinct targetUid (3 total, zero N+1!)
    expect(docFindManyCalls).toHaveLength(3);

    const articleCall = docFindManyCalls.find((c) => c.uid === 'api::article.article');
    expect(articleCall).toBeDefined();
    expect(articleCall?.params['locale']).toBe('en');
    expect(articleCall?.params['status']).toBe('published');
    expect(articleCall?.params['populate']).toBeUndefined();
    expect(articleCall?.params['fields']).toEqual(['id', 'documentId', 'title', 'publishedAt', 'locale']);
    const queriedArticleIds = (
      (articleCall?.params['filters'] as Record<string, unknown>)['documentId'] as { $in: string[] }
    ).$in;
    expect(queriedArticleIds.sort()).toEqual(['art-deleted', 'art-feat-1', 'art-lead']);

    const categoryCall = docFindManyCalls.find((c) => c.uid === 'api::category.category');
    expect(categoryCall).toBeDefined();
    expect(categoryCall?.params['locale']).toBeUndefined();
    expect(categoryCall?.params['status']).toBeUndefined();
    expect(categoryCall?.params['fields']).toEqual(['id', 'documentId', 'name']);

    const authorCall = docFindManyCalls.find((c) => c.uid === 'api::author.author');
    expect(authorCall?.params['fields']).toEqual([
      'id',
      'documentId',
      'fullName',
      'publishedAt',
      'locale',
    ]);

    const body = ctx.body as {
      resolvedRefs: Array<{
        kind: 'relation';
        path: string;
        relationType: string;
        items: Array<Record<string, unknown>>;
      }>;
      warnings: Array<{ code: string; path?: string; count?: number }>;
      targetMainFields: Record<string, string>;
    };

    expect(body.targetMainFields).toEqual({
      'api::article.article': 'title',
      'api::category.category': 'name',
      'api::author.author': 'fullName',
    });

    const leadRef = body.resolvedRefs.find((r) => r.path === 'leadArticle');
    expect(leadRef?.items).toEqual([
      {
        id: 11,
        documentId: 'art-lead',
        mainField: 'Lead Article Published',
        publishedAt: '2026-11-01T10:00:00.000Z',
        locale: 'en',
      },
    ]);

    const featuredRef = body.resolvedRefs.find((r) => r.path === 'featuredArticles');
    expect(featuredRef?.items).toHaveLength(1);
    expect(featuredRef?.items[0]?.['documentId']).toBe('art-feat-1');

    const categoriesRef = body.resolvedRefs.find((r) => r.path === 'categories');
    expect(categoriesRef?.items.map((i) => i['documentId'])).toEqual(['cat-tech', 'cat-cloud']);

    const nestedAuthorRef = body.resolvedRefs.find(
      (r) => r.path === 'items[0].nestedCard.relatedAuthors',
    );
    expect(nestedAuthorRef?.items).toEqual([
      {
        id: 31,
        documentId: 'auth-ada',
        mainField: 'Ada Lovelace',
        publishedAt: '2026-10-01T00:00:00.000Z',
        locale: 'en',
      },
    ]);

    expect(body.warnings).toEqual([
      expect.objectContaining({
        code: 'MISSING_RELATION_TARGET',
        path: 'featuredArticles',
        count: 1,
      }),
    ]);
  });

  it('performs cross-locale (i18n) Locale Resolution to targetLocale + targetStatus, keeps non-localized targets as-is, and distinguishes missing localizations from deleted targets', async () => {
    const { strapi, docFindManyCalls } = createFakeStrapi({
      documents: {
        'api::article.article': [
          {
            id: 10,
            documentId: 'art-localized',
            title: 'English Article',
            locale: 'en',
            status: 'draft',
            publishedAt: null,
          },
          {
            id: 110,
            documentId: 'art-localized',
            title: 'Türkçe Makale',
            locale: 'tr',
            status: 'draft',
            publishedAt: null,
          },
          {
            id: 11,
            documentId: 'art-no-tr',
            title: 'English Only Article',
            locale: 'en',
            status: 'draft',
            publishedAt: null,
          },
        ],
        'api::category.category': [
          {
            id: 50,
            documentId: 'cat-global',
            name: 'Global News',
          },
        ],
      },
    });

    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });
    const ctx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'tr',
      targetStatus: 'draft',
      externalRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [
            { id: 10, documentId: 'art-localized', mainField: 'English Article', locale: 'en' },
            { id: 11, documentId: 'art-no-tr', mainField: 'English Only Article', locale: 'en' },
            { id: 12, documentId: 'art-deleted', mainField: 'Gone Article', locale: 'en' },
          ],
        },
        {
          kind: 'relation',
          path: 'primaryCategory',
          targetUid: 'api::category.category',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          items: [{ id: 50, documentId: 'cat-global', mainField: 'Global News' }],
        },
      ],
    });

    await controller.resolve(ctx as never);

    expect(ctx.status).toBe(200);

    const articleCalls = docFindManyCalls.filter((c) => c.uid === 'api::article.article');
    // 1 batched query for targetLocale='tr' + 1 batched existence check for the 2 unresolved IDs in sourceLocale='en'
    expect(articleCalls).toHaveLength(2);
    expect(articleCalls[0]?.params['locale']).toBe('tr');
    expect(articleCalls[0]?.params['status']).toBe('draft');
    expect(articleCalls[1]?.params['locale']).toBe('en');
    expect(articleCalls[1]?.params['fields']).toEqual(['id', 'documentId']);
    const fallbackIds = (
      (articleCalls[1]?.params['filters'] as Record<string, unknown>)['documentId'] as {
        $in: string[];
      }
    ).$in;
    expect(fallbackIds.sort()).toEqual(['art-deleted', 'art-no-tr']);

    const body = ctx.body as {
      resolvedRefs: Array<{
        kind: 'relation';
        path: string;
        items: Array<Record<string, unknown>>;
      }>;
      warnings: Array<{ code: string; path?: string; count?: number }>;
    };

    const featuredRef = body.resolvedRefs.find((r) => r.path === 'featuredArticles');
    expect(featuredRef?.items).toEqual([
      {
        id: 110,
        documentId: 'art-localized',
        mainField: 'Türkçe Makale',
        publishedAt: null,
        locale: 'tr',
      },
    ]);

    const categoryRef = body.resolvedRefs.find((r) => r.path === 'primaryCategory');
    expect(categoryRef?.items).toEqual([
      {
        id: 50,
        documentId: 'cat-global',
        mainField: 'Global News',
      },
    ]);

    // Distinguishes missing localization vs deleted target!
    expect(body.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'MISSING_LOCALE_TARGET',
          path: 'featuredArticles',
          count: 1,
        }),
        expect.objectContaining({
          code: 'MISSING_RELATION_TARGET',
          path: 'featuredArticles',
          count: 1,
        }),
      ]),
    );
  });

  it('enforces per-target Content Manager RBAC (model-level, row-level, and field-level sanitizeOutput) so unauthorized relation targets are never leaked', async () => {
    const { strapi, docFindManyCalls } = createFakeStrapi({
      canReadModel: (modelUid) => modelUid !== 'api::author.author',
      canReadEntity: (modelUid, entity) =>
        modelUid !== 'api::article.article' || entity['ownerId'] === 7,
      sanitizeOutput: (modelUid, entity) => {
        if (modelUid === 'api::article.article') {
          return {
            id: entity['id'],
            documentId: entity['documentId'],
            locale: entity['locale'],
            publishedAt: entity['publishedAt'],
            // title stripped by role field permission -> falls back gracefully
          };
        }
        return entity;
      },
      documents: {
        'api::article.article': [
          {
            id: 1,
            documentId: 'art-allowed',
            title: 'Allowed Secret Title',
            locale: 'en',
            status: 'draft',
            publishedAt: null,
            ownerId: 7,
          },
          {
            id: 2,
            documentId: 'art-forbidden-row',
            title: 'Other Owner Article',
            locale: 'en',
            status: 'draft',
            publishedAt: null,
            ownerId: 999,
          },
        ],
        'api::author.author': [
          {
            id: 9,
            documentId: 'auth-secret',
            fullName: 'Secret Author',
            locale: 'en',
            status: 'draft',
            publishedAt: null,
          },
        ],
      },
    });

    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });
    const ctx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      targetStatus: 'draft',
      externalRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [
            { id: 1, documentId: 'art-allowed', mainField: 'Allowed', locale: 'en' },
            { id: 2, documentId: 'art-forbidden-row', mainField: 'Other Owner', locale: 'en' },
          ],
        },
        {
          kind: 'relation',
          path: 'items[0].nestedCard.relatedAuthors',
          targetUid: 'api::author.author',
          relationType: 'manyToMany',
          isLocalizedTarget: true,
          items: [{ id: 9, documentId: 'auth-secret', mainField: 'Secret Author', locale: 'en' }],
        },
      ],
    });

    await controller.resolve(ctx as never);

    expect(ctx.status).toBe(200);
    // Unauthorized author model must NEVER be queried
    expect(docFindManyCalls.some((c) => c.uid === 'api::author.author')).toBe(false);

    const body = ctx.body as {
      resolvedRefs: Array<{
        kind: 'relation';
        path: string;
        items: Array<Record<string, unknown>>;
      }>;
      warnings: Array<{ code: string; path?: string; count?: number }>;
    };

    expect(body.resolvedRefs).toHaveLength(1);
    expect(body.resolvedRefs[0]?.path).toBe('featuredArticles');
    expect(body.resolvedRefs[0]?.items).toEqual([
      {
        id: 1,
        documentId: 'art-allowed',
        publishedAt: null,
        locale: 'en',
      },
    ]);

    expect(body.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'MISSING_RELATION_TARGET',
          path: 'featuredArticles',
          count: 1,
        }),
        expect.objectContaining({
          code: 'MISSING_RELATION_TARGET',
          path: 'items[0].nestedCard.relatedAuthors',
          count: 1,
        }),
      ]),
    );
  });

  it('enforces Media Asset upload read RBAC before querying plugin::upload.file and runs sanitizedQuery.read before attaching server-built fields', async () => {
    // 1. Denied upload permission must NOT query plugin::upload.file or leak file metadata
    const deniedUpload = createFakeStrapi({
      canReadModel: (modelUid) => modelUid !== 'plugin::upload.file',
      uploadFiles: [
        { id: 101, name: 'confidential.pdf', url: '/uploads/confidential.pdf', mime: 'application/pdf' },
      ],
    });
    const deniedController = serverPlugin.controllers.copier({ strapi: deniedUpload.strapi as never });
    const deniedCtx = createFakeCtx(
      {
        targetModelUid: 'api::page.page',
        sourceLocale: 'en',
        targetLocale: 'en',
        targetStatus: 'draft',
        externalRefs: [
          {
            kind: 'media',
            path: 'cover',
            multiple: false,
            ids: [101],
            metadata: [{ id: 101, name: 'confidential.pdf', url: '/uploads/confidential.pdf' }],
          },
        ],
      },
      {
        can: (action: string) =>
          action !== 'plugin::upload.read' && action !== 'plugin::upload.assets.download',
      },
    );

    await deniedController.resolve(deniedCtx as never);
    expect(deniedCtx.status).toBe(200);
    expect(deniedUpload.dbQueryFindManyCalls).toHaveLength(0);
    const deniedBody = deniedCtx.body as {
      resolvedRefs: unknown[];
      warnings: Array<{ code: string; path?: string }>;
    };
    expect(deniedBody.resolvedRefs).toEqual([]);
    expect(deniedBody.warnings).toContainEqual(
      expect.objectContaining({ code: 'MISSING_MEDIA_ASSET', path: 'cover' }),
    );

    // 2. sanitizedQuery.read in /resolve must NOT receive server-built fields
    const queryCheck = createFakeStrapi({
      documents: {
        'api::article.article': [
          {
            id: 10,
            documentId: 'art-1',
            title: 'Article EN',
            locale: 'en',
            status: 'draft',
            publishedAt: null,
          },
        ],
      },
    });
    const queryCtrl = serverPlugin.controllers.copier({ strapi: queryCheck.strapi as never });
    const queryCtx = createFakeCtx({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'tr',
      targetStatus: 'draft',
      externalRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [{ id: 10, documentId: 'art-1', mainField: 'Article EN', locale: 'en' }],
        },
      ],
    });

    await queryCtrl.resolve(queryCtx as never);
    expect(queryCtx.status).toBe(200);
    expect(queryCheck.sanitizedQueryCalls.length).toBeGreaterThanOrEqual(2);
    for (const call of queryCheck.sanitizedQueryCalls) {
      expect(call.query).not.toHaveProperty('fields');
      expect(call.query).not.toHaveProperty('populate');
    }
    expect(queryCheck.docFindManyCalls[0]?.params['fields']).toEqual([
      'id',
      'documentId',
      'title',
      'publishedAt',
      'locale',
    ]);
  });
});
