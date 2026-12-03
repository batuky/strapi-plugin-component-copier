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
});
