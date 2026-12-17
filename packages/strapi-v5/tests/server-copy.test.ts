import { describe, expect, it, vi } from 'vitest';
import type { ClipboardItemV1, CopierWarning } from '@strapi-plugin-component-copier/core';
import serverPlugin from '../server/src';
import { V5_COMPONENTS, V5_CONTENT_TYPES } from './fixtures/strapi-v5-schema';

// Copy rules (slot/index validation, stale-hint retry, extraction, failure reasons, source
// locale, snapshot warnings) belong to core and are tested in packages/core/tests/slot-copy.test.ts
// against a fake copy port. This suite keeps only the v5 copy port's contract (Document Service
// call shape with permission query, locale and status), the controller's model-level RBAC and
// status mapping, and one HTTP smoke test.

type Doc = Record<string, unknown>;

interface FakeStrapiOptions {
  documents?: Record<string, Doc[]>;
  canReadModel?: boolean;
  canReadEntity?: (entity: Doc) => boolean;
  sanitizedQueryRead?: (query: Doc) => Doc;
  pluginConfig?: Record<string, unknown>;
  contentTypes?: Record<string, unknown>;
  componentConfigurations?: Record<string, Doc>;
}

/** Content types as Strapi v5 exposes them: the homepage is a single type. */
const CONTENT_TYPES: Record<string, unknown> = {
  ...V5_CONTENT_TYPES,
  'api::homepage.homepage': { ...V5_CONTENT_TYPES['api::homepage.homepage'], kind: 'singleType' },
  'api::page.page': { ...V5_CONTENT_TYPES['api::page.page'], kind: 'collectionType' },
};

function createFakeStrapi(options: FakeStrapiOptions = {}) {
  const {
    documents = {},
    canReadModel = true,
    canReadEntity = () => true,
    sanitizedQueryRead = (query) => query,
    pluginConfig = {},
    contentTypes = CONTENT_TYPES,
    componentConfigurations = {},
  } = options;

  const findOneCalls: Array<{ uid: string; params: Doc }> = [];
  const findFirstCalls: Array<{ uid: string; params: Doc }> = [];
  const sanitizedQueryCalls: Doc[] = [];

  const requestsCreatedBy = (populate: unknown): boolean => {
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
  };

  const projectForPopulate = (doc: Doc, params: Doc): Doc => {
    const clone = structuredClone(doc);
    if ('createdBy' in clone && !requestsCreatedBy(params['populate'])) {
      delete clone['createdBy'];
    }
    return clone;
  };

  const matches = (doc: Doc, params: Doc) =>
    (params['status'] === undefined || doc['status'] === params['status']) &&
    (params['locale'] === undefined || doc['locale'] === params['locale']);

  const strapi = {
    contentTypes,
    components: V5_COMPONENTS,
    config: {
      get: (key: string, defaultVal?: unknown) =>
        key === 'plugin::component-copier'
          ? { ...serverPlugin.config.default, ...pluginConfig }
          : defaultVal,
    },
    plugin: (name: string) => ({
      service: (serviceName: string) => {
        if (name === 'content-manager' && serviceName === 'permission-checker') {
          return {
            create: () => ({
              can: { read: (entity?: Doc) => canReadModel && (!entity || canReadEntity(entity)) },
              cannot: {
                read: (entity?: Doc) => !(canReadModel && (!entity || canReadEntity(entity))),
              },
              sanitizedQuery: {
                read: async (query: Doc) => {
                  sanitizedQueryCalls.push(query);
                  return sanitizedQueryRead(query);
                },
              },
              sanitizeOutput: async (entity: Doc) => entity,
            }),
          };
        }
        if (name === 'content-manager' && serviceName === 'components') {
          return {
            findConfiguration: async (component: { uid: string }) => {
              const cfg = componentConfigurations[component.uid];
              return cfg ? structuredClone(cfg) : { uid: component.uid, metadatas: {} };
            },
          };
        }
        if (name === 'component-copier' && serviceName === 'copier') {
          return serverPlugin.services.copier({ strapi: strapi as never });
        }
        throw new Error(`Unexpected service: ${name}.${serviceName}`);
      },
    }),
    documents: (uid: string) => ({
      findOne: async (params: Doc) => {
        findOneCalls.push({ uid, params });
        const found = (documents[uid] ?? []).find(
          (doc) => doc['documentId'] === params['documentId'] && matches(doc, params),
        );
        return found ? projectForPopulate(found, params) : null;
      },
      findFirst: async (params: Doc) => {
        findFirstCalls.push({ uid, params });
        const found = (documents[uid] ?? []).find((doc) => matches(doc, params));
        return found ? projectForPopulate(found, params) : null;
      },
    }),
  };

  return { strapi, findOneCalls, findFirstCalls, sanitizedQueryCalls };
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

function controllerFor(fake: ReturnType<typeof createFakeStrapi>) {
  return serverPlugin.controllers.copier({ strapi: fake.strapi as never });
}

const heroPage: Doc = {
  id: 10,
  documentId: 'page-doc-1',
  locale: 'en',
  status: 'draft',
  sections: [{ id: 1, __component: 'sections.hero', title: 'Hero' }],
};

function dzCopyBody(overrides: Record<string, unknown> = {}) {
  return {
    modelUid: 'api::page.page',
    documentId: 'page-doc-1',
    slotName: 'sections',
    slotKind: 'dynamiczone',
    index: 0,
    sourceOrigin: 'https://cms.example.com',
    ...overrides,
  };
}

function itemOf(ctx: { body: unknown }): ClipboardItemV1 {
  return (ctx.body as { item: ClipboardItemV1 }).item;
}

describe('Strapi v5 copy endpoint (port contract + smoke)', () => {
  it('registers authenticated admin routes and zero-config defaults (maxDepth: 10, maxHistoryItems: 10)', () => {
    expect(serverPlugin.config.default).toEqual({ maxDepth: 10, maxHistoryItems: 10 });
    expect(() => serverPlugin.config.validator({ maxDepth: 0 })).toThrow();
    expect(() => serverPlugin.config.validator({ maxHistoryItems: -2 })).toThrow();
    expect(() => serverPlugin.config.validator({ maxDepth: 4, maxHistoryItems: 20 })).not.toThrow();

    expect(serverPlugin.routes.admin.type).toBe('admin');
    for (const [method, path, handler] of [
      ['POST', '/copy', 'copier.copy'],
      ['GET', '/config', 'copier.config'],
    ] as const) {
      const route = serverPlugin.routes.admin.routes.find(
        (r) => r.method === method && r.path === path,
      );
      expect(route?.handler).toBe(handler);
      expect(route?.config?.policies).toContain('admin::isAuthenticatedAdmin');
    }
  });

  it('smoke: POST /copy returns a Clipboard Item v1 with warnings and maxHistoryItems', async () => {
    const fake = createFakeStrapi({
      pluginConfig: { maxHistoryItems: 4 },
      documents: {
        'api::page.page': [
          {
            ...heroPage,
            sections: [
              { id: 901, __component: 'sections.hero', title: 'Launch Hero', apiKey: 'secret' },
            ],
          },
        ],
      },
    });
    const ctx = createFakeCtx(dzCopyBody({ locale: 'en', status: 'draft' }));

    await controllerFor(fake).copy(ctx as never);

    expect(ctx.status).toBe(200);
    const body = ctx.body as { item: ClipboardItemV1; warnings: CopierWarning[]; maxHistoryItems: number };
    expect(body.maxHistoryItems).toBe(4);
    expect(body.item).toMatchObject({
      schemaVersion: 1,
      strapiMajor: 5,
      sourceOrigin: 'https://cms.example.com',
      sourceModelUid: 'api::page.page',
      sourceSlot: 'sections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      sourceStatus: 'draft',
      componentUid: 'sections.hero',
    });
    expect(body.item.data['title']).toBe('Launch Hero');
    expect(body.warnings).toContainEqual(
      expect.objectContaining({ code: 'STRIPPED_SENSITIVE_FIELD', path: 'apiKey' }),
    );
  });

  it('maps core failure reasons to HTTP statuses (400 for slot-kind mismatch and invalid index, 404 not found, 403 forbidden)', async () => {
    const fake = createFakeStrapi({
      canReadEntity: (entity) => entity['documentId'] !== 'page-other-owner',
      documents: {
        'api::page.page': [heroPage, { ...heroPage, id: 11, documentId: 'page-other-owner' }],
      },
    });
    const ctrl = controllerFor(fake);

    for (const [body, status] of [
      [dzCopyBody({ slotKind: 'repeatable' }), 400],
      [dzCopyBody({ index: undefined }), 400],
      [dzCopyBody({ documentId: 'does-not-exist' }), 404],
      [dzCopyBody({ index: 3 }), 404],
      [dzCopyBody({ documentId: 'page-other-owner' }), 403],
    ] as const) {
      const ctx = createFakeCtx(body);
      await ctrl.copy(ctx as never);
      expect({ body, status: ctx.status }).toEqual({ body, status });
    }
  });

  it('checks model-level read RBAC in the controller before any query or slot disclosure', async () => {
    const fake = createFakeStrapi({
      canReadModel: false,
      documents: { 'api::page.page': [heroPage] },
    });

    // A slot that does not exist must not be disclosed as 404 to an editor without read access.
    const ctx = createFakeCtx(dzCopyBody({ slotName: 'nonExistentZone' }));
    await controllerFor(fake).copy(ctx as never);

    expect(ctx.status).toBe(403);
    expect(fake.sanitizedQueryCalls).toHaveLength(0);
    expect(fake.findOneCalls).toHaveLength(0);
    expect(fake.findFirstCalls).toHaveLength(0);
  });

  it('returns 403 without admin userAbility, and 400 for an invalid body or a collection type without documentId, without querying', async () => {
    const fake = createFakeStrapi({ documents: { 'api::page.page': [heroPage] } });
    const ctrl = controllerFor(fake);

    const ctxNoAbility = createFakeCtx(dzCopyBody(), null);
    await ctrl.copy(ctxNoAbility as never);
    expect(ctxNoAbility.status).toBe(403);

    const ctxMalformed = createFakeCtx({ modelUid: '', slotKind: 'invalid-kind' });
    await ctrl.copy(ctxMalformed as never);
    expect(ctxMalformed.status).toBe(400);

    const ctxNoDocumentId = createFakeCtx(dzCopyBody({ documentId: undefined }));
    await ctrl.copy(ctxNoDocumentId as never);
    expect(ctxNoDocumentId.status).toBe(400);

    expect(fake.findOneCalls).toHaveLength(0);
    expect(fake.findFirstCalls).toHaveLength(0);
  });

  it('fetches a collection-type Source Entry with documents(uid).findOne({ documentId, locale, status, populate }) for the requested slot only', async () => {
    const fake = createFakeStrapi({ documents: { 'api::page.page': [heroPage] } });
    const ctx = createFakeCtx(dzCopyBody({ locale: 'en', status: 'draft' }));

    await controllerFor(fake).copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(fake.findFirstCalls).toHaveLength(0);
    expect(fake.findOneCalls).toHaveLength(1);
    const call = fake.findOneCalls[0]!;
    expect(call.uid).toBe('api::page.page');
    expect(call.params).toMatchObject({ documentId: 'page-doc-1', locale: 'en', status: 'draft' });
    expect(Object.keys(call.params['populate'] as Doc)).toEqual(['sections']);
  });

  it('fetches a single-type Source Entry with documents(uid).findFirst and omits the locale of a non-localized model', async () => {
    const fake = createFakeStrapi({
      documents: {
        'api::homepage.homepage': [
          { id: 1, documentId: 'home-doc-1', status: 'published', metadata: { id: 50, metaTitle: 'Homepage SEO' } },
        ],
      },
    });
    const ctx = createFakeCtx({
      modelUid: 'api::homepage.homepage',
      slotName: 'metadata',
      slotKind: 'single',
      locale: 'en',
      status: 'published',
      sourceOrigin: 'https://cms.example.com',
    });

    await controllerFor(fake).copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(fake.findOneCalls).toHaveLength(0);
    expect(fake.findFirstCalls).toHaveLength(1);
    expect(fake.findFirstCalls[0]!.params).not.toHaveProperty('locale');
    expect(fake.findFirstCalls[0]!.params).not.toHaveProperty('documentId');
    expect(itemOf(ctx)).toMatchObject({ sourceLocale: null, componentUid: 'meta.seo' });
    expect(itemOf(ctx).data['metaTitle']).toBe('Homepage SEO');
  });

  it('queries the requested draft or published status and records it on the Clipboard Item, defaulting to draft', async () => {
    const fake = createFakeStrapi({
      documents: {
        'api::page.page': [
          { ...heroPage, sections: [{ id: 1, __component: 'sections.hero', title: 'Draft Hero' }] },
          {
            ...heroPage,
            id: 21,
            status: 'published',
            sections: [{ id: 2, __component: 'sections.hero', title: 'Published Hero' }],
          },
        ],
      },
    });
    const ctrl = controllerFor(fake);

    const published = createFakeCtx(dzCopyBody({ status: 'published' }));
    await ctrl.copy(published as never);
    expect(fake.findOneCalls[0]!.params['status']).toBe('published');
    expect(itemOf(published)).toMatchObject({
      sourceStatus: 'published',
      data: { title: 'Published Hero' },
    });

    const unspecified = createFakeCtx(dzCopyBody());
    await ctrl.copy(unspecified as never);
    expect(fake.findOneCalls[1]!.params['status']).toBe('draft');
    expect(itemOf(unspecified)).toMatchObject({ sourceStatus: 'draft', data: { title: 'Draft Hero' } });
  });

  it('sends no status and records none for a model without draft and publish', async () => {
    const homepage = CONTENT_TYPES['api::homepage.homepage'] as Doc;
    const fake = createFakeStrapi({
      contentTypes: {
        ...CONTENT_TYPES,
        'api::homepage.homepage': { ...homepage, options: { draftAndPublish: false } },
      },
      documents: {
        'api::homepage.homepage': [{ id: 1, documentId: 'home-doc-1', metadata: { id: 5, metaTitle: 'SEO' } }],
      },
    });
    const ctx = createFakeCtx({
      modelUid: 'api::homepage.homepage',
      slotName: 'metadata',
      slotKind: 'single',
      status: 'published',
      sourceOrigin: 'https://cms.example.com',
    });

    await controllerFor(fake).copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(fake.findFirstCalls[0]!.params).not.toHaveProperty('status');
    expect(itemOf(ctx).sourceStatus).toBeUndefined();
  });

  it('merges row-level permission filters from sanitizedQuery.read without passing server-built populate through it', async () => {
    const fake = createFakeStrapi({
      sanitizedQueryRead: (query) => ({ ...query, filters: { createdBy: { id: 7 } } }),
      documents: { 'api::page.page': [heroPage] },
    });
    const ctx = createFakeCtx(dzCopyBody({ locale: 'en', status: 'draft' }));

    await controllerFor(fake).copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(fake.sanitizedQueryCalls).toEqual([{ locale: 'en', status: 'draft' }]);
    expect(fake.findOneCalls[0]!.params).toMatchObject({
      filters: { createdBy: { id: 7 } },
      populate: expect.any(Object),
    });
  });

  it('passes the plugin maxDepth config into core', async () => {
    const fake = createFakeStrapi({
      pluginConfig: { maxDepth: 1 },
      documents: {
        'api::page.page': [
          {
            ...heroPage,
            sections: [
              {
                id: 1,
                __component: 'sections.hero',
                highlights: [{ id: 2, title: 'Level 1', cta: { id: 3, label: 'Level 2 truncated' } }],
              },
            ],
          },
        ],
      },
    });
    const ctx = createFakeCtx(dzCopyBody());

    await controllerFor(fake).copy(ctx as never);

    expect(ctx.status).toBe(200);
    const highlights = itemOf(ctx).data['highlights'] as Doc[];
    expect(highlights[0]!['cta']).toBeNull();
  });

  it('GET /config requires admin auth and returns the configured maxHistoryItems', async () => {
    const fake = createFakeStrapi({ pluginConfig: { maxHistoryItems: 4 } });
    const ctrl = controllerFor(fake) as unknown as { config: (ctx: unknown) => Promise<void> };

    const unauthCtx = createFakeCtx(undefined, null);
    await ctrl.config(unauthCtx);
    expect(unauthCtx.status).toBe(403);

    const cfgCtx = createFakeCtx(undefined);
    await ctrl.config(cfgCtx);
    expect(cfgCtx.status).toBe(200);
    expect(cfgCtx.body).toEqual({ maxHistoryItems: 4 });
  });

  it('reads configured Main Field from Content Manager component configuration on Copy', async () => {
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
        'api::page.page': [
          {
            ...heroPage,
            sections: [
              {
                id: 1,
                __component: 'sections.hero',
                heading: 'Hero',
                featuredArticles: [
                  {
                    id: 10,
                    documentId: 'art-1',
                    title: 'Article Title',
                    slug: 'article-slug',
                    locale: 'en',
                    publishedAt: null,
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    const ctx = createFakeCtx(dzCopyBody({ componentUid: 'sections.hero' }));

    await controllerFor(fake).copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(itemOf(ctx).externalRefs).toContainEqual(
      expect.objectContaining({
        kind: 'relation',
        path: 'featuredArticles',
        mainFieldName: 'slug',
        items: [expect.objectContaining({ documentId: 'art-1', mainField: 'article-slug' })],
      }),
    );
  });

  describe('row-level read conditions (e.g. Author "Is creator")', () => {
    const authorOptions = {
      sanitizedQueryRead: (query: Doc) => ({
        ...query,
        filters: { $and: [{ createdBy: { id: { $eq: 7 } } }] },
      }),
      canReadEntity: (entity: Doc) =>
        (entity['createdBy'] as { id?: number } | undefined)?.id === 7,
    };

    it('allows copying from a collection-type entry the Author created, populates only the requested slot + permission relation, and never leaks createdBy', async () => {
      const fake = createFakeStrapi({
        ...authorOptions,
        documents: {
          'api::page.page': [
            {
              ...heroPage,
              createdBy: { id: 7, email: 'author@example.com' },
            },
          ],
        },
      });
      const ctx = createFakeCtx(dzCopyBody({ locale: 'en', status: 'draft' }));

      await controllerFor(fake).copy(ctx as never);

      expect(ctx.status).toBe(200);
      const populateKeys = Object.keys(fake.findOneCalls[0]!.params['populate'] as Doc).sort();
      expect(populateKeys).toEqual(['createdBy', 'sections']);
      expect(JSON.stringify(ctx.body)).not.toContain('createdBy');
      expect(JSON.stringify(ctx.body)).not.toContain('author@example.com');
    });

    it('refuses copying from a collection-type entry created by someone else without disclosing Component Slot content', async () => {
      const fake = createFakeStrapi({
        ...authorOptions,
        documents: {
          'api::page.page': [
            {
              ...heroPage,
              id: 11,
              documentId: 'page-other-owner',
              createdBy: { id: 99, email: 'other@example.com' },
              sections: [{ id: 1, __component: 'sections.hero', title: 'Secret Other Title' }],
            },
          ],
        },
      });
      const ctx = createFakeCtx(dzCopyBody({ documentId: 'page-other-owner' }));

      await controllerFor(fake).copy(ctx as never);

      expect(ctx.status).toBe(403);
      expect(JSON.stringify(ctx.body)).not.toContain('Secret Other Title');
    });

    it('applies the same row-level condition handling to single types (own succeeds without leaking createdBy, other refused without disclosure)', async () => {
      const ownFake = createFakeStrapi({
        ...authorOptions,
        documents: {
          'api::homepage.homepage': [
            {
              id: 1,
              documentId: 'home-doc-1',
              status: 'draft',
              createdBy: { id: 7, email: 'author@example.com' },
              metadata: { id: 50, metaTitle: 'Author Homepage SEO' },
            },
          ],
        },
      });
      const ownCtx = createFakeCtx({
        modelUid: 'api::homepage.homepage',
        slotName: 'metadata',
        slotKind: 'single',
        status: 'draft',
        sourceOrigin: 'https://cms.example.com',
      });
      await controllerFor(ownFake).copy(ownCtx as never);

      expect(ownCtx.status).toBe(200);
      const populateKeys = Object.keys(ownFake.findFirstCalls[0]!.params['populate'] as Doc).sort();
      expect(populateKeys).toEqual(['createdBy', 'metadata']);
      expect(JSON.stringify(ownCtx.body)).not.toContain('createdBy');

      const otherFake = createFakeStrapi({
        ...authorOptions,
        documents: {
          'api::homepage.homepage': [
            {
              id: 2,
              documentId: 'home-doc-2',
              status: 'draft',
              createdBy: { id: 99, email: 'other@example.com' },
              metadata: { id: 51, metaTitle: 'Secret Single Type SEO' },
            },
          ],
        },
      });
      const otherCtx = createFakeCtx({
        modelUid: 'api::homepage.homepage',
        slotName: 'metadata',
        slotKind: 'single',
        status: 'draft',
        sourceOrigin: 'https://cms.example.com',
      });
      await controllerFor(otherFake).copy(otherCtx as never);

      expect(otherCtx.status).toBe(403);
      expect(JSON.stringify(otherCtx.body)).not.toContain('Secret Single Type SEO');
    });

    it('loads root scalar condition fields naturally during Copy (no root fields restriction) without leaking them', async () => {
      const fake = createFakeStrapi({
        sanitizedQueryRead: (query) => ({
          ...query,
          filters: { $and: [{ visibility: { $eq: 'public' } }] },
        }),
        canReadEntity: (entity) => entity['visibility'] === 'public',
        documents: {
          'api::page.page': [
            {
              id: 10,
              documentId: 'page-pub',
              locale: 'en',
              status: 'draft',
              visibility: 'public',
              sections: [{ id: 1, __component: 'sections.hero', heading: 'Public Hero' }],
            },
            {
              id: 11,
              documentId: 'page-int',
              locale: 'en',
              status: 'draft',
              visibility: 'internal',
              sections: [{ id: 2, __component: 'sections.hero', heading: 'Internal Hero' }],
            },
          ],
        },
      });
      const ctrl = controllerFor(fake);

      const okCtx = createFakeCtx({
        modelUid: 'api::page.page',
        documentId: 'page-pub',
        locale: 'en',
        status: 'draft',
        slotName: 'sections',
        slotKind: 'dynamiczone',
        index: 0,
        sourceOrigin: 'https://cms.example.com',
      });
      await ctrl.copy(okCtx as never);
      expect(okCtx.status).toBe(200);
      expect(fake.findOneCalls[0]!.params['fields']).toBeUndefined();
      expect(JSON.stringify(okCtx.body)).not.toContain('visibility');

      const deniedCtx = createFakeCtx({
        modelUid: 'api::page.page',
        documentId: 'page-int',
        locale: 'en',
        status: 'draft',
        slotName: 'sections',
        slotKind: 'dynamiczone',
        index: 0,
        sourceOrigin: 'https://cms.example.com',
      });
      await ctrl.copy(deniedCtx as never);
      expect(deniedCtx.status).toBe(403);
    });
  });
});
