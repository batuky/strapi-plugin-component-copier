import { describe, it, expect } from 'vitest';
import type { CopierWarning, ExternalRef } from '@strapi-plugin-component-copier/core';
import serverPlugin from '../../server/src/index';
import { createFakeKoaContext, createFakeStrapiV4Runtime } from '../fixtures/v4-runtime';

function mountController(runtime: ReturnType<typeof createFakeStrapiV4Runtime>) {
  const copierService = serverPlugin.services.copier({ strapi: runtime.strapi as never });
  runtime.strapi.__setPluginServices({ copier: copierService });
  return serverPlugin.controllers.copier({ strapi: runtime.strapi as never });
}

describe('Strapi v4 Server Seam 2 — POST /component-copier/resolve', () => {
  it('registers authenticated admin route POST /resolve and enforces request validation and Content Manager RBAC', async () => {
    expect(serverPlugin.routes.admin.type).toBe('admin');
    expect(serverPlugin.routes.admin.routes).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        path: '/resolve',
        handler: 'copier.resolve',
        config: expect.objectContaining({
          policies: expect.arrayContaining(['admin::isAuthenticatedAdmin']),
        }),
      }),
    );

    const deniedRuntime = createFakeStrapiV4Runtime({
      permissions: { canReadModel: false },
    });
    const deniedCtrl = mountController(deniedRuntime);

    // 1. Missing userAbility -> 403 without DB queries
    const ctxNoAbility = createFakeKoaContext(
      {
        targetModelUid: 'api::page.page',
        sourceLocale: 'en',
        targetLocale: 'en',
        externalRefs: [],
      },
      { userAbility: undefined },
    );
    await deniedCtrl.resolve(ctxNoAbility as never);
    expect(ctxNoAbility.status).toBe(403);
    expect(deniedRuntime.findManyCalls).toHaveLength(0);

    // 2. Denied targetModelUid read permission -> 403 without DB queries
    const ctxDeniedModel = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      externalRefs: [
        {
          kind: 'media',
          path: 'backgroundImage',
          multiple: false,
          ids: [10],
          metadata: [{ id: 10, name: 'bg.png', url: '/bg.png' }],
        },
      ],
    });
    await deniedCtrl.resolve(ctxDeniedModel as never);
    expect(ctxDeniedModel.status).toBe(403);
    expect(deniedRuntime.findManyCalls).toHaveLength(0);

    // 3. Invalid request payload -> 400
    const validRuntime = createFakeStrapiV4Runtime();
    const validCtrl = mountController(validRuntime);

    const ctxBadBody = createFakeKoaContext({
      targetModelUid: '',
      externalRefs: 'not-an-array',
    });
    await validCtrl.resolve(ctxBadBody as never);
    expect(ctxBadBody.status).toBe(400);

    // 4. Unknown targetModelUid -> 404
    const ctxUnknownModel = createFakeKoaContext({
      targetModelUid: 'api::unknown.unknown',
      sourceLocale: null,
      targetLocale: null,
      externalRefs: [],
    });
    await validCtrl.resolve(ctxUnknownModel as never);
    expect(ctxUnknownModel.status).toBe(404);

    // 5. Empty externalRefs succeeds cleanly with 0 DB queries
    const ctxEmpty = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      externalRefs: [],
    });
    await validCtrl.resolve(ctxEmpty as never);
    expect(ctxEmpty.status).toBe(200);
    expect(ctxEmpty.body).toEqual<{ resolvedRefs: ExternalRef[]; warnings: CopierWarning[] }>({
      resolvedRefs: [],
      warnings: [],
    });
    expect(validRuntime.findManyCalls).toHaveLength(0);
  });

  it('verifies single and multiple Media Assets via a single batched minimal-field query, strips deleted assets with warnings, and respects upload read RBAC', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: {
        'plugin::upload.file': {
          10: {
            id: 10,
            name: 'hero.webp',
            alternativeText: 'Hero banner',
            caption: null,
            width: 1920,
            height: 1080,
            formats: { thumbnail: { url: '/uploads/thumb_hero.webp' } },
            hash: 'hero_abc',
            ext: '.webp',
            mime: 'image/webp',
            size: 120.5,
            url: '/uploads/hero.webp',
            previewUrl: null,
            provider: 'aws-s3',
          },
          20: {
            id: 20,
            name: 'card-a.png',
            url: '/uploads/card-a.png',
            mime: 'image/png',
            width: 400,
            height: 300,
          },
          // Media id 99 does NOT exist (deleted from Media Library)
        },
      },
    });
    const ctrl = mountController(runtime);

    const ctx = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      externalRefs: [
        {
          kind: 'media',
          path: 'backgroundImage',
          multiple: false,
          ids: [10],
          metadata: [{ id: 10, name: 'stale-name.webp', url: '/uploads/stale.webp' }],
        },
        {
          kind: 'media',
          path: 'cards[0].gallery',
          multiple: true,
          ids: [20, 99],
          metadata: [
            { id: 20, name: 'card-a.png', url: '/uploads/card-a.png' },
            { id: 99, name: 'deleted.png', url: '/uploads/deleted.png' },
          ],
        },
        {
          kind: 'media',
          path: 'cards[1].icon',
          multiple: false,
          ids: [99],
          metadata: [{ id: 99, name: 'deleted.png', url: '/uploads/deleted.png' }],
        },
      ],
    });

    await ctrl.resolve(ctx as never);

    expect(ctx.status).toBe(200);

    // Exactly ONE batched query against plugin::upload.file with deduplicated IDs (no N+1!)
    expect(runtime.findManyCalls).toHaveLength(1);
    expect(runtime.findManyCalls[0]!.uid).toBe('plugin::upload.file');
    const queryParams = runtime.findManyCalls[0]!.params;
    expect(queryParams['filters']).toEqual({ id: { $in: [10, 20, 99] } });
    expect(queryParams['populate']).toBeUndefined();
    expect(queryParams['fields']).toEqual(
      expect.arrayContaining(['id', 'name', 'url', 'mime', 'width', 'height', 'formats']),
    );

    const body = ctx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
    expect(body.resolvedRefs).toHaveLength(2);
    expect(body.resolvedRefs[0]).toEqual({
      kind: 'media',
      path: 'backgroundImage',
      multiple: false,
      ids: [10],
      metadata: [
        expect.objectContaining({
          id: 10,
          name: 'hero.webp',
          url: '/uploads/hero.webp',
          mime: 'image/webp',
          provider: 'aws-s3',
        }),
      ],
    });
    expect(body.resolvedRefs[1]).toEqual({
      kind: 'media',
      path: 'cards[0].gallery',
      multiple: true,
      ids: [20],
      metadata: [
        expect.objectContaining({
          id: 20,
          name: 'card-a.png',
          url: '/uploads/card-a.png',
        }),
      ],
    });

    // Deleted media asset 99 reported on both affected paths
    const missingMediaWarnings = body.warnings.filter((w) => w.code === 'MISSING_MEDIA_ASSET');
    expect(missingMediaWarnings).toHaveLength(2);
    expect(missingMediaWarnings.map((w) => w.path)).toEqual(['cards[0].gallery', 'cards[1].icon']);

    // Denied Media Library RBAC must NOT query plugin::upload.file or leak file metadata
    const deniedUploadRuntime = createFakeStrapiV4Runtime({
      permissions: {
        canReadModel: (model) => model !== 'plugin::upload.file',
      },
      entries: {
        'plugin::upload.file': {
          10: { id: 10, name: 'secret.pdf', url: '/uploads/secret.pdf', mime: 'application/pdf' },
        },
      },
    });
    const deniedUploadCtrl = mountController(deniedUploadRuntime);
    const ctxNoUploadPerm = createFakeKoaContext(
      {
        targetModelUid: 'api::page.page',
        sourceLocale: 'en',
        targetLocale: 'en',
        externalRefs: [
          {
            kind: 'media',
            path: 'backgroundImage',
            multiple: false,
            ids: [10],
            metadata: [{ id: 10, name: 'secret.pdf', url: '/uploads/secret.pdf' }],
          },
        ],
      },
      {
        userAbility: {
          can: (action: string) => action !== 'plugin::upload.read' && action !== 'plugin::upload.assets.download',
        },
      },
    );

    await deniedUploadCtrl.resolve(ctxNoUploadPerm as never);
    expect(ctxNoUploadPerm.status).toBe(200);
    expect(deniedUploadRuntime.findManyCalls).toHaveLength(0);
    const deniedBody = ctxNoUploadPerm.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
    expect(deniedBody.resolvedRefs).toEqual([]);
    expect(deniedBody.warnings).toContainEqual(
      expect.objectContaining({ code: 'MISSING_MEDIA_ASSET', path: 'backgroundImage' }),
    );
  });

  it('resolves non-localized Relation Targets across all cardinalities in batched minimal-field queries, strips deleted targets, and enforces target RBAC', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: {
        'api::tag.tag': {
          1: { id: 1, name: 'Fintech', code: 'fin', heavyBody: 'should not be projected' },
          2: { id: 2, name: 'SaaS', code: 'saas' },
          // id 3 deleted
        },
        'api::privilege.privilege': {
          50: { id: 50, label: 'Priority Support', publishedAt: '2026-01-10T00:00:00.000Z' },
          51: { id: 51, label: 'Draft Privilege', publishedAt: null },
        },
      },
    });
    const ctrl = mountController(runtime);

    const ctx = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'tr',
      targetLocale: 'en',
      externalRefs: [
        {
          kind: 'relation',
          path: 'primaryPrivilege',
          targetUid: 'api::privilege.privilege',
          relationType: 'oneToOne',
          isLocalizedTarget: false,
          items: [{ id: 50, mainField: 'Old Label' }],
        },
        {
          kind: 'relation',
          path: 'cards[0].privilege',
          targetUid: 'api::privilege.privilege',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          items: [{ id: 51, mainField: 'Old Draft Label' }],
        },
        {
          kind: 'relation',
          path: 'tags',
          targetUid: 'api::tag.tag',
          relationType: 'manyToMany',
          isLocalizedTarget: false,
          items: [
            { id: 1, mainField: 'Fintech' },
            { id: 3, mainField: 'Deleted Tag' },
          ],
        },
        {
          kind: 'relation',
          path: 'cards[0].tags',
          targetUid: 'api::tag.tag',
          relationType: 'oneToMany',
          isLocalizedTarget: false,
          items: [{ id: 2, mainField: 'SaaS' }],
        },
      ],
    });

    await ctrl.resolve(ctx as never);
    expect(ctx.status).toBe(200);

    // Exactly 2 batched queries (1 for api::privilege.privilege, 1 for api::tag.tag) across 4 relation fields!
    expect(runtime.findManyCalls).toHaveLength(2);

    const privCall = runtime.findManyCalls.find((c) => c.uid === 'api::privilege.privilege')!;
    expect(privCall.params['filters']).toEqual({ id: { $in: [50, 51] } });
    expect(privCall.params['fields']).toEqual(['id', 'label', 'publishedAt']);
    expect(privCall.params['populate']).toBeUndefined();

    const tagCall = runtime.findManyCalls.find((c) => c.uid === 'api::tag.tag')!;
    expect(tagCall.params['filters']).toEqual({ id: { $in: [1, 3, 2] } });
    // draftAndPublish: false -> no publishedAt in fields; non-localized -> no locale or localizations populate
    expect(tagCall.params['fields']).toEqual(['id', 'name']);
    expect(tagCall.params['populate']).toBeUndefined();

    const body = ctx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
    expect(body.resolvedRefs).toEqual([
      {
        kind: 'relation',
        path: 'primaryPrivilege',
        targetUid: 'api::privilege.privilege',
        relationType: 'oneToOne',
        isLocalizedTarget: false,
        items: [{ id: 50, mainField: 'Priority Support', publishedAt: '2026-01-10T00:00:00.000Z' }],
      },
      {
        kind: 'relation',
        path: 'cards[0].privilege',
        targetUid: 'api::privilege.privilege',
        relationType: 'manyToOne',
        isLocalizedTarget: false,
        items: [{ id: 51, mainField: 'Draft Privilege', publishedAt: null }],
      },
      {
        kind: 'relation',
        path: 'tags',
        targetUid: 'api::tag.tag',
        relationType: 'manyToMany',
        isLocalizedTarget: false,
        items: [{ id: 1, mainField: 'Fintech' }],
      },
      {
        kind: 'relation',
        path: 'cards[0].tags',
        targetUid: 'api::tag.tag',
        relationType: 'oneToMany',
        isLocalizedTarget: false,
        items: [{ id: 2, mainField: 'SaaS' }],
      },
    ]);

    expect(body.warnings).toContainEqual(
      expect.objectContaining({
        code: 'MISSING_RELATION_TARGET',
        path: 'tags',
        count: 1,
      }),
    );

    // RBAC on relation target model + row-level condition + sanitizeOutput
    const rbacRuntime = createFakeStrapiV4Runtime({
      permissions: {
        canReadModel: (model) => model !== 'api::privilege.privilege',
        canReadEntity: (entity, model) =>
          model !== 'api::tag.tag' || entity['id'] !== 2,
        sanitizeOutput: (entity, model) =>
          model === 'api::tag.tag' ? { id: entity['id'] } : entity,
      },
      entries: {
        'api::privilege.privilege': {
          50: { id: 50, label: 'Secret Privilege', publishedAt: '2026-01-10T00:00:00.000Z' },
        },
        'api::tag.tag': {
          1: { id: 1, name: 'Restricted Title' },
          2: { id: 2, name: 'Forbidden Row' },
        },
      },
    });
    const rbacCtrl = mountController(rbacRuntime);
    const rbacCtx = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'en',
      targetLocale: 'en',
      externalRefs: [
        {
          kind: 'relation',
          path: 'primaryPrivilege',
          targetUid: 'api::privilege.privilege',
          relationType: 'oneToOne',
          isLocalizedTarget: false,
          items: [{ id: 50, mainField: 'Secret Privilege' }],
        },
        {
          kind: 'relation',
          path: 'tags',
          targetUid: 'api::tag.tag',
          relationType: 'manyToMany',
          isLocalizedTarget: false,
          items: [
            { id: 1, mainField: 'Old' },
            { id: 2, mainField: 'Forbidden Row' },
          ],
        },
      ],
    });

    await rbacCtrl.resolve(rbacCtx as never);
    expect(rbacCtx.status).toBe(200);
    // api::privilege.privilege was NEVER queried because model-level RBAC denied it
    expect(rbacRuntime.findManyCalls.map((c) => c.uid)).toEqual(['api::tag.tag']);

    const rbacBody = rbacCtx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
    expect(rbacBody.resolvedRefs).toEqual([
      {
        kind: 'relation',
        path: 'tags',
        targetUid: 'api::tag.tag',
        relationType: 'manyToMany',
        isLocalizedTarget: false,
        // Row 2 omitted by row-level RBAC; Row 1's name stripped by sanitizeOutput -> no leaked label!
        items: [{ id: 1 }],
      },
    ]);
    expect(rbacBody.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'MISSING_RELATION_TARGET', path: 'primaryPrivilege' }),
        expect.objectContaining({ code: 'MISSING_RELATION_TARGET', path: 'tags', count: 1 }),
      ]),
    );
  });

  it('performs Locale Resolution for localized Relation Targets (tr -> en), keeps non-localized targets as-is, and distinguishes missing localizations from deleted targets', async () => {
    const runtime = createFakeStrapiV4Runtime({
      permissions: {
        canReadEntity: (entity, model) =>
          !(model === 'api::blog.blog' && entity['id'] === 205),
      },
      entries: {
        'api::blog.blog': {
          101: {
            id: 101,
            title: 'Türkçe Blog 1',
            locale: 'tr',
            publishedAt: '2026-01-01T00:00:00.000Z',
            localizations: [
              {
                id: 201,
                title: 'English Blog 1',
                locale: 'en',
                publishedAt: '2026-02-01T00:00:00.000Z',
              },
              {
                id: 301,
                title: 'Deutsch Blog 1',
                locale: 'de',
                publishedAt: '2026-02-01T00:00:00.000Z',
              },
            ],
          },
          102: {
            id: 102,
            title: 'Yalnızca Türkçe',
            locale: 'tr',
            publishedAt: '2026-01-02T00:00:00.000Z',
            localizations: [],
          },
          // 103 is deleted from DB
          104: {
            id: 104,
            title: 'Already English Blog',
            locale: 'en',
            publishedAt: null,
            localizations: [],
          },
          105: {
            id: 105,
            title: 'Forbidden EN Localization',
            locale: 'tr',
            publishedAt: '2026-01-05T00:00:00.000Z',
            localizations: [
              {
                id: 205,
                title: 'Secret EN Blog',
                locale: 'en',
                publishedAt: '2026-01-05T00:00:00.000Z',
              },
            ],
          },
        },
        'api::tag.tag': {
          7: { id: 7, name: 'Global Tag' },
        },
      },
    });
    const ctrl = mountController(runtime);

    const ctx = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'tr',
      targetLocale: 'en',
      externalRefs: [
        {
          kind: 'relation',
          path: 'selectedBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [
            { id: 101, mainField: 'Türkçe Blog 1', locale: 'tr' },
            { id: 102, mainField: 'Yalnızca Türkçe', locale: 'tr' },
            { id: 103, mainField: 'Deleted Blog', locale: 'tr' },
            { id: 104, mainField: 'Already English Blog', locale: 'en' },
            { id: 105, mainField: 'Forbidden EN Localization', locale: 'tr' },
          ],
        },
        {
          kind: 'relation',
          path: 'tags',
          targetUid: 'api::tag.tag',
          relationType: 'manyToMany',
          isLocalizedTarget: false,
          items: [{ id: 7, mainField: 'Global Tag' }],
        },
      ],
    });

    await ctrl.resolve(ctx as never);
    expect(ctx.status).toBe(200);

    // One batched query per target UID; blog query passes locale: 'all' and minimal localizations populate
    expect(runtime.findManyCalls).toHaveLength(2);
    const blogCall = runtime.findManyCalls.find((c) => c.uid === 'api::blog.blog')!;
    expect(blogCall.params['locale']).toBe('all');
    expect(blogCall.params['filters']).toEqual({ id: { $in: [101, 102, 103, 104, 105] } });
    expect(blogCall.params['fields']).toEqual(['id', 'title', 'publishedAt', 'locale']);
    expect(blogCall.params['populate']).toEqual({
      localizations: {
        fields: ['id', 'title', 'publishedAt', 'locale'],
      },
    });

    const tagCall = runtime.findManyCalls.find((c) => c.uid === 'api::tag.tag')!;
    expect(tagCall.params['locale']).toBeUndefined();
    expect(tagCall.params['populate']).toBeUndefined();

    const body = ctx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
    expect(body.resolvedRefs).toEqual([
      {
        kind: 'relation',
        path: 'selectedBlogs',
        targetUid: 'api::blog.blog',
        relationType: 'oneToMany',
        isLocalizedTarget: true,
        items: [
          {
            id: 201,
            mainField: 'English Blog 1',
            publishedAt: '2026-02-01T00:00:00.000Z',
            locale: 'en',
          },
          {
            id: 104,
            mainField: 'Already English Blog',
            publishedAt: null,
            locale: 'en',
          },
        ],
      },
      {
        kind: 'relation',
        path: 'tags',
        targetUid: 'api::tag.tag',
        relationType: 'manyToMany',
        isLocalizedTarget: false,
        items: [{ id: 7, mainField: 'Global Tag' }],
      },
    ]);

    // 102 & 105 missing/unavailable in 'en' -> MISSING_LOCALE_TARGET (count 2); 103 deleted -> MISSING_RELATION_TARGET (count 1)
    expect(body.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'MISSING_LOCALE_TARGET',
          path: 'selectedBlogs',
          count: 2,
        }),
        expect.objectContaining({
          code: 'MISSING_RELATION_TARGET',
          path: 'selectedBlogs',
          count: 1,
        }),
      ]),
    );

    // Same-locale (tr -> tr) localized lookup still passes locale: 'all' (non-default locale!) without localizations populate
    const sameLocaleRuntime = createFakeStrapiV4Runtime({
      entries: {
        'api::blog.blog': {
          101: {
            id: 101,
            title: 'Türkçe Blog 1',
            locale: 'tr',
            publishedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      },
    });
    const sameLocaleCtrl = mountController(sameLocaleRuntime);
    const sameLocaleCtx = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'tr',
      targetLocale: 'tr',
      externalRefs: [
        {
          kind: 'relation',
          path: 'selectedBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [{ id: 101, mainField: 'Türkçe Blog 1', locale: 'tr' }],
        },
      ],
    });

    await sameLocaleCtrl.resolve(sameLocaleCtx as never);
    expect(sameLocaleCtx.status).toBe(200);
    expect(sameLocaleRuntime.findManyCalls).toHaveLength(1);
    expect(sameLocaleRuntime.findManyCalls[0]!.params['locale']).toBe('all');
    expect(sameLocaleRuntime.findManyCalls[0]!.params['populate']).toBeUndefined();
    const sameLocaleBody = sameLocaleCtx.body as {
      resolvedRefs: ExternalRef[];
      warnings: CopierWarning[];
    };
    expect(sameLocaleBody.warnings).toEqual([]);
    expect(sameLocaleBody.resolvedRefs).toEqual([
      {
        kind: 'relation',
        path: 'selectedBlogs',
        targetUid: 'api::blog.blog',
        relationType: 'oneToMany',
        isLocalizedTarget: true,
        items: [
          {
            id: 101,
            mainField: 'Türkçe Blog 1',
            publishedAt: '2026-01-01T00:00:00.000Z',
            locale: 'tr',
          },
        ],
      },
    ]);
  });

  it('passes only filters through sanitizedQuery.read so Strapi v4 query sanitizer does not corrupt server-built fields or localizations populate', async () => {
    const sanitizedQueryInputs: Record<string, unknown>[] = [];
    const runtime = createFakeStrapiV4Runtime({
      permissions: {
        sanitizedQueryRead: (query) => {
          sanitizedQueryInputs.push(query);
          if ('fields' in query || 'populate' in query) {
            return { ...query, fields: ['id', undefined] };
          }
          return query;
        },
      },
      entries: {
        'api::blog.blog': {
          101: {
            id: 101,
            title: 'Türkçe Blog 1',
            locale: 'tr',
            publishedAt: '2026-01-01T00:00:00.000Z',
            localizations: [
              { id: 201, title: 'English Blog 1', locale: 'en', publishedAt: '2026-01-01T00:00:00.000Z' },
            ],
          },
        },
      },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'tr',
      targetLocale: 'en',
      externalRefs: [
        {
          kind: 'relation',
          path: 'selectedBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [{ id: 101, mainField: 'Türkçe Blog 1', locale: 'tr' }],
        },
      ],
    });

    await ctrl.resolve(ctx as never);

    expect(ctx.status).toBe(200);
    expect(sanitizedQueryInputs).toEqual([{ filters: { id: { $in: [101] } } }]);
    const callParams = runtime.findManyCalls[0]!.params;
    expect((callParams['fields'] as unknown[]).every((f) => typeof f === 'string')).toBe(true);
    expect(callParams['populate']).toEqual({
      localizations: { fields: ['id', 'title', 'publishedAt', 'locale'] },
    });
  });
});
