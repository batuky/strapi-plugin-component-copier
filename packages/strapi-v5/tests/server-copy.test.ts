import { describe, expect, it, vi } from 'vitest';
import serverPlugin from '../server/src';
import { SAMPLE_BLOCKS, V5_COMPONENTS, V5_CONTENT_TYPES } from './fixtures/strapi-v5-schema';

interface FakePermissionChecker {
  can: { read: (entity?: unknown) => boolean };
  cannot: { read: (entity?: unknown) => boolean };
  sanitizedQuery: { read: (query: Record<string, unknown>) => Promise<Record<string, unknown>> };
  sanitizeOutput: (entity: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

interface FakeStrapiOptions {
  documents?: Record<string, Record<string, unknown>[]>;
  canReadModel?: boolean;
  canReadEntity?: (entity: Record<string, unknown>) => boolean;
  sanitizeOutput?: (entity: Record<string, unknown>) => Record<string, unknown>;
  pluginConfig?: Record<string, unknown>;
  contentTypes?: Record<string, unknown>;
  components?: Record<string, unknown>;
}

function createFakeStrapi(options: FakeStrapiOptions = {}) {
  const {
    documents = {},
    canReadModel = true,
    canReadEntity = () => true,
    sanitizeOutput = (entity) => entity,
    pluginConfig = {},
    contentTypes = V5_CONTENT_TYPES,
    components = V5_COMPONENTS,
  } = options;

  const findOneCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];
  const findFirstCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];
  const sanitizedQueryCalls: Array<Record<string, unknown>> = [];

  const permissionCheckerFactory = vi.fn(({ model }: { userAbility: unknown; model: string }) => {
    void model;
    const checker: FakePermissionChecker = {
      can: {
        read: (entity?: unknown) =>
          entity ? canReadModel && canReadEntity(entity as Record<string, unknown>) : canReadModel,
      },
      cannot: {
        read: (entity?: unknown) =>
          entity
            ? !(canReadModel && canReadEntity(entity as Record<string, unknown>))
            : !canReadModel,
      },
      sanitizedQuery: {
        read: async (query: Record<string, unknown>) => {
          sanitizedQueryCalls.push(query);
          return query;
        },
      },
      sanitizeOutput: async (entity: Record<string, unknown>) => sanitizeOutput(entity),
    };
    return checker;
  });

  const strapi = {
    contentTypes,
    components,
    getModel: (uid: string) =>
      (contentTypes as Record<string, unknown>)[uid] ??
      (components as Record<string, unknown>)[uid],
    config: {
      get: (key: string, defaultVal?: unknown) => {
        if (key === 'plugin::component-copier') {
          return { ...serverPlugin.config.default, ...pluginConfig };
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
    documents: (uid: string) => ({
      findOne: async (params: Record<string, unknown>) => {
        findOneCalls.push({ uid, params });
        const list = documents[uid] ?? [];
        return (
          list.find((doc) => {
            const matchDocId = doc['documentId'] === params['documentId'];
            const matchStatus =
              params['status'] === undefined || doc['status'] === params['status'];
            const matchLocale =
              params['locale'] === undefined || doc['locale'] === params['locale'];
            return matchDocId && matchStatus && matchLocale;
          }) ?? null
        );
      },
      findFirst: async (params: Record<string, unknown>) => {
        findFirstCalls.push({ uid, params });
        const list = documents[uid] ?? [];
        return (
          list.find((doc) => {
            const matchStatus =
              params['status'] === undefined || doc['status'] === params['status'];
            const matchLocale =
              params['locale'] === undefined || doc['locale'] === params['locale'];
            return matchStatus && matchLocale;
          }) ?? null
        );
      },
    }),
  };

  return {
    strapi,
    findOneCalls,
    findFirstCalls,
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

describe('Strapi v5 server adapter — POST /component-copier/copy (Seam 2)', () => {
  it('registers admin-authenticated copy route and zero-config defaults', () => {
    expect(serverPlugin.config.default).toEqual({
      maxDepth: 10,
      maxHistoryItems: 10,
    });

    const adminRoutes = serverPlugin.routes.admin;
    expect(adminRoutes.type).toBe('admin');
    const copyRoute = adminRoutes.routes.find((r) => r.method === 'POST' && r.path === '/copy');
    expect(copyRoute).toBeDefined();
    expect(copyRoute?.handler).toBe('copier.copy');
    expect(copyRoute?.config?.policies).toContain('admin::isAuthenticatedAdmin');
  });

  it('copies a Dynamic Zone item via Document Service with targeted single-slot populate and returns ClipboardItemV1', async () => {
    const heroRaw = {
      id: 901,
      documentId: 'comp-doc-ignored',
      __component: 'sections.hero',
      __temp_key__: 'a0',
      title: 'Launch Hero',
      bodyBlocks: SAMPLE_BLOCKS,
      enabled: true,
      themeJson: { accent: '#4945ff' },
      apiKey: 'super-secret-password',
      internalFlag: 'private-flag-value',
      primaryCta: {
        id: 55,
        label: 'Get Started',
        href: '/signup',
        variant: 'primary',
        secretToken: 'nested-secret',
      },
      highlights: [
        {
          id: 71,
          __temp_key__: 'a0',
          title: 'Fast',
          description: 'Zero-config setup',
          order: 1,
          cta: { id: 81, label: 'Learn', href: '/fast', variant: 'secondary' },
        },
      ],
      cover: null,
      featuredArticles: [],
    };

    const { strapi, findOneCalls, sanitizedQueryCalls } = createFakeStrapi({
      documents: {
        'api::page.page': [
          {
            id: 10,
            documentId: 'page-doc-1',
            locale: 'en',
            status: 'draft',
            title: 'Home',
            sections: [heroRaw],
          },
        ],
      },
    });

    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });
    const ctx = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-doc-1',
      slotName: 'sections',
      slotKind: 'dynamiczone',
      index: 0,
      locale: 'en',
      status: 'draft',
      sourceOrigin: 'https://cms.example.com',
    });

    await controller.copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(sanitizedQueryCalls).toHaveLength(1);
    expect(findOneCalls).toHaveLength(1);
    expect(findOneCalls[0]?.uid).toBe('api::page.page');
    expect(findOneCalls[0]?.params['documentId']).toBe('page-doc-1');
    expect(findOneCalls[0]?.params['status']).toBe('draft');
    expect(findOneCalls[0]?.params['locale']).toBe('en');

    // Targeted single-slot populate: only "sections" populated, never sibling slots like "metadata" or "highlights"
    const populate = findOneCalls[0]?.params['populate'] as Record<string, unknown>;
    expect(Object.keys(populate)).toEqual(['sections']);
    const sectionsOn = (populate['sections'] as { on: Record<string, unknown> }).on;
    const heroPop = sectionsOn['sections.hero'] as { populate: Record<string, unknown> };
    expect(
      (heroPop.populate['featuredArticles'] as { fields: string[] }).fields,
    ).toContain('documentId');

    const response = ctx.body as {
      item: Record<string, unknown>;
      warnings: Array<{ code: string }>;
    };
    expect(response.item['schemaVersion']).toBe(1);
    expect(response.item['strapiMajor']).toBe(5);
    expect(response.item['sourceOrigin']).toBe('https://cms.example.com');
    expect(response.item['sourceModelUid']).toBe('api::page.page');
    expect(response.item['sourceSlot']).toBe('sections');
    expect(response.item['sourceSlotKind']).toBe('dynamiczone');
    expect(response.item['sourceLocale']).toBe('en');
    expect(response.item['sourceStatus']).toBe('draft');
    expect(response.item['componentUid']).toBe('sections.hero');
    expect(response.item['previewLabel']).toBe('Launch Hero');

    const data = response.item['data'] as Record<string, unknown>;
    expect(data['id']).toBeUndefined();
    expect(data['documentId']).toBeUndefined();
    expect(data['__temp_key__']).toBeUndefined();
    expect(data['apiKey']).toBeUndefined();
    expect(data['internalFlag']).toBeUndefined();
    expect(data['bodyBlocks']).toEqual(SAMPLE_BLOCKS);
    expect(data['themeJson']).toEqual({ accent: '#4945ff' });

    const primaryCta = data['primaryCta'] as Record<string, unknown>;
    expect(primaryCta['id']).toBeUndefined();
    expect(primaryCta['secretToken']).toBeUndefined();
    expect(primaryCta['label']).toBe('Get Started');

    const highlights = data['highlights'] as Array<Record<string, unknown>>;
    expect(highlights).toHaveLength(1);
    expect(highlights[0]?.['id']).toBeUndefined();
    expect(highlights[0]?.['__temp_key__']).toBeUndefined();
    expect((highlights[0]?.['cta'] as Record<string, unknown>)['id']).toBeUndefined();

    expect(response.warnings.some((w) => w.code === 'STRIPPED_SENSITIVE_FIELD')).toBe(true);
  });

  it('enforces model-level and row-level Content Manager read RBAC (403) and field-level sanitizeOutput', async () => {
    // 1. Model-level forbidden — Document Service must NOT be queried
    const denied = createFakeStrapi({ canReadModel: false });
    const deniedController = serverPlugin.controllers.copier({ strapi: denied.strapi as never });
    const deniedCtx = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-doc-1',
      slotName: 'sections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });

    await deniedController.copy(deniedCtx as never);
    expect(deniedCtx.status).toBe(403);
    expect(denied.findOneCalls).toHaveLength(0);

    // 2. Row-level forbidden (e.g., isCreator condition fails)
    const rowDenied = createFakeStrapi({
      canReadModel: true,
      canReadEntity: (entity) => entity['ownerId'] === 42,
      documents: {
        'api::page.page': [
          {
            id: 11,
            documentId: 'page-other-owner',
            status: 'draft',
            ownerId: 99,
            metadata: { id: 1, metaTitle: 'Secret' },
          },
        ],
      },
    });
    const rowDeniedController = serverPlugin.controllers.copier({ strapi: rowDenied.strapi as never });
    const rowDeniedCtx = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-other-owner',
      slotName: 'metadata',
      slotKind: 'single',
      sourceOrigin: 'https://cms.example.com',
    });

    await rowDeniedController.copy(rowDeniedCtx as never);
    expect(rowDeniedCtx.status).toBe(403);

    // 3. Field-level sanitizeOutput strips restricted fields
    const fieldRestricted = createFakeStrapi({
      documents: {
        'api::page.page': [
          {
            id: 12,
            documentId: 'page-doc-2',
            status: 'draft',
            metadata: {
              id: 2,
              metaTitle: 'Visible Title',
              metaDescription: 'Restricted Description',
            },
          },
        ],
      },
      sanitizeOutput: (entity) => {
        const meta = entity['metadata'] as Record<string, unknown>;
        return {
          ...entity,
          metadata: {
            id: meta['id'],
            metaTitle: meta['metaTitle'],
          },
        };
      },
    });

    const restrictedController = serverPlugin.controllers.copier({
      strapi: fieldRestricted.strapi as never,
    });
    const restrictedCtx = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-doc-2',
      slotName: 'metadata',
      slotKind: 'single',
      sourceOrigin: 'https://cms.example.com',
    });

    await restrictedController.copy(restrictedCtx as never);
    expect(restrictedCtx.status).toBe(200);
    const body = restrictedCtx.body as { item: { data: Record<string, unknown> } };
    expect(body.item.data['metaTitle']).toBe('Visible Title');
    expect(body.item.data['metaDescription']).toBeUndefined();
  });

  it('reads the requested draft or published document status via Document Service', async () => {
    const { strapi, findOneCalls } = createFakeStrapi({
      documents: {
        'api::page.page': [
          {
            id: 20,
            documentId: 'page-dual',
            locale: 'en',
            status: 'draft',
            metadata: { id: 1, metaTitle: 'Draft SEO Title' },
          },
          {
            id: 21,
            documentId: 'page-dual',
            locale: 'en',
            status: 'published',
            metadata: { id: 2, metaTitle: 'Published SEO Title' },
          },
        ],
      },
    });

    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });

    const pubCtx = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-dual',
      slotName: 'metadata',
      slotKind: 'single',
      locale: 'en',
      status: 'published',
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(pubCtx as never);
    expect(pubCtx.status).toBe(200);
    expect(findOneCalls[0]?.params['status']).toBe('published');
    expect(
      (pubCtx.body as { item: { data: Record<string, unknown>; sourceStatus: string } }).item,
    ).toMatchObject({
      sourceStatus: 'published',
      data: { metaTitle: 'Published SEO Title' },
    });

    const draftCtx = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-dual',
      slotName: 'metadata',
      slotKind: 'single',
      locale: 'en',
      status: 'draft',
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(draftCtx as never);
    expect(draftCtx.status).toBe(200);
    expect(
      (draftCtx.body as { item: { data: Record<string, unknown>; sourceStatus: string } }).item,
    ).toMatchObject({
      sourceStatus: 'draft',
      data: { metaTitle: 'Draft SEO Title' },
    });
  });

  it('supports Single Type (findFirst), non-localized models (omitting locale), and Repeatable Component items', async () => {
    const { strapi, findFirstCalls, findOneCalls } = createFakeStrapi({
      documents: {
        'api::homepage.homepage': [
          {
            id: 1,
            documentId: 'home-doc-1',
            status: 'published',
            metadata: {
              id: 50,
              metaTitle: 'Homepage SEO',
              noIndex: false,
              robotsConfig: { follow: true },
            },
          },
        ],
        'api::page.page': [
          {
            id: 30,
            documentId: 'page-rep-1',
            locale: 'tr',
            status: 'draft',
            highlights: [
              { id: 100, title: 'First', description: 'One', order: 1 },
              {
                id: 101,
                title: 'Second',
                description: 'Two',
                order: 2,
                cta: { id: 201, label: 'Go', href: '/go', variant: 'primary' },
              },
            ],
          },
        ],
      },
    });

    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });

    // Single type without documentId + non-localized model
    const singleTypeCtx = createFakeCtx({
      modelUid: 'api::homepage.homepage',
      slotName: 'metadata',
      slotKind: 'single',
      locale: 'en', // should be omitted because homepage is not localized
      status: 'published',
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(singleTypeCtx as never);
    expect(singleTypeCtx.status).toBe(200);
    expect(findFirstCalls).toHaveLength(1);
    expect(findFirstCalls[0]?.params['locale']).toBeUndefined();
    expect(
      (singleTypeCtx.body as { item: { sourceLocale: string | null; componentUid: string } }).item,
    ).toMatchObject({
      sourceLocale: null,
      componentUid: 'meta.seo',
    });

    // Repeatable Component at index 1
    const repCtx = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-rep-1',
      slotName: 'highlights',
      slotKind: 'repeatable',
      index: 1,
      locale: 'tr',
      status: 'draft',
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(repCtx as never);
    expect(repCtx.status).toBe(200);
    expect(findOneCalls[0]?.params['locale']).toBe('tr');
    const repItem = (repCtx.body as { item: Record<string, unknown> }).item;
    expect(repItem['componentUid']).toBe('elements.highlight');
    expect(repItem['sourceSlotKind']).toBe('repeatable');
    expect(repItem['data']).toEqual({
      title: 'Second',
      description: 'Two',
      order: 2,
      cta: { label: 'Go', href: '/go', variant: 'primary' },
    });
  });

  it('returns 404 for missing documents, unknown slots, empty single slots, or out-of-range indices, and 400 for invalid payloads', async () => {
    const { strapi } = createFakeStrapi({
      documents: {
        'api::page.page': [
          {
            id: 1,
            documentId: 'page-1',
            status: 'draft',
            metadata: null,
            sections: [],
          },
        ],
      },
    });
    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });

    // Missing document
    const missingDoc = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'does-not-exist',
      slotName: 'metadata',
      slotKind: 'single',
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(missingDoc as never);
    expect(missingDoc.status).toBe(404);

    // Empty single component slot
    const emptySingle = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-1',
      slotName: 'metadata',
      slotKind: 'single',
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(emptySingle as never);
    expect(emptySingle.status).toBe(404);

    // Out-of-bounds DZ index
    const badIndex = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-1',
      slotName: 'sections',
      slotKind: 'dynamiczone',
      index: 3,
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(badIndex as never);
    expect(badIndex.status).toBe(404);

    // Unknown slot
    const badSlot = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-1',
      slotName: 'nonExistentSlot',
      slotKind: 'single',
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(badSlot as never);
    expect(badSlot.status).toBe(404);

    // Invalid request body (missing index for dynamiczone)
    const missingIndex = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-1',
      slotName: 'sections',
      slotKind: 'dynamiczone',
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(missingIndex as never);
    expect(missingIndex.status).toBe(400);

    // Mismatched slotKind
    const wrongKind = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-1',
      slotName: 'metadata',
      slotKind: 'repeatable',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await controller.copy(wrongKind as never);
    expect(wrongKind.status).toBe(400);
  });

  it('honors overridable plugin config maxDepth and validates invalid config overrides', async () => {
    expect(() => serverPlugin.config.validator({ maxDepth: 0 })).toThrow();
    expect(() => serverPlugin.config.validator({ maxHistoryItems: -2 })).toThrow();
    expect(() => serverPlugin.config.validator({ maxDepth: 4, maxHistoryItems: 20 })).not.toThrow();

    const { strapi } = createFakeStrapi({
      pluginConfig: { maxDepth: 1 },
      documents: {
        'api::page.page': [
          {
            id: 40,
            documentId: 'page-depth',
            status: 'draft',
            sections: [
              {
                id: 1,
                __component: 'sections.hero',
                title: 'Depth test',
                highlights: [
                  {
                    id: 2,
                    title: 'Level 1',
                    cta: { id: 3, label: 'Level 2 truncated' },
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    const controller = serverPlugin.controllers.copier({ strapi: strapi as never });
    const ctx = createFakeCtx({
      modelUid: 'api::page.page',
      documentId: 'page-depth',
      slotName: 'sections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });

    await controller.copy(ctx as never);
    expect(ctx.status).toBe(200);
    const body = ctx.body as {
      item: { data: { highlights: Array<Record<string, unknown>> } };
      warnings: Array<{ code: string }>;
    };
    expect(body.item.data.highlights[0]?.['cta']).toBeNull();
    expect(body.warnings.some((w) => w.code === 'MAX_DEPTH_REACHED')).toBe(true);
  });
});
