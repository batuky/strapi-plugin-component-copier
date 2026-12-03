import { describe, it, expect } from 'vitest';
import type { ClipboardItemV1, CopierWarning } from '@strapi-plugin-component-copier/core';
import serverPlugin from '../../server/src/index';
import { createFakeKoaContext, createFakeStrapiV4Runtime } from '../fixtures/v4-runtime';

function mountController(runtime: ReturnType<typeof createFakeStrapiV4Runtime>) {
  const copierService = serverPlugin.services.copier({ strapi: runtime.strapi as never });
  runtime.strapi.__setPluginServices({ copier: copierService });
  return serverPlugin.controllers.copier({ strapi: runtime.strapi as never });
}

describe('Strapi v4 Server Seam 2 — POST /component-copier/copy', () => {
  it('registers authenticated admin route and zero-config defaults (maxDepth: 10, maxHistoryItems: 10)', () => {
    expect(serverPlugin.config.default()).toEqual({
      maxDepth: 10,
      maxHistoryItems: 10,
    });
    expect(() => serverPlugin.config.validator({ maxDepth: 0 })).toThrow();
    expect(() => serverPlugin.config.validator({ maxHistoryItems: -1 })).toThrow();
    expect(() => serverPlugin.config.validator({ maxDepth: 12, maxHistoryItems: 20 })).not.toThrow();

    expect(serverPlugin.routes.admin.type).toBe('admin');
    expect(serverPlugin.routes.admin.routes).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        path: '/copy',
        handler: 'copier.copy',
        config: expect.objectContaining({
          policies: expect.arrayContaining(['admin::isAuthenticatedAdmin']),
        }),
      }),
    );
  });

  it('enforces Content Manager read RBAC (model-level, row-level, field-level, and sanitizeOutput)', async () => {
    // 1. Model-level RBAC denied -> 403 without querying entityService
    const deniedModelRuntime = createFakeStrapiV4Runtime({
      permissions: { canReadModel: false },
      entries: {
        'api::page.page': {
          10: { id: 10, contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Secret' }] },
        },
      },
    });
    const deniedModelCtrl = mountController(deniedModelRuntime);
    const ctx1 = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 10,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await deniedModelCtrl.copy(ctx1 as never);
    expect(ctx1.status).toBe(403);
    expect(deniedModelRuntime.findOneCalls).toHaveLength(0);

    // 2. Row-level RBAC condition denied (e.g., isCreator) -> 403
    const deniedRowRuntime = createFakeStrapiV4Runtime({
      permissions: {
        canReadModel: true,
        canReadEntity: (entity) => entity['createdById'] === 99,
      },
      entries: {
        'api::page.page': {
          10: {
            id: 10,
            createdById: 42,
            contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Other User' }],
          },
        },
      },
    });
    const deniedRowCtrl = mountController(deniedRowRuntime);
    const ctx2 = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 10,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await deniedRowCtrl.copy(ctx2 as never);
    expect(ctx2.status).toBe(403);

    // 3. Field-level RBAC denied on slot -> 403
    const deniedSlotRuntime = createFakeStrapiV4Runtime({
      permissions: {
        canReadModel: true,
        canReadField: (_entity, field) => field !== 'contentSections',
      },
      entries: {
        'api::page.page': {
          10: {
            id: 10,
            contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Blocked Slot' }],
          },
        },
      },
    });
    const deniedSlotCtrl = mountController(deniedSlotRuntime);
    const ctx3 = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 10,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await deniedSlotCtrl.copy(ctx3 as never);
    expect(ctx3.status).toBe(403);

    // 4. Field-level sanitizeOutput strips disallowed field inside entity
    const sanitizedRuntime = createFakeStrapiV4Runtime({
      permissions: {
        canReadModel: true,
        sanitizeOutput: (entity) => ({
          ...entity,
          contentSections: (entity['contentSections'] as Array<Record<string, unknown>>).map(
            ({ richContent: _removed, ...rest }) => rest,
          ),
        }),
      },
      entries: {
        'api::page.page': {
          10: {
            id: 10,
            locale: 'en',
            contentSections: [
              {
                id: 500,
                __component: 'sections.hero',
                heading: 'Visible Heading',
                richContent: '<p>Restricted body</p>',
              },
            ],
          },
        },
      },
    });
    const sanitizedCtrl = mountController(sanitizedRuntime);
    const ctx4 = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 10,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await sanitizedCtrl.copy(ctx4 as never);
    expect(ctx4.status).toBe(200);
    const body4 = ctx4.body as { item: ClipboardItemV1 };
    expect(body4.item.data['heading']).toBe('Visible Heading');
    expect(body4.item.data['richContent']).toBeUndefined();
  });

  it('returns 404 for nonexistent model, entry, slot, or out-of-bounds Dynamic Zone index', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: {
        'api::page.page': {
          10: {
            id: 10,
            contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Only Block' }],
          },
        },
      },
    });
    const ctrl = mountController(runtime);

    // Unknown model
    const ctxUnknownModel = createFakeKoaContext({
      modelUid: 'api::missing.missing',
      entryId: 10,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctxUnknownModel as never);
    expect(ctxUnknownModel.status).toBe(404);

    // Missing entry
    const ctxMissingEntry = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 999,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctxMissingEntry as never);
    expect(ctxMissingEntry.status).toBe(404);

    // Missing slot
    const ctxMissingSlot = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 10,
      slotName: 'nonExistentZone',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctxMissingSlot as never);
    expect(ctxMissingSlot.status).toBe(404);

    // Out-of-bounds Dynamic Zone index
    const ctxBadIndex = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 10,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 5,
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctxBadIndex as never);
    expect(ctxBadIndex.status).toBe(404);
  });

  it('returns 403 when admin userAbility is missing and 400 when request body is invalid', async () => {
    const runtime = createFakeStrapiV4Runtime();
    const ctrl = mountController(runtime);

    const ctxNoAbility = createFakeKoaContext(
      {
        modelUid: 'api::page.page',
        entryId: 10,
        slotName: 'contentSections',
        slotKind: 'dynamiczone',
        index: 0,
        sourceOrigin: 'https://cms.example.com',
      },
      { userAbility: undefined },
    );
    await ctrl.copy(ctxNoAbility as never);
    expect(ctxNoAbility.status).toBe(403);
    expect(runtime.findOneCalls).toHaveLength(0);

    const ctxMalformed = createFakeKoaContext({
      modelUid: '',
      slotKind: 'invalid-kind',
    });
    await ctrl.copy(ctxMalformed as never);
    expect(ctxMalformed.status).toBe(400);
  });

  it('populates only the requested Dynamic Zone slot (strapiMajor: 4) and returns a sanitized Clipboard Item v1 with warnings', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: {
        'api::page.page': {
          42: {
            id: 42,
            locale: 'tr',
            shortName: 'Homepage',
            contentSections: [
              {
                id: 700,
                __component: 'sections.blog-slider',
                title: 'Unselected block',
              },
              {
                id: 701,
                __component: 'sections.hero',
                __temp_key__: 4,
                heading: 'Öne Çıkan Hero',
                richContent: '<h2>CKEditor</h2><p>Merhaba Dünya</p>',
                configJson: { layout: 'split', columns: 2 },
                publishTime: '09:30',
                theme: 'dark',
                isFeatured: true,
                apiSecret: 'super-secret-password',
                internalAdminNote: 'do not expose',
                primaryCta: {
                  id: 801,
                  __temp_key__: 0,
                  label: 'Başla',
                  url: '/signup',
                  internalToken: 'cta-secret',
                  nestedBadge: {
                    id: 901,
                    text: 'Yeni',
                    color: 'success',
                  },
                },
                cards: [
                  {
                    id: 850,
                    __temp_key__: 1,
                    title: 'Card A',
                    bodyHtml: '<p>HTML A</p>',
                    secretNote: 'hidden card note',
                    badge: { id: 950, text: 'Pro', color: 'primary' },
                    icon: { id: 30, name: 'icon.svg', url: '/uploads/icon.svg', mime: 'image/svg+xml' },
                  },
                ],
                backgroundImage: {
                  id: 25,
                  name: 'hero.webp',
                  url: '/uploads/hero.webp',
                  mime: 'image/webp',
                  width: 1920,
                  height: 1080,
                },
                featuredBlogs: [
                  { id: 101, title: 'Blog 1', publishedAt: '2026-01-01T00:00:00.000Z', locale: 'tr' },
                ],
              },
            ],
          },
        },
      },
    });

    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 42,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 1,
      sourceOrigin: 'https://cms.parasut.com',
    });

    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);

    // Targeted single-slot populate check (ADR-0003)
    expect(runtime.findOneCalls).toHaveLength(1);
    const populateArg = runtime.findOneCalls[0]!.params['populate'] as Record<string, unknown>;
    expect(Object.keys(populateArg)).toEqual(['contentSections']);
    expect(populateArg).not.toHaveProperty('metadata');
    expect(populateArg).not.toHaveProperty('highlights');
    expect(populateArg).not.toHaveProperty('parentPage');
    expect(populateArg).not.toHaveProperty('cover');

    // Relation populate inside v4 uses minimal fields WITHOUT documentId
    const dzOn = (populateArg['contentSections'] as { on: Record<string, { populate: Record<string, unknown> }> }).on;
    expect(dzOn['sections.hero']!.populate['featuredBlogs']).toEqual({
      fields: ['id', 'title', 'publishedAt', 'locale'],
    });

    // Response Clipboard Item v1 contract
    const response = ctx.body as { item: ClipboardItemV1; warnings: CopierWarning[] };
    expect(response.item.schemaVersion).toBe(1);
    expect(response.item.strapiMajor).toBe(4);
    expect(response.item.sourceOrigin).toBe('https://cms.parasut.com');
    expect(response.item.sourceModelUid).toBe('api::page.page');
    expect(response.item.sourceSlot).toBe('contentSections');
    expect(response.item.sourceSlotKind).toBe('dynamiczone');
    expect(response.item.sourceLocale).toBe('tr');
    expect(response.item.componentUid).toBe('sections.hero');
    expect(response.item.previewLabel).toBe('Öne Çıkan Hero');
    expect(response.item.counts).toEqual({ nested: 4, media: 2, relations: 1 });

    // Stripped IDs, __temp_key__, password, and private fields across all nesting depths
    expect(response.item.data).toEqual({
      heading: 'Öne Çıkan Hero',
      richContent: '<h2>CKEditor</h2><p>Merhaba Dünya</p>',
      configJson: { layout: 'split', columns: 2 },
      publishTime: '09:30',
      theme: 'dark',
      isFeatured: true,
      primaryCta: {
        label: 'Başla',
        url: '/signup',
        nestedBadge: {
          text: 'Yeni',
          color: 'success',
        },
      },
      cards: [
        {
          title: 'Card A',
          bodyHtml: '<p>HTML A</p>',
          badge: { text: 'Pro', color: 'primary' },
          icon: null,
        },
      ],
      backgroundImage: null,
      featuredBlogs: [],
    });

    // Sensitive fields reported in warnings
    const strippedPaths = response.warnings
      .filter((w) => w.code === 'STRIPPED_SENSITIVE_FIELD')
      .map((w) => w.path);
    expect(strippedPaths).toEqual(
      expect.arrayContaining(['apiSecret', 'internalAdminNote', 'primaryCta.internalToken', 'cards[0].secretNote']),
    );
  });

  it('respects overridden maxDepth from Strapi plugin config', async () => {
    const runtime = createFakeStrapiV4Runtime({
      pluginConfig: { maxDepth: 1 },
      entries: {
        'api::page.page': {
          1: {
            id: 1,
            contentSections: [
              {
                id: 10,
                __component: 'sections.hero',
                heading: 'Depth Test',
                primaryCta: {
                  id: 20,
                  label: 'CTA',
                  nestedBadge: { id: 30, text: 'Too deep', color: 'warning' },
                },
              },
            ],
          },
        },
      },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 1,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });

    await ctrl.copy(ctx as never);
    expect(ctx.status).toBe(200);
    const body = ctx.body as { item: ClipboardItemV1; warnings: CopierWarning[] };
    expect((body.item.data['primaryCta'] as Record<string, unknown>)['nestedBadge']).toBeNull();
    expect(body.warnings).toContainEqual(
      expect.objectContaining({
        code: 'MAX_DEPTH_REACHED',
        path: 'primaryCta.nestedBadge',
      }),
    );
  });

  it('copies a top-level Single Component (metadata) with targeted single-slot populate and returns 404 when empty', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: {
        'api::page.page': {
          21: {
            id: 21,
            locale: 'en',
            shortName: 'Pricing Page',
            metadata: {
              id: 301,
              __temp_key__: 0,
              metaTitle: 'Pricing — Example',
              metaDescription: 'Transparent plans for every team.',
              shareImage: {
                id: 88,
                name: 'og-pricing.png',
                url: '/uploads/og-pricing.png',
                mime: 'image/png',
                width: 1200,
                height: 630,
              },
            },
          },
          22: {
            id: 22,
            locale: 'en',
            shortName: 'Empty Metadata Page',
            metadata: null,
          },
        },
      },
    });
    const ctrl = mountController(runtime);

    const ctx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 21,
      slotName: 'metadata',
      slotKind: 'single',
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(runtime.findOneCalls).toHaveLength(1);
    const populateArg = runtime.findOneCalls[0]!.params['populate'] as Record<string, unknown>;
    expect(Object.keys(populateArg)).toEqual(['metadata']);
    expect(populateArg).not.toHaveProperty('contentSections');
    expect(populateArg).not.toHaveProperty('highlights');

    const response = ctx.body as { item: ClipboardItemV1; warnings: CopierWarning[] };
    expect(response.item.sourceSlot).toBe('metadata');
    expect(response.item.sourceSlotKind).toBe('single');
    expect(response.item.componentUid).toBe('meta.metadata');
    expect(response.item.previewLabel).toBe('Pricing — Example');
    expect(response.item.counts).toEqual({ nested: 0, media: 1, relations: 0 });
    expect(response.item.data).toEqual({
      metaTitle: 'Pricing — Example',
      metaDescription: 'Transparent plans for every team.',
      shareImage: null,
    });
    expect(response.item.externalRefs).toHaveLength(1);
    expect(response.item.externalRefs[0]).toMatchObject({
      kind: 'media',
      path: 'shareImage',
      multiple: false,
      ids: [88],
    });

    // Empty Single Component slot -> 404
    const ctxEmpty = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 22,
      slotName: 'metadata',
      slotKind: 'single',
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctxEmpty as never);
    expect(ctxEmpty.status).toBe(404);

    // Mismatched slotKind ('repeatable' on a single slot) -> 404
    const ctxMismatch = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 21,
      slotName: 'metadata',
      slotKind: 'repeatable',
      index: 0,
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctxMismatch as never);
    expect(ctxMismatch.status).toBe(404);
  });

  it('copies an individual item from a top-level Repeatable Component slot and returns 404 for invalid/out-of-bounds index', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: {
        'api::page.page': {
          31: {
            id: 31,
            locale: 'tr',
            shortName: 'Features Page',
            highlights: [
              { id: 401, __temp_key__: 0, label: 'Uptime', metric: 99 },
              { id: 402, __temp_key__: 1, label: 'Customers', metric: 15000 },
            ],
          },
        },
      },
    });
    const ctrl = mountController(runtime);

    const ctx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 31,
      slotName: 'highlights',
      slotKind: 'repeatable',
      index: 1,
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(runtime.findOneCalls).toHaveLength(1);
    const populateArg = runtime.findOneCalls[0]!.params['populate'] as Record<string, unknown>;
    expect(Object.keys(populateArg)).toEqual(['highlights']);
    expect(populateArg).not.toHaveProperty('contentSections');
    expect(populateArg).not.toHaveProperty('metadata');

    const response = ctx.body as { item: ClipboardItemV1; warnings: CopierWarning[] };
    expect(response.item.sourceSlot).toBe('highlights');
    expect(response.item.sourceSlotKind).toBe('repeatable');
    expect(response.item.componentUid).toBe('elements.highlight');
    expect(response.item.previewLabel).toBe('Customers');
    expect(response.item.sourceLocale).toBe('tr');
    expect(response.item.data).toEqual({
      label: 'Customers',
      metric: 15000,
    });

    // Out-of-bounds repeatable index -> 404
    const ctxOob = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 31,
      slotName: 'highlights',
      slotKind: 'repeatable',
      index: 3,
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctxOob as never);
    expect(ctxOob.status).toBe(404);

    // Missing repeatable index -> 404
    const ctxNoIndex = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 31,
      slotName: 'highlights',
      slotKind: 'repeatable',
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(ctxNoIndex as never);
    expect(ctxNoIndex.status).toBe(404);
  });

  it('merges row-level permission filters from sanitizedQuery.read({}) without passing server-built populate through Strapi v4 query sanitizer', async () => {
    const sanitizedQueryInputs: Record<string, unknown>[] = [];
    const runtime = createFakeStrapiV4Runtime({
      permissions: {
        sanitizedQueryRead: (query) => {
          sanitizedQueryInputs.push(query);
          // Simulate Strapi v4 defaultSanitizePopulate corrupting nested media fields when populate is passed in
          if ('populate' in query) {
            return {
              ...query,
              populate: { metadata: { populate: { shareImage: { fields: ['id', undefined] } } } },
            };
          }
          return {
            ...query,
            filters: { createdBy: { id: 7 } },
          };
        },
      },
      entries: {
        'api::page.page': {
          21: {
            id: 21,
            locale: 'tr',
            metadata: {
              id: 301,
              metaTitle: 'Anasayfa',
              shareImage: { id: 88, name: 'og.png', url: '/uploads/og.png', mime: 'image/png' },
            },
          },
        },
      },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 21,
      slotName: 'metadata',
      slotKind: 'single',
      sourceOrigin: 'https://cms.parasut.com',
    });

    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(sanitizedQueryInputs).toEqual([{}]);
    const findParams = runtime.findOneCalls[0]!.params;
    expect(findParams['filters']).toEqual({ createdBy: { id: 7 } });
    const shareImageFields = (
      (findParams['populate'] as Record<string, { populate: Record<string, { fields: unknown[] }> }>)
        .metadata!.populate.shareImage!.fields
    );
    expect(shareImageFields.every((f) => typeof f === 'string')).toBe(true);
  });

  it('allows copying a Single Component slot when CASL permits leaf paths (e.g. metadata.metaTitle) even if cannot.read(entity, slotName) returns true', async () => {
    const runtime = createFakeStrapiV4Runtime({
      permissions: {
        canReadModel: true,
        // Strapi v4 CASL rules list leaf paths ('metadata.metaTitle'), not bare 'metadata'
        canReadField: (_entity, field) => field !== 'metadata',
        // Strapi v4 sanitizeOutput expands leaf permissions and preserves permitted component fields
        sanitizeOutput: (_filteredEntity) => ({
          id: 21,
          locale: 'tr',
          metadata: {
            id: 301,
            metaTitle: 'Anasayfa',
          },
        }),
      },
      entries: {
        'api::page.page': {
          21: {
            id: 21,
            locale: 'tr',
            metadata: {
              id: 301,
              metaTitle: 'Anasayfa',
            },
          },
        },
      },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 21,
      slotName: 'metadata',
      slotKind: 'single',
      sourceOrigin: 'https://cms.parasut.com',
    });

    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    const body = ctx.body as { item: ClipboardItemV1 };
    expect(body.item.componentUid).toBe('meta.metadata');
    expect(body.item.data['metaTitle']).toBe('Anasayfa');
  });

  it('exposes authenticated GET /config returning maxHistoryItems, includes maxHistoryItems in /copy response, and narrows Dynamic Zone populate when componentUid hint is provided (with fallback on stale hint)', async () => {
    expect(serverPlugin.routes.admin.routes).toContainEqual(
      expect.objectContaining({
        method: 'GET',
        path: '/config',
        handler: 'copier.config',
        config: expect.objectContaining({
          policies: expect.arrayContaining(['admin::isAuthenticatedAdmin']),
        }),
      }),
    );

    const runtime = createFakeStrapiV4Runtime({
      pluginConfig: { maxHistoryItems: 3 },
      entries: {
        'api::page.page': {
          77: {
            id: 77,
            locale: 'en',
            contentSections: [
              { id: 1, __component: 'sections.hero', heading: 'Hinted Hero' },
              { id: 2, __component: 'sections.blog-slider', title: 'Persisted Slider' },
            ],
          },
        },
      },
    });
    const ctrl = mountController(runtime) as unknown as {
      config: (ctx: unknown) => Promise<void>;
      copy: (ctx: unknown) => Promise<void>;
    };

    // Unauthenticated config call -> 403
    const unauthCtx = createFakeKoaContext(undefined, { userAbility: undefined });
    await ctrl.config(unauthCtx);
    expect(unauthCtx.status).toBe(403);

    // Authenticated config call -> returns overridden maxHistoryItems
    const cfgCtx = createFakeKoaContext(undefined);
    await ctrl.config(cfgCtx);
    expect(cfgCtx.status).toBe(200);
    expect(cfgCtx.body).toEqual({ maxHistoryItems: 3 });

    // Matching componentUid hint deeply populates sections.hero while keeping sibling UIDs
    // as lightweight `true` so Strapi preserves Dynamic Zone array indices (1 query)
    const hintedCtx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 77,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
      componentUid: 'sections.hero',
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(hintedCtx);
    expect(hintedCtx.status).toBe(200);
    expect(runtime.findOneCalls).toHaveLength(1);
    const hintedOn = (
      (runtime.findOneCalls[0]!.params['populate'] as Record<string, { on: Record<string, unknown> }>)
        .contentSections!.on
    );
    expect(Object.keys(hintedOn)).toEqual(['sections.hero', 'sections.blog-slider']);
    expect(hintedOn['sections.hero']).toBeTypeOf('object');
    expect(hintedOn['sections.blog-slider']).toBe(true);
    expect((hintedCtx.body as { maxHistoryItems?: number }).maxHistoryItems).toBe(3);

    // Copying index > 0 with matching componentUid hint succeeds without index shift / 404
    const indexOneCtx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 77,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 1,
      componentUid: 'sections.blog-slider',
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(indexOneCtx);
    expect(indexOneCtx.status).toBe(200);
    expect((indexOneCtx.body as { item: ClipboardItemV1 }).item.componentUid).toBe(
      'sections.blog-slider',
    );

    // Stale componentUid hint (e.g. unsaved form reorder) re-fetches using persisted __component
    const staleHintCtx = createFakeKoaContext({
      modelUid: 'api::page.page',
      entryId: 77,
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 1,
      componentUid: 'sections.hero',
      sourceOrigin: 'https://cms.example.com',
    });
    await ctrl.copy(staleHintCtx);
    expect(staleHintCtx.status).toBe(200);
    expect(runtime.findOneCalls).toHaveLength(4);
    const fallbackOn = (
      (runtime.findOneCalls[3]!.params['populate'] as Record<string, { on: Record<string, unknown> }>)
        .contentSections!.on
    );
    expect(Object.keys(fallbackOn)).toEqual(['sections.hero', 'sections.blog-slider']);
    expect(fallbackOn['sections.hero']).toBe(true);
    expect(fallbackOn['sections.blog-slider']).toBeTypeOf('object');
    expect((staleHintCtx.body as { item: ClipboardItemV1 }).item.componentUid).toBe(
      'sections.blog-slider',
    );
  });
});
