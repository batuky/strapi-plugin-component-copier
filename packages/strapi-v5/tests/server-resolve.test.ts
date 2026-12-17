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
  sanitizedQueryRead?: (
    modelUid: string,
    query: Record<string, unknown>,
  ) => Record<string, unknown>;
  sanitizeOutput?: (modelUid: string, entity: Record<string, unknown>) => Record<string, unknown>;
  componentConfigurations?: Record<string, Record<string, unknown>>;
}

function requestsCreatedBy(populate: unknown): boolean {
  if (populate === '*' || populate === 'createdBy') {
    return true;
  }
  if (Array.isArray(populate)) {
    return populate.some((item) => item === '*' || item === 'createdBy');
  }
  if (typeof populate === 'object' && populate !== null) {
    const val = (populate as Record<string, unknown>)['createdBy'];
    return val !== undefined && val !== false && val !== null;
  }
  return false;
}

function extractInFilter<T>(
  filters: Record<string, unknown> | undefined,
  key: 'documentId' | 'id',
): T[] | null {
  if (!filters) {
    return null;
  }
  const direct = filters[key] as { $in?: T[] } | undefined;
  if (direct && Array.isArray(direct.$in)) {
    return direct.$in;
  }
  if (Array.isArray(filters['$and'])) {
    for (const branch of filters['$and']) {
      if (typeof branch === 'object' && branch !== null) {
        const found = extractInFilter<T>(branch as Record<string, unknown>, key);
        if (found) {
          return found;
        }
      }
    }
  }
  return null;
}

function createFakeStrapi(options: FakeResolveStrapiOptions = {}) {
  const {
    documents = {},
    uploadFiles = [],
    canReadModel = true,
    canReadEntity = () => true,
    sanitizedQueryRead = (_uid, query) => query,
    sanitizeOutput = (_uid, entity) => entity,
    componentConfigurations = {},
  } = options;

  const docFindManyCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];
  const dbQueryFindManyCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];
  const statusLookupCalls: Array<{ uid: string; documentIds: string[]; locales: Array<string | null | undefined> }> = [];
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
          return sanitizedQueryRead(model, query);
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
            if (serviceName === 'document-metadata') {
              return {
                getManyAvailableStatus: async (
                  uid: string,
                  docs: Array<Record<string, unknown>>,
                ) => {
                  statusLookupCalls.push({
                    uid,
                    documentIds: docs.map((d) => String(d['documentId'] ?? '')),
                    locales: docs.map((d) => (d['locale'] as string | null | undefined)),
                  });
                  if (!docs.length) {
                    return [];
                  }
                  const isPublishedInput = docs[0]!['publishedAt'] !== null;
                  const locales = docs
                    .map((d) => d['locale'])
                    .filter((l): l is string => typeof l === 'string' && l.length > 0);
                  const docIds = new Set(
                    docs
                      .map((d) => d['documentId'])
                      .filter((id): id is string => typeof id === 'string' && id.length > 0),
                  );
                  const allRows = documents[uid] ?? [];
                  return allRows
                    .filter((row) => {
                      if (typeof row['documentId'] !== 'string' || !docIds.has(row['documentId'])) {
                        return false;
                      }
                      const rowIsPublished = row['publishedAt'] !== null && row['publishedAt'] !== undefined;
                      if (isPublishedInput ? rowIsPublished : !rowIsPublished) {
                        return false;
                      }
                      if (locales.length === docs.length) {
                        return typeof row['locale'] === 'string' && locales.includes(row['locale']);
                      }
                      if (locales.length > 0) {
                        return (
                          (typeof row['locale'] === 'string' && locales.includes(row['locale'])) ||
                          row['locale'] === null ||
                          row['locale'] === undefined
                        );
                      }
                      return true;
                    })
                    .map((row) => ({
                      id: row['id'],
                      documentId: row['documentId'],
                      locale: row['locale'] ?? null,
                      updatedAt: row['updatedAt'],
                      createdAt: row['createdAt'],
                      publishedAt: row['publishedAt'] ?? null,
                    }));
                },
                getStatus: (
                  version: Record<string, unknown>,
                  otherDocumentStatuses?: Array<Record<string, unknown>>,
                ): 'draft' | 'published' | 'modified' => {
                  let draftVersion: Record<string, unknown> | undefined;
                  let publishedVersion: Record<string, unknown> | undefined;
                  if (version['publishedAt']) {
                    publishedVersion = version;
                  } else {
                    draftVersion = version;
                  }
                  const other = otherDocumentStatuses?.[0];
                  if (other?.['publishedAt']) {
                    publishedVersion = other;
                  } else if (other) {
                    draftVersion = other;
                  }
                  if (!draftVersion) return 'published';
                  if (!publishedVersion) return 'draft';
                  const draftUpdated = draftVersion['updatedAt']
                    ? new Date(String(draftVersion['updatedAt'])).getTime()
                    : 0;
                  const pubUpdated = publishedVersion['updatedAt']
                    ? new Date(String(publishedVersion['updatedAt'])).getTime()
                    : 0;
                  return draftUpdated > pubUpdated ? 'modified' : 'published';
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
        const docIdIn = extractInFilter<string>(filters, 'documentId');
        const idIn = extractInFilter<number>(filters, 'id');
        const allowedDocIds = docIdIn ? new Set(docIdIn) : null;
        const allowedIds = idIn ? new Set(idIn) : null;
        const fields = Array.isArray(params['fields']) ? (params['fields'] as string[]) : null;
        const includeCreatedBy = requestsCreatedBy(params['populate']);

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
              const clone = structuredClone(doc);
              if ('createdBy' in clone && !includeCreatedBy) {
                delete clone['createdBy'];
              }
              return clone;
            }
            const projected: Record<string, unknown> = {};
            for (const field of fields) {
              if (field in doc) {
                projected[field] = doc[field];
              }
            }
            if ('createdBy' in doc && includeCreatedBy) {
              projected['createdBy'] = structuredClone(doc['createdBy']);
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
    statusLookupCalls,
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
            status: 'published',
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
            fields: ['id', 'documentId', 'title', 'publishedAt', 'updatedAt', 'locale'],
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
        ['api::author.author', 'en', 'draft', ['id', 'documentId', 'fullName', 'publishedAt', 'updatedAt', 'locale']],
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
        found: { 'art-allowed': { id: 1, documentId: 'art-allowed', publishedAt: null, locale: 'en', status: 'draft' } },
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
            status: 'draft',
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

  describe('row-level read conditions (Author "Is creator")', () => {
    const authorRules: Pick<FakeResolveStrapiOptions, 'sanitizedQueryRead' | 'canReadEntity'> = {
      sanitizedQueryRead: (_uid, query) => ({
        ...query,
        filters: query['filters']
          ? { $and: [query['filters'], { createdBy: { id: { $eq: 7 } } }] }
          : { $and: [{ createdBy: { id: { $eq: 7 } } }] },
      }),
      canReadEntity: (_uid, entity) =>
        (entity['createdBy'] as { id?: number } | undefined)?.id === 7,
    };

    it('keeps Relation Targets created by the Author, drops unreadable ones with a warning, and never leaks createdBy', async () => {
      const fake = createFakeStrapi({
        ...authorRules,
        documents: {
          'api::category.category': [
            { id: 1, documentId: 'cat-own-1', name: 'Own Cat 1', createdBy: { id: 7, email: 'author@example.com' } },
            { id: 2, documentId: 'cat-own-2', name: 'Own Cat 2', createdBy: { id: 7, email: 'author@example.com' } },
            { id: 3, documentId: 'cat-other', name: 'Other Cat', createdBy: { id: 99, email: 'other@example.com' } },
          ],
        },
      });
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
            path: 'categories',
            targetUid: 'api::category.category',
            relationType: 'oneToMany',
            isLocalizedTarget: false,
            items: [
              { id: 1, documentId: 'cat-own-1' },
              { id: 2, documentId: 'cat-own-2' },
              { id: 3, documentId: 'cat-other' },
            ],
          },
        ],
      });

      await controller.resolve(ctx);

      expect(ctx.status).toBe(200);
      const body = ctx.body as {
        resolvedRefs: Array<{ items: unknown[] }>;
        warnings: Array<{ code: string }>;
      };
      expect(body.resolvedRefs).toEqual([
        expect.objectContaining({
          kind: 'relation',
          path: 'categories',
          items: [
            { id: 1, documentId: 'cat-own-1', mainField: 'Own Cat 1' },
            { id: 2, documentId: 'cat-own-2', mainField: 'Own Cat 2' },
          ],
        }),
      ]);
      expect(body.warnings.map((w) => w.code)).toEqual(['MISSING_RELATION_TARGET']);
      expect(JSON.stringify(ctx.body)).not.toContain('createdBy');
      expect(JSON.stringify(ctx.body)).not.toContain('author@example.com');
    });

    it('applies row-level read conditions to target-locale counterparts and the source-locale check behind MISSING_LOCALE_TARGET', async () => {
      const fake = createFakeStrapi({
        ...authorRules,
        documents: {
          'api::article.article': [
            {
              id: 10,
              documentId: 'art-own-both',
              title: 'Own EN',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              createdBy: { id: 7, email: 'author@example.com' },
            },
            {
              id: 110,
              documentId: 'art-own-both',
              title: 'Own TR',
              locale: 'tr',
              status: 'draft',
              publishedAt: null,
              createdBy: { id: 7, email: 'author@example.com' },
            },
            // Own in EN, missing TR -> must report MISSING_LOCALE_TARGET (proves source-locale check populated createdBy)
            {
              id: 11,
              documentId: 'art-own-en-only',
              title: 'Own EN Only',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              createdBy: { id: 7, email: 'author@example.com' },
            },
            // Own in EN, TR created by someone else -> must report MISSING_LOCALE_TARGET
            {
              id: 12,
              documentId: 'art-own-en-other-tr',
              title: 'Own EN Other TR',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              createdBy: { id: 7, email: 'author@example.com' },
            },
            {
              id: 112,
              documentId: 'art-own-en-other-tr',
              title: 'Other TR',
              locale: 'tr',
              status: 'draft',
              publishedAt: null,
              createdBy: { id: 99, email: 'other@example.com' },
            },
            // Created by someone else in EN, no TR -> dropped as MISSING_RELATION_TARGET (never disclosed as missing localization)
            {
              id: 13,
              documentId: 'art-other-en',
              title: 'Other EN',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              createdBy: { id: 99, email: 'other@example.com' },
            },
          ],
        },
      });
      const controller = serverPlugin.controllers.copier({ strapi: fake.strapi as never }) as unknown as {
        resolve: (ctx: unknown) => Promise<void>;
      };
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
              { id: 10, documentId: 'art-own-both' },
              { id: 11, documentId: 'art-own-en-only' },
              { id: 12, documentId: 'art-own-en-other-tr' },
              { id: 13, documentId: 'art-other-en' },
            ],
          },
        ],
      });

      await controller.resolve(ctx);

      expect(ctx.status).toBe(200);
      const body = ctx.body as {
        resolvedRefs: Array<{ items: unknown[] }>;
        warnings: Array<{ code: string }>;
      };
      expect(body.resolvedRefs).toEqual([
        expect.objectContaining({
          kind: 'relation',
          path: 'featuredArticles',
          items: [
            {
              id: 110,
              documentId: 'art-own-both',
              mainField: 'Own TR',
              publishedAt: null,
              locale: 'tr',
              status: 'draft',
            },
          ],
        }),
      ]);
      expect(body.warnings.map((w) => w.code).sort()).toEqual([
        'MISSING_LOCALE_TARGET',
        'MISSING_RELATION_TARGET',
      ]);
      expect(JSON.stringify(ctx.body)).not.toContain('createdBy');
      expect(JSON.stringify(ctx.body)).not.toContain('author@example.com');
    });

    it('loads root scalar condition fields for main lookup, target-locale lookup, and source-locale check, and strips them before the response', async () => {
      const scalarRules: Pick<FakeResolveStrapiOptions, 'sanitizedQueryRead' | 'canReadEntity'> = {
        sanitizedQueryRead: (_uid, query) => ({
          ...query,
          filters: query['filters']
            ? { $and: [query['filters'], { visibility: { $eq: 'public' } }] }
            : { $and: [{ visibility: { $eq: 'public' } }] },
        }),
        canReadEntity: (_uid, entity) => entity['visibility'] === 'public',
      };

      // Main lookup (non-localized)
      const mainFake = createFakeStrapi({
        ...scalarRules,
        documents: {
          'api::category.category': [
            { id: 1, documentId: 'cat-pub', name: 'Public Cat', visibility: 'public' },
            { id: 2, documentId: 'cat-int', name: 'Internal Cat', visibility: 'internal' },
          ],
        },
      });
      const mainCtrl = serverPlugin.controllers.copier({ strapi: mainFake.strapi as never }) as unknown as {
        resolve: (ctx: unknown) => Promise<void>;
      };
      const mainCtx = createFakeCtx({
        targetModelUid: 'api::page.page',
        sourceLocale: null,
        targetLocale: null,
        externalRefs: [
          {
            kind: 'relation',
            path: 'categories',
            targetUid: 'api::category.category',
            relationType: 'oneToMany',
            isLocalizedTarget: false,
            items: [
              { id: 1, documentId: 'cat-pub' },
              { id: 2, documentId: 'cat-int' },
            ],
          },
        ],
      });

      await mainCtrl.resolve(mainCtx);

      expect(mainCtx.status).toBe(200);
      const mainBody = mainCtx.body as {
        resolvedRefs: Array<{ items: unknown[] }>;
        warnings: Array<{ code: string }>;
      };
      expect(mainBody.resolvedRefs).toEqual([
        expect.objectContaining({
          kind: 'relation',
          path: 'categories',
          items: [{ id: 1, documentId: 'cat-pub', mainField: 'Public Cat' }],
        }),
      ]);
      expect(mainBody.warnings.map((w) => w.code)).toEqual(['MISSING_RELATION_TARGET']);
      expect(JSON.stringify(mainCtx.body)).not.toContain('visibility');

      // Target-locale lookup + source-locale check behind MISSING_LOCALE_TARGET
      const locFake = createFakeStrapi({
        ...scalarRules,
        documents: {
          'api::article.article': [
            { id: 10, documentId: 'art-pub-both', title: 'Public EN', locale: 'en', status: 'draft', publishedAt: null, visibility: 'public' },
            { id: 110, documentId: 'art-pub-both', title: 'Public TR', locale: 'tr', status: 'draft', publishedAt: null, visibility: 'public' },
            { id: 11, documentId: 'art-pub-en-only', title: 'Public EN Only', locale: 'en', status: 'draft', publishedAt: null, visibility: 'public' },
            { id: 12, documentId: 'art-int-en-only', title: 'Internal EN Only', locale: 'en', status: 'draft', publishedAt: null, visibility: 'internal' },
          ],
        },
      });
      const locCtrl = serverPlugin.controllers.copier({ strapi: locFake.strapi as never }) as unknown as {
        resolve: (ctx: unknown) => Promise<void>;
      };
      const locCtx = createFakeCtx({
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
              { id: 10, documentId: 'art-pub-both' },
              { id: 11, documentId: 'art-pub-en-only' },
              { id: 12, documentId: 'art-int-en-only' },
            ],
          },
        ],
      });

      await locCtrl.resolve(locCtx);

      expect(locCtx.status).toBe(200);
      const locBody = locCtx.body as {
        resolvedRefs: Array<{ items: unknown[] }>;
        warnings: Array<{ code: string }>;
      };
      expect(locBody.resolvedRefs).toEqual([
        expect.objectContaining({
          kind: 'relation',
          path: 'featuredArticles',
          items: [
            {
              id: 110,
              documentId: 'art-pub-both',
              mainField: 'Public TR',
              publishedAt: null,
              locale: 'tr',
              status: 'draft',
            },
          ],
        }),
      ]);
      expect(locBody.warnings.map((w) => w.code).sort()).toEqual([
        'MISSING_LOCALE_TARGET',
        'MISSING_RELATION_TARGET',
      ]);
      expect(JSON.stringify(locCtx.body)).not.toContain('visibility');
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
      'updatedAt',
      'locale',
    ]);
    expect(lookup.found['art-1']).toEqual({
      id: 10,
      documentId: 'art-1',
      mainField: 'article-slug',
      publishedAt: null,
      locale: 'en',
      status: 'draft',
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

  describe('Relation Target publication status', () => {
    it('computes published, draft, and modified statuses in one batched lookup per target type on the Draft tab, and omits status when Draft & Publish is disabled', async () => {
      const fake = createFakeStrapi({
        documents: {
          'api::article.article': [
            // Published with no newer draft edits
            {
              id: 1,
              documentId: 'art-published',
              title: 'Published Article',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              updatedAt: '2026-12-01T10:00:00.000Z',
            },
            {
              id: 2,
              documentId: 'art-published',
              title: 'Published Article',
              locale: 'en',
              status: 'published',
              publishedAt: '2026-12-01T10:00:00.000Z',
              updatedAt: '2026-12-01T10:00:00.000Z',
            },
            // Never published
            {
              id: 3,
              documentId: 'art-draft',
              title: 'Draft Only Article',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              updatedAt: '2026-12-01T10:00:00.000Z',
            },
            // Published with unpublished draft edits (draft updatedAt > published updatedAt)
            {
              id: 4,
              documentId: 'art-modified',
              title: 'Modified Article (Edited)',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              updatedAt: '2026-12-02T15:30:00.000Z',
            },
            {
              id: 5,
              documentId: 'art-modified',
              title: 'Modified Article',
              locale: 'en',
              status: 'published',
              publishedAt: '2026-12-01T10:00:00.000Z',
              updatedAt: '2026-12-01T10:00:00.000Z',
            },
          ],
          'api::category.category': [
            { id: 21, documentId: 'cat-1', name: 'News', updatedAt: '2026-12-01T10:00:00.000Z' },
          ],
        },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const articles = await port.findRelationTargets(
        queryFor({
          targetUid: 'api::article.article',
          documentIds: ['art-published', 'art-draft', 'art-modified'],
          status: 'draft',
        }),
      );
      const categories = await port.findRelationTargets(
        queryFor({
          targetUid: 'api::category.category',
          documentIds: ['cat-1'],
          localized: false,
          status: 'draft',
        }),
      );

      expect(articles.found['art-published']).toEqual({
        id: 1,
        documentId: 'art-published',
        mainField: 'Published Article',
        publishedAt: null,
        locale: 'en',
        status: 'published',
      });
      expect(articles.found['art-draft']).toEqual({
        id: 3,
        documentId: 'art-draft',
        mainField: 'Draft Only Article',
        publishedAt: null,
        locale: 'en',
        status: 'draft',
      });
      expect(articles.found['art-modified']).toEqual({
        id: 4,
        documentId: 'art-modified',
        mainField: 'Modified Article (Edited)',
        publishedAt: null,
        locale: 'en',
        status: 'modified',
      });
      // Extra fields like updatedAt must never reach the response
      expect(articles.found['art-published']).not.toHaveProperty('updatedAt');
      expect(articles.found['art-modified']).not.toHaveProperty('updatedAt');

      // Draft & Publish disabled -> no status field and no status lookup
      expect(categories.found['cat-1']).toEqual({
        id: 21,
        documentId: 'cat-1',
        mainField: 'News',
      });
      expect(categories.found['cat-1']).not.toHaveProperty('status');

      // One batched status lookup for all 3 articles, zero for category
      expect(fake.statusLookupCalls).toEqual([
        {
          uid: 'api::article.article',
          documentIds: ['art-published', 'art-draft', 'art-modified'],
          locales: ['en', 'en', 'en'],
        },
      ]);
    });

    it('computes status for the locale being shown, not another locale of the same document', async () => {
      const fake = createFakeStrapi({
        documents: {
          'api::article.article': [
            // Published in en
            {
              id: 1,
              documentId: 'art-1',
              title: 'English',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              updatedAt: '2026-12-01T10:00:00.000Z',
            },
            {
              id: 2,
              documentId: 'art-1',
              title: 'English',
              locale: 'en',
              status: 'published',
              publishedAt: '2026-12-01T10:00:00.000Z',
              updatedAt: '2026-12-01T10:00:00.000Z',
            },
            // Draft-only in tr
            {
              id: 3,
              documentId: 'art-1',
              title: 'Türkçe',
              locale: 'tr',
              status: 'draft',
              publishedAt: null,
              updatedAt: '2026-12-01T10:00:00.000Z',
            },
          ],
        },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      const trLookup = await port.findRelationTargets(
        queryFor({ documentIds: ['art-1'], sourceLocale: 'en', targetLocale: 'tr', status: 'draft' }),
      );
      const enLookup = await port.findRelationTargets(
        queryFor({ documentIds: ['art-1'], sourceLocale: 'en', targetLocale: null, status: 'draft' }),
      );

      expect(trLookup.found['art-1']?.status).toBe('draft');
      expect(enLookup.found['art-1']?.status).toBe('published');
    });

    it('runs the status lookup only for targets that survived permission checks, never for unreadable targets', async () => {
      const fake = createFakeStrapi({
        canReadEntity: (_uid, entity) => entity['ownerId'] === 7,
        documents: {
          'api::article.article': [
            {
              id: 1,
              documentId: 'art-allowed',
              title: 'Allowed',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              updatedAt: '2026-12-01T10:00:00.000Z',
              ownerId: 7,
            },
            {
              id: 2,
              documentId: 'art-allowed',
              title: 'Allowed',
              locale: 'en',
              status: 'published',
              publishedAt: '2026-12-01T10:00:00.000Z',
              updatedAt: '2026-12-01T10:00:00.000Z',
              ownerId: 7,
            },
            {
              id: 3,
              documentId: 'art-forbidden',
              title: 'Forbidden',
              locale: 'en',
              status: 'draft',
              publishedAt: null,
              updatedAt: '2026-12-01T10:00:00.000Z',
              ownerId: 999,
            },
            {
              id: 4,
              documentId: 'art-forbidden',
              title: 'Forbidden',
              locale: 'en',
              status: 'published',
              publishedAt: '2026-12-01T10:00:00.000Z',
              updatedAt: '2026-12-01T10:00:00.000Z',
              ownerId: 999,
            },
          ],
        },
      });
      const port = createV5ResolvePort(fake.strapi as never, { userAbility: USER_ABILITY });

      // Mix of allowed + forbidden
      const mixed = await port.findRelationTargets(
        queryFor({ documentIds: ['art-allowed', 'art-forbidden'], status: 'draft' }),
      );
      expect(mixed.found['art-allowed']?.status).toBe('published');
      expect(mixed.found['art-forbidden']).toBeUndefined();
      expect(fake.statusLookupCalls).toEqual([
        { uid: 'api::article.article', documentIds: ['art-allowed'], locales: ['en'] },
      ]);

      // All forbidden -> zero status lookups
      fake.statusLookupCalls.length = 0;
      const noneAllowed = await port.findRelationTargets(
        queryFor({ documentIds: ['art-forbidden'], status: 'draft' }),
      );
      expect(noneAllowed.found).toEqual({});
      expect(fake.statusLookupCalls).toEqual([]);
    });
  });
});
