import { describe, it, expect } from 'vitest';
import type { ClipboardItemV1, CopierWarning } from '@strapi-plugin-component-copier/core';
import serverPlugin from '../../server/src/index';
import { createFakeKoaContext, createFakeStrapiV4Runtime } from '../fixtures/v4-runtime';

// Copy rules (slot/index validation, stale-hint retry, extraction, failure reasons, source
// locale) belong to core and are tested in packages/core/tests/slot-copy.test.ts against a fake
// copy port. This suite keeps only the v4 copy port's contract and one HTTP smoke test.

function mountController(runtime: ReturnType<typeof createFakeStrapiV4Runtime>) {
  const copierService = serverPlugin.services.copier({ strapi: runtime.strapi as never });
  runtime.strapi.__setPluginServices({ copier: copierService });
  return serverPlugin.controllers.copier({ strapi: runtime.strapi as never });
}

const heroPage = {
  id: 10,
  locale: 'tr',
  contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Hero' }],
};

function dzCopyBody(overrides: Record<string, unknown> = {}) {
  return {
    modelUid: 'api::page.page',
    entryId: 10,
    slotName: 'contentSections',
    slotKind: 'dynamiczone',
    index: 0,
    sourceOrigin: 'https://cms.example.com',
    ...overrides,
  };
}

describe('Strapi v4 copy endpoint (port contract + smoke)', () => {
  it('registers authenticated admin routes and zero-config defaults (maxDepth: 10, maxHistoryItems: 10)', () => {
    expect(serverPlugin.config.default()).toEqual({
      maxDepth: 10,
      maxHistoryItems: 10,
    });
    expect(() => serverPlugin.config.validator({ maxDepth: 0 })).toThrow();
    expect(() => serverPlugin.config.validator({ maxHistoryItems: -1 })).toThrow();
    expect(() => serverPlugin.config.validator({ maxDepth: 12, maxHistoryItems: 20 })).not.toThrow();

    expect(serverPlugin.routes.admin.type).toBe('admin');
    for (const [method, path, handler] of [
      ['POST', '/copy', 'copier.copy'],
      ['GET', '/config', 'copier.config'],
    ] as const) {
      expect(serverPlugin.routes.admin.routes).toContainEqual(
        expect.objectContaining({
          method,
          path,
          handler,
          config: expect.objectContaining({
            policies: expect.arrayContaining(['admin::isAuthenticatedAdmin']),
          }),
        }),
      );
    }
  });

  it('smoke: POST /copy returns a Clipboard Item v1 with warnings and maxHistoryItems', async () => {
    const runtime = createFakeStrapiV4Runtime({
      pluginConfig: { maxHistoryItems: 3 },
      entries: {
        'api::page.page': {
          42: {
            id: 42,
            locale: 'tr',
            contentSections: [
              {
                id: 701,
                __component: 'sections.hero',
                heading: 'Öne Çıkan Hero',
                apiSecret: 'super-secret-password',
              },
            ],
          },
        },
      },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext(
      dzCopyBody({ entryId: 42, componentUid: 'sections.hero', sourceOrigin: 'https://cms.parasut.com' }),
    );

    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    const body = ctx.body as { item: ClipboardItemV1; warnings: CopierWarning[]; maxHistoryItems: number };
    expect(body.maxHistoryItems).toBe(3);
    expect(body.item).toMatchObject({
      schemaVersion: 1,
      strapiMajor: 4,
      sourceOrigin: 'https://cms.parasut.com',
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'tr',
      componentUid: 'sections.hero',
    });
    expect(body.item.data['heading']).toBe('Öne Çıkan Hero');
    expect(body.warnings).toContainEqual(
      expect.objectContaining({ code: 'STRIPPED_SENSITIVE_FIELD', path: 'apiSecret' }),
    );
  });

  it('maps core failure reasons to HTTP statuses (400 for slot-kind mismatch and invalid index, 404 not found, 403 forbidden)', async () => {
    const runtime = createFakeStrapiV4Runtime({
      permissions: { canReadEntity: (entity) => entity['id'] !== 11 },
      entries: { 'api::page.page': { 10: heroPage, 11: { ...heroPage, id: 11 } } },
    });
    const ctrl = mountController(runtime);

    for (const [body, status] of [
      [dzCopyBody({ slotKind: 'repeatable' }), 400],
      [dzCopyBody({ index: -1 }), 400],
      [dzCopyBody({ entryId: 999 }), 404],
      [dzCopyBody({ entryId: 11 }), 403],
    ] as const) {
      const ctx = createFakeKoaContext(body);
      await ctrl.copy(ctx as never);
      expect({ body, status: ctx.status }).toEqual({ body, status });
    }
  });

  it('checks model-level read RBAC in the controller before any query or slot disclosure', async () => {
    const runtime = createFakeStrapiV4Runtime({
      permissions: { canReadModel: false },
      entries: { 'api::page.page': { 10: heroPage } },
    });
    const ctrl = mountController(runtime);

    // A slot that does not exist must not be disclosed as 404 to an editor without read access.
    const ctx = createFakeKoaContext(dzCopyBody({ slotName: 'nonExistentZone' }));
    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(403);
    expect(runtime.findOneCalls).toHaveLength(0);
  });

  it('returns 403 without admin userAbility, and 400 for an invalid body or a collection type without entryId, without querying', async () => {
    const runtime = createFakeStrapiV4Runtime();
    const ctrl = mountController(runtime);

    const ctxNoAbility = createFakeKoaContext(dzCopyBody(), { userAbility: undefined });
    await ctrl.copy(ctxNoAbility as never);
    expect(ctxNoAbility.status).toBe(403);

    const ctxMalformed = createFakeKoaContext({ modelUid: '', slotKind: 'invalid-kind' });
    await ctrl.copy(ctxMalformed as never);
    expect(ctxMalformed.status).toBe(400);

    const ctxNoEntryId = createFakeKoaContext(dzCopyBody({ entryId: undefined }));
    await ctrl.copy(ctxNoEntryId as never);
    expect(ctxNoEntryId.status).toBe(400);

    expect(runtime.findOneCalls).toHaveLength(0);
  });

  it('fetches a collection-type Source Entry with entityService.findOne(uid, entryId, { populate }) for the requested slot only', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: { 'api::page.page': { 10: heroPage } },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext(dzCopyBody({ locale: 'tr' }));

    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(runtime.findOneCalls).toHaveLength(1);
    const call = runtime.findOneCalls[0]!;
    expect(call.uid).toBe('api::page.page');
    expect(call.id).toBe(10);
    expect(Object.keys(call.params['populate'] as Record<string, unknown>)).toEqual(['contentSections']);
    expect(call.params).not.toHaveProperty('locale');
  });

  it('fetches a single-type Source Entry with entityService.findMany(uid, { populate, locale }) and no entryId', async () => {
    const runtime = createFakeStrapiV4Runtime({
      singleTypes: ['api::page.page'],
      entries: { 'api::page.page': { 10: heroPage } },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext(dzCopyBody({ entryId: undefined, locale: 'tr' }));

    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    expect(runtime.findOneCalls).toEqual([
      expect.objectContaining({
        uid: 'api::page.page',
        id: 'single',
        params: expect.objectContaining({ locale: 'tr', populate: expect.any(Object) }),
      }),
    ]);
    expect((ctx.body as { item: ClipboardItemV1 }).item.data['heading']).toBe('Hero');
  });

  it('passes the plugin maxDepth config into core', async () => {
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
                primaryCta: { id: 20, label: 'CTA', nestedBadge: { id: 30, text: 'Too deep' } },
              },
            ],
          },
        },
      },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext(dzCopyBody({ entryId: 1 }));

    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    const body = ctx.body as { item: ClipboardItemV1 };
    expect((body.item.data['primaryCta'] as Record<string, unknown>)['nestedBadge']).toBeNull();
  });

  it('GET /config requires admin auth and returns the configured maxHistoryItems', async () => {
    const runtime = createFakeStrapiV4Runtime({ pluginConfig: { maxHistoryItems: 3 } });
    const ctrl = mountController(runtime) as unknown as { config: (ctx: unknown) => Promise<void> };

    const unauthCtx = createFakeKoaContext(undefined, { userAbility: undefined });
    await ctrl.config(unauthCtx);
    expect(unauthCtx.status).toBe(403);

    const cfgCtx = createFakeKoaContext(undefined);
    await ctrl.config(cfgCtx);
    expect(cfgCtx.status).toBe(200);
    expect(cfgCtx.body).toEqual({ maxHistoryItems: 3 });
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

  it('reads configured Main Field from Content Manager component configuration on Copy', async () => {
    const runtime = createFakeStrapiV4Runtime({
      componentConfigurations: {
        'sections.hero': {
          uid: 'sections.hero',
          metadatas: {
            featuredBlogs: { edit: { mainField: 'slug' } },
          },
        },
      },
      entries: {
        'api::page.page': {
          10: {
            id: 10,
            locale: 'en',
            contentSections: [
              {
                id: 1,
                __component: 'sections.hero',
                heading: 'Hero',
                featuredBlogs: [{ id: 101, title: 'Blog Title', slug: 'blog-slug', locale: 'en' }],
              },
            ],
          },
        },
      },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext(dzCopyBody({ componentUid: 'sections.hero' }));

    await ctrl.copy(ctx as never);

    expect(ctx.status).toBe(200);
    const body = ctx.body as { item: ClipboardItemV1 };
    expect(body.item.externalRefs).toContainEqual(
      expect.objectContaining({
        kind: 'relation',
        path: 'featuredBlogs',
        mainFieldName: 'slug',
        items: [expect.objectContaining({ id: 101, mainField: 'blog-slug' })],
      }),
    );
  });

  describe('row-level read conditions (e.g. Author "Is creator")', () => {
    const authorPermissions = {
      sanitizedQueryRead: (query: Record<string, unknown>) => ({
        ...query,
        filters: { $and: [{ createdBy: { id: { $eq: 7 } } }] },
      }),
      canReadEntity: (entity: Record<string, unknown>) =>
        (entity['createdBy'] as { id?: number } | undefined)?.id === 7,
    };

    it('allows copying from a collection-type entry the Author created, populates only the requested slot + permission relation, and never leaks createdBy', async () => {
      const runtime = createFakeStrapiV4Runtime({
        permissions: authorPermissions,
        entries: {
          'api::page.page': {
            10: {
              ...heroPage,
              createdBy: { id: 7, email: 'author@example.com' },
            },
          },
        },
      });
      const ctrl = mountController(runtime);
      const ctx = createFakeKoaContext(dzCopyBody({ entryId: 10 }));

      await ctrl.copy(ctx as never);

      expect(ctx.status).toBe(200);
      const populateKeys = Object.keys(
        runtime.findOneCalls[0]!.params['populate'] as Record<string, unknown>,
      ).sort();
      expect(populateKeys).toEqual(['contentSections', 'createdBy']);
      expect(JSON.stringify(ctx.body)).not.toContain('createdBy');
      expect(JSON.stringify(ctx.body)).not.toContain('author@example.com');
    });

    it('refuses copying from a collection-type entry created by someone else without disclosing Component Slot content', async () => {
      const runtime = createFakeStrapiV4Runtime({
        permissions: authorPermissions,
        entries: {
          'api::page.page': {
            11: {
              id: 11,
              locale: 'tr',
              createdBy: { id: 99, email: 'other@example.com' },
              contentSections: [
                { id: 1, __component: 'sections.hero', heading: 'Secret Other Heading' },
              ],
            },
          },
        },
      });
      const ctrl = mountController(runtime);
      const ctx = createFakeKoaContext(dzCopyBody({ entryId: 11 }));

      await ctrl.copy(ctx as never);

      expect(ctx.status).toBe(403);
      expect(JSON.stringify(ctx.body)).not.toContain('Secret Other Heading');
    });

    it('applies the same row-level condition handling to single types (own succeeds without leaking createdBy, other refused without disclosure)', async () => {
      const ownRuntime = createFakeStrapiV4Runtime({
        singleTypes: ['api::page.page'],
        permissions: authorPermissions,
        entries: {
          'api::page.page': {
            10: {
              ...heroPage,
              createdBy: { id: 7, email: 'author@example.com' },
            },
          },
        },
      });
      const ownCtx = createFakeKoaContext(dzCopyBody({ entryId: undefined, locale: 'tr' }));
      await mountController(ownRuntime).copy(ownCtx as never);

      expect(ownCtx.status).toBe(200);
      const populateKeys = Object.keys(
        ownRuntime.findOneCalls[0]!.params['populate'] as Record<string, unknown>,
      ).sort();
      expect(populateKeys).toEqual(['contentSections', 'createdBy']);
      expect(JSON.stringify(ownCtx.body)).not.toContain('createdBy');

      const otherRuntime = createFakeStrapiV4Runtime({
        singleTypes: ['api::page.page'],
        permissions: authorPermissions,
        entries: {
          'api::page.page': {
            11: {
              id: 11,
              locale: 'tr',
              createdBy: { id: 99, email: 'other@example.com' },
              contentSections: [
                { id: 1, __component: 'sections.hero', heading: 'Secret Single Type Heading' },
              ],
            },
          },
        },
      });
      const otherCtx = createFakeKoaContext(dzCopyBody({ entryId: undefined, locale: 'tr' }));
      await mountController(otherRuntime).copy(otherCtx as never);

      expect(otherCtx.status).toBe(403);
      expect(JSON.stringify(otherCtx.body)).not.toContain('Secret Single Type Heading');
    });

    it('loads root scalar condition fields naturally during Copy (no root fields restriction) without leaking them', async () => {
      const runtime = createFakeStrapiV4Runtime({
        permissions: {
          sanitizedQueryRead: (query) => ({
            ...query,
            filters: { $and: [{ visibility: { $eq: 'public' } }] },
          }),
          canReadEntity: (entity) => entity['visibility'] === 'public',
        },
        entries: {
          'api::page.page': {
            10: { ...heroPage, visibility: 'public' },
            11: { ...heroPage, id: 11, visibility: 'internal' },
          },
        },
      });
      const ctrl = mountController(runtime);

      const okCtx = createFakeKoaContext(dzCopyBody({ entryId: 10 }));
      await ctrl.copy(okCtx as never);
      expect(okCtx.status).toBe(200);
      expect(runtime.findOneCalls[0]!.params['fields']).toBeUndefined();
      expect(JSON.stringify(okCtx.body)).not.toContain('visibility');

      const deniedCtx = createFakeKoaContext(dzCopyBody({ entryId: 11 }));
      await ctrl.copy(deniedCtx as never);
      expect(deniedCtx.status).toBe(403);
    });
  });
});
