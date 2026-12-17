import { describe, it, expect } from 'vitest';
import type { CopierWarning, ExternalRef } from '@strapi-plugin-component-copier/core';
import serverPlugin from '../../server/src/index';
import { createV4ResolvePort } from '../../server/src/services/resolve';
import {
  createFakeKoaContext,
  createFakeStrapiV4Runtime,
  type FakeStrapiV4RuntimeOptions,
} from '../fixtures/v4-runtime';

// Reference Resolution rules (cross-locale rule, schema-derived localization, missing
// localization vs dropped, reconcile and warnings) belong to core and are tested in
// packages/core/tests/reference-resolution.test.ts against a fake resolve port. This suite keeps
// only the v4 resolve port's contract and one HTTP smoke test.

function mountController(runtime: ReturnType<typeof createFakeStrapiV4Runtime>) {
  const copierService = serverPlugin.services.copier({ strapi: runtime.strapi as never });
  runtime.strapi.__setPluginServices({ copier: copierService });
  return serverPlugin.controllers.copier({ strapi: runtime.strapi as never });
}

function portFor(options: FakeStrapiV4RuntimeOptions = {}, userAbility: unknown = { rules: [] }) {
  const runtime = createFakeStrapiV4Runtime(options);
  return { runtime, port: createV4ResolvePort(runtime.strapi as never, { userAbility }) };
}

const blogEntries = {
  'api::blog.blog': {
    101: {
      id: 101,
      title: 'Türkçe Blog 1',
      locale: 'tr',
      publishedAt: '2026-01-01T00:00:00.000Z',
      localizations: [
        { id: 201, title: 'English Blog 1', locale: 'en', publishedAt: '2026-02-01T00:00:00.000Z' },
        { id: 301, title: 'Deutsch Blog 1', locale: 'de', publishedAt: '2026-02-01T00:00:00.000Z' },
      ],
    },
    102: { id: 102, title: 'Yalnızca Türkçe', locale: 'tr', publishedAt: null, localizations: [] },
    104: { id: 104, title: 'Already English', locale: 'en', publishedAt: null, localizations: [] },
    105: {
      id: 105,
      title: 'Forbidden EN Localization',
      locale: 'tr',
      publishedAt: null,
      localizations: [{ id: 205, title: 'Secret EN', locale: 'en', publishedAt: null }],
    },
  },
};

describe('Strapi v4 resolve endpoint (port contract + smoke)', () => {
  it('registers the authenticated admin route POST /resolve', () => {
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
  });

  it('smoke: POST /resolve returns resolved references and warnings from core', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: {
        ...blogEntries,
        'plugin::upload.file': { 10: { id: 10, name: 'hero.webp', url: '/uploads/hero.webp' } },
      },
    });
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext({
      targetModelUid: 'api::page.page',
      sourceLocale: 'tr',
      targetLocale: 'en',
      externalRefs: [
        { kind: 'media', path: 'cover', multiple: false, ids: [10, 99], metadata: [] },
        {
          kind: 'relation',
          path: 'selectedBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [{ id: 101 }, { id: 102 }],
        },
      ],
    });

    await ctrl.resolve(ctx as never);

    expect(ctx.status).toBe(200);
    const body = ctx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
    expect(body.resolvedRefs).toEqual([
      expect.objectContaining({ kind: 'media', path: 'cover', ids: [10] }),
      expect.objectContaining({
        kind: 'relation',
        path: 'selectedBlogs',
        items: [
          { id: 201, mainField: 'English Blog 1', publishedAt: '2026-02-01T00:00:00.000Z', locale: 'en' },
        ],
      }),
    ]);
    expect(body.warnings.map((w) => w.code)).toEqual(['MISSING_MEDIA_ASSET', 'MISSING_LOCALE_TARGET']);
  });

  it('ignores an unknown client-supplied mainFieldName when componentUid is omitted and the target has no string fields', async () => {
    const runtime = createFakeStrapiV4Runtime({
      entries: {
        'api::counter.counter': { 7: { id: 7, value: 99 } },
      },
    });
    runtime.strapi.contentTypes['api::counter.counter'] = {
      uid: 'api::counter.counter',
      kind: 'collectionType',
      options: { draftAndPublish: false },
      pluginOptions: { i18n: { localized: false } },
      attributes: { value: { type: 'integer' } },
      info: { displayName: 'Counter' },
    };
    const ctrl = mountController(runtime);
    const ctx = createFakeKoaContext({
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
          items: [{ id: 7 }],
        },
      ],
    });

    await ctrl.resolve(ctx as never);

    expect(ctx.status).toBe(200);
    expect(runtime.findManyCalls).toHaveLength(1);
    expect(runtime.findManyCalls[0]!.params['fields']).toEqual(['id']);
    expect(ctx.body).toEqual({
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'counter',
          targetUid: 'api::counter.counter',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          items: [{ id: 7 }],
        },
      ],
      warnings: [],
    });
  });

  it('answers 403 without admin userAbility or target-model read permission, 400 for an invalid body and 404 for an unknown target model, without querying', async () => {
    const denied = createFakeStrapiV4Runtime({ permissions: { canReadModel: false } });
    const deniedCtrl = mountController(denied);
    const body = { targetModelUid: 'api::page.page', externalRefs: [] };

    const ctxNoAbility = createFakeKoaContext(body, { userAbility: undefined });
    await deniedCtrl.resolve(ctxNoAbility as never);
    const ctxDenied = createFakeKoaContext(body);
    await deniedCtrl.resolve(ctxDenied as never);

    const runtime = createFakeStrapiV4Runtime();
    const ctrl = mountController(runtime);
    const ctxBadBody = createFakeKoaContext({ targetModelUid: '', externalRefs: 'nope' });
    await ctrl.resolve(ctxBadBody as never);
    const ctxUnknown = createFakeKoaContext({ ...body, targetModelUid: 'api::unknown.unknown' });
    await ctrl.resolve(ctxUnknown as never);

    expect([ctxNoAbility.status, ctxDenied.status, ctxBadBody.status, ctxUnknown.status]).toEqual([
      403, 403, 400, 404,
    ]);
    expect(denied.findManyCalls).toHaveLength(0);
    expect(runtime.findManyCalls).toHaveLength(0);
  });

  describe('findMediaAssets', () => {
    it('reads Media Assets in one minimal-field query and maps v4 metadata', async () => {
      const { runtime, port } = portFor({
        entries: {
          'plugin::upload.file': {
            10: {
              id: 10,
              name: 'hero.webp',
              url: '/uploads/hero.webp',
              mime: 'image/webp',
              hash: 'hero_abc',
              ext: '.webp',
              size: 120.5,
              previewUrl: null,
              provider: 'aws-s3',
              related: 'not projected',
            },
          },
        },
      });

      const assets = await port.findMediaAssets([10, 99]);

      expect(runtime.findManyCalls).toHaveLength(1);
      const { uid, params } = runtime.findManyCalls[0]!;
      expect(uid).toBe('plugin::upload.file');
      expect(params['filters']).toEqual({ id: { $in: [10, 99] } });
      expect(params['populate']).toBeUndefined();
      expect(params['fields']).toEqual(
        expect.arrayContaining(['id', 'name', 'url', 'mime', 'width', 'height', 'formats']),
      );
      expect(assets).toEqual([
        expect.objectContaining({
          id: 10,
          name: 'hero.webp',
          hash: 'hero_abc',
          ext: '.webp',
          size: 120.5,
          previewUrl: null,
          provider: 'aws-s3',
        }),
      ]);
    });

    it('returns nothing without querying when the editor cannot read the Media Library', async () => {
      const { runtime, port } = portFor(
        {
          permissions: { canReadModel: (model) => model !== 'plugin::upload.file' },
          entries: { 'plugin::upload.file': { 10: { id: 10, name: 'secret.pdf', url: '/s.pdf' } } },
        },
        { can: (action: string) => action !== 'plugin::upload.read' && action !== 'plugin::upload.assets.download' },
      );

      expect(await port.findMediaAssets([10])).toEqual([]);
      expect(runtime.findManyCalls).toHaveLength(0);
    });
  });

  describe('findRelationTargets', () => {
    it('queries non-localized targets by id with minimal fields (publishedAt only with draft and publish)', async () => {
      const { runtime, port } = portFor({
        entries: {
          'api::tag.tag': { 1: { id: 1, name: 'Fintech', code: 'fin' } },
          'api::privilege.privilege': {
            50: { id: 50, label: 'Priority', publishedAt: '2026-01-10T00:00:00.000Z' },
          },
        },
      });

      const tags = await port.findRelationTargets({
        targetUid: 'api::tag.tag',
        ids: [1, 3],
        documentIds: [],
        localized: false,
        sourceLocale: null,
        targetLocale: null,
      });
      const privileges = await port.findRelationTargets({
        targetUid: 'api::privilege.privilege',
        ids: [50],
        documentIds: [],
        localized: false,
        sourceLocale: null,
        targetLocale: null,
      });

      const [tagCall, privCall] = runtime.findManyCalls;
      expect(tagCall!.params).toEqual({ filters: { id: { $in: [1, 3] } }, fields: ['id', 'name'] });
      expect(privCall!.params).toEqual({
        filters: { id: { $in: [50] } },
        fields: ['id', 'label', 'publishedAt'],
      });
      expect(tags).toEqual({ found: { '1': { id: 1, mainField: 'Fintech' } }, missingLocalization: [] });
      expect(privileges.found).toEqual({
        '50': { id: 50, mainField: 'Priority', publishedAt: '2026-01-10T00:00:00.000Z' },
      });
    });

    it('enforces model RBAC (no query), row RBAC (row omitted) and output sanitization', async () => {
      const { runtime, port } = portFor({
        permissions: {
          canReadModel: (model) => model !== 'api::privilege.privilege',
          canReadEntity: (entity, model) => model !== 'api::tag.tag' || entity['id'] !== 2,
          sanitizeOutput: (entity, model) => (model === 'api::tag.tag' ? { id: entity['id'] } : entity),
        },
        entries: {
          'api::privilege.privilege': { 50: { id: 50, label: 'Secret' } },
          'api::tag.tag': { 1: { id: 1, name: 'Restricted Title' }, 2: { id: 2, name: 'Forbidden Row' } },
        },
      });
      const query = { documentIds: [], localized: false, sourceLocale: null, targetLocale: null };

      const privileges = await port.findRelationTargets({ ...query, targetUid: 'api::privilege.privilege', ids: [50] });
      const tags = await port.findRelationTargets({ ...query, targetUid: 'api::tag.tag', ids: [1, 2] });

      expect(runtime.findManyCalls.map((c) => c.uid)).toEqual(['api::tag.tag']);
      expect(privileges).toEqual({ found: {}, missingLocalization: [] });
      expect(tags).toEqual({ found: { '1': { id: 1 } }, missingLocalization: [] });
    });

    it('looks up localized targets across all locales as-is when no target locale is requested', async () => {
      const { runtime, port } = portFor({ entries: blogEntries });

      const lookup = await port.findRelationTargets({
        targetUid: 'api::blog.blog',
        ids: [101],
        documentIds: [],
        localized: true,
        sourceLocale: 'tr',
        targetLocale: null,
      });

      expect(runtime.findManyCalls[0]!.params).toEqual({
        filters: { id: { $in: [101] } },
        fields: ['id', 'title', 'publishedAt', 'locale'],
        locale: 'all',
      });
      expect(lookup).toEqual({
        found: { '101': { id: 101, mainField: 'Türkçe Blog 1', publishedAt: '2026-01-01T00:00:00.000Z', locale: 'tr' } },
        missingLocalization: [],
      });
    });

    it('resolves the target-locale counterpart through localizations, reporting rows without a readable one as missing', async () => {
      const { runtime, port } = portFor({
        permissions: { canReadEntity: (entity, model) => !(model === 'api::blog.blog' && entity['id'] === 205) },
        entries: blogEntries,
      });

      const lookup = await port.findRelationTargets({
        targetUid: 'api::blog.blog',
        ids: [101, 102, 103, 104, 105],
        documentIds: [],
        localized: true,
        sourceLocale: 'tr',
        targetLocale: 'en',
      });

      expect(runtime.findManyCalls[0]!.params).toEqual({
        filters: { id: { $in: [101, 102, 103, 104, 105] } },
        fields: ['id', 'title', 'publishedAt', 'locale'],
        locale: 'all',
        populate: { localizations: { fields: ['id', 'title', 'publishedAt', 'locale'] } },
      });
      expect(lookup).toEqual({
        found: {
          '101': { id: 201, mainField: 'English Blog 1', publishedAt: '2026-02-01T00:00:00.000Z', locale: 'en' },
          '104': { id: 104, mainField: 'Already English', publishedAt: null, locale: 'en' },
        },
        missingLocalization: ['102', '105'],
      });
    });

    it('passes only filters through sanitizedQuery.read so the v4 query sanitizer cannot corrupt server-built fields or populate', async () => {
      const sanitizedQueryInputs: Record<string, unknown>[] = [];
      const { runtime, port } = portFor({
        permissions: {
          sanitizedQueryRead: (query) => {
            sanitizedQueryInputs.push(query);
            return 'fields' in query || 'populate' in query ? { ...query, fields: ['id', undefined] } : query;
          },
        },
        entries: blogEntries,
      });

      await port.findRelationTargets({
        targetUid: 'api::blog.blog',
        ids: [101],
        documentIds: [],
        localized: true,
        sourceLocale: 'tr',
        targetLocale: 'en',
      });

      expect(sanitizedQueryInputs).toEqual([{ filters: { id: { $in: [101] } } }]);
      const params = runtime.findManyCalls[0]!.params;
      expect(params['fields']).toEqual(['id', 'title', 'publishedAt', 'locale']);
      expect(params['populate']).toEqual({ localizations: { fields: ['id', 'title', 'publishedAt', 'locale'] } });
    });

    it('reads configured Main Field from Content Manager component configuration and selects that field in findRelationTargets', async () => {
      const { runtime, port } = portFor({
        componentConfigurations: {
          'sections.hero': {
            uid: 'sections.hero',
            metadatas: {
              featuredBlogs: { edit: { mainField: 'slug' } },
            },
          },
        },
        entries: {
          'api::blog.blog': {
            101: { id: 101, title: 'Blog Title', slug: 'blog-slug', locale: 'en', publishedAt: null },
          },
        },
      });

      expect(await port.mainFieldFor?.('sections.hero', 'featuredBlogs')).toBe('slug');
      expect(await port.mainFieldFor?.('sections.hero', 'unknownField')).toBeUndefined();

      const lookup = await port.findRelationTargets({
        targetUid: 'api::blog.blog',
        mainFieldName: 'slug',
        ids: [101],
        documentIds: [],
        localized: true,
        sourceLocale: 'en',
        targetLocale: null,
      });

      expect(runtime.findManyCalls[0]!.params['fields']).toEqual(['id', 'slug', 'publishedAt', 'locale']);
      expect(lookup.found['101']).toEqual({
        id: 101,
        mainField: 'blog-slug',
        publishedAt: null,
        locale: 'en',
      });
    });

    describe('row-level read conditions (Author "Is creator")', () => {
      const authorPermissions = {
        sanitizedQueryRead: (query: Record<string, unknown>) => ({
          ...query,
          filters: query['filters']
            ? { $and: [query['filters'], { createdBy: { id: { $eq: 7 } } }] }
            : { $and: [{ createdBy: { id: { $eq: 7 } } }] },
        }),
        canReadEntity: (entity: Record<string, unknown>) =>
          (entity['createdBy'] as { id?: number } | undefined)?.id === 7,
      };

      it('keeps Relation Targets created by the Author, drops unreadable ones with a warning, and never leaks createdBy', async () => {
        const runtime = createFakeStrapiV4Runtime({
          permissions: authorPermissions,
          entries: {
            'api::tag.tag': {
              1: { id: 1, name: 'Own Tag A', createdBy: { id: 7, email: 'author@example.com' } },
              2: { id: 2, name: 'Own Tag B', createdBy: { id: 7, email: 'author@example.com' } },
              3: { id: 3, name: 'Other Tag', createdBy: { id: 99, email: 'other@example.com' } },
            },
          },
        });
        const ctrl = mountController(runtime);
        const ctx = createFakeKoaContext({
          targetModelUid: 'api::page.page',
          sourceLocale: null,
          targetLocale: null,
          externalRefs: [
            {
              kind: 'relation',
              path: 'tags',
              targetUid: 'api::tag.tag',
              relationType: 'oneToMany',
              isLocalizedTarget: false,
              items: [{ id: 1 }, { id: 2 }, { id: 3 }],
            },
          ],
        });

        await ctrl.resolve(ctx as never);

        expect(ctx.status).toBe(200);
        const body = ctx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
        expect(body.resolvedRefs).toEqual([
          expect.objectContaining({
            kind: 'relation',
            path: 'tags',
            items: [
              { id: 1, mainField: 'Own Tag A' },
              { id: 2, mainField: 'Own Tag B' },
            ],
          }),
        ]);
        expect(body.warnings.map((w) => w.code)).toEqual(['MISSING_RELATION_TARGET']);
        expect(JSON.stringify(ctx.body)).not.toContain('createdBy');
        expect(JSON.stringify(ctx.body)).not.toContain('author@example.com');
      });

      it('applies row-level read conditions to target-locale counterparts through localizations without leaking createdBy', async () => {
        const runtime = createFakeStrapiV4Runtime({
          permissions: authorPermissions,
          entries: {
            'api::blog.blog': {
              101: {
                id: 101,
                title: 'Own TR',
                locale: 'tr',
                publishedAt: null,
                createdBy: { id: 7, email: 'author@example.com' },
                localizations: [
                  {
                    id: 201,
                    title: 'Own EN',
                    locale: 'en',
                    publishedAt: '2026-02-01T00:00:00.000Z',
                    createdBy: { id: 7, email: 'author@example.com' },
                  },
                ],
              },
              102: {
                id: 102,
                title: 'Own TR, Other EN',
                locale: 'tr',
                publishedAt: null,
                createdBy: { id: 7, email: 'author@example.com' },
                localizations: [
                  {
                    id: 202,
                    title: 'Other EN',
                    locale: 'en',
                    publishedAt: null,
                    createdBy: { id: 99, email: 'other@example.com' },
                  },
                ],
              },
              103: {
                id: 103,
                title: 'Other TR',
                locale: 'tr',
                publishedAt: null,
                createdBy: { id: 99, email: 'other@example.com' },
                localizations: [
                  {
                    id: 203,
                    title: 'Own EN on unreadable TR',
                    locale: 'en',
                    publishedAt: null,
                    createdBy: { id: 7, email: 'author@example.com' },
                  },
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
              items: [{ id: 101 }, { id: 102 }, { id: 103 }],
            },
          ],
        });

        await ctrl.resolve(ctx as never);

        expect(ctx.status).toBe(200);
        const body = ctx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
        expect(body.resolvedRefs).toEqual([
          expect.objectContaining({
            kind: 'relation',
            path: 'selectedBlogs',
            items: [
              { id: 201, mainField: 'Own EN', publishedAt: '2026-02-01T00:00:00.000Z', locale: 'en' },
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

      it('loads root scalar condition fields for main lookup and localizations counterparts, and strips them before the response', async () => {
        const scalarPermissions = {
          sanitizedQueryRead: (query: Record<string, unknown>) => ({
            ...query,
            filters: query['filters']
              ? { $and: [query['filters'], { visibility: { $eq: 'public' } }] }
              : { $and: [{ visibility: { $eq: 'public' } }] },
          }),
          canReadEntity: (entity: Record<string, unknown>) => entity['visibility'] === 'public',
        };

        // Main lookup (non-localized)
        const mainRuntime = createFakeStrapiV4Runtime({
          permissions: scalarPermissions,
          entries: {
            'api::tag.tag': {
              1: { id: 1, name: 'Public Tag', visibility: 'public' },
              2: { id: 2, name: 'Internal Tag', visibility: 'internal' },
            },
          },
        });
        const mainCtrl = mountController(mainRuntime);
        const mainCtx = createFakeKoaContext({
          targetModelUid: 'api::page.page',
          sourceLocale: null,
          targetLocale: null,
          externalRefs: [
            {
              kind: 'relation',
              path: 'tags',
              targetUid: 'api::tag.tag',
              relationType: 'oneToMany',
              isLocalizedTarget: false,
              items: [{ id: 1 }, { id: 2 }],
            },
          ],
        });

        await mainCtrl.resolve(mainCtx as never);

        expect(mainCtx.status).toBe(200);
        const mainBody = mainCtx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
        expect(mainBody.resolvedRefs).toEqual([
          expect.objectContaining({
            kind: 'relation',
            path: 'tags',
            items: [{ id: 1, mainField: 'Public Tag' }],
          }),
        ]);
        expect(mainBody.warnings.map((w) => w.code)).toEqual(['MISSING_RELATION_TARGET']);
        expect(JSON.stringify(mainCtx.body)).not.toContain('visibility');

        // Target-locale counterparts via localizations
        const locRuntime = createFakeStrapiV4Runtime({
          permissions: scalarPermissions,
          entries: {
            'api::blog.blog': {
              101: {
                id: 101,
                title: 'Public TR',
                locale: 'tr',
                publishedAt: null,
                visibility: 'public',
                localizations: [
                  {
                    id: 201,
                    title: 'Public EN',
                    locale: 'en',
                    publishedAt: null,
                    visibility: 'public',
                  },
                ],
              },
              102: {
                id: 102,
                title: 'Public TR, Internal EN',
                locale: 'tr',
                publishedAt: null,
                visibility: 'public',
                localizations: [
                  {
                    id: 202,
                    title: 'Internal EN',
                    locale: 'en',
                    publishedAt: null,
                    visibility: 'internal',
                  },
                ],
              },
            },
          },
        });
        const locCtrl = mountController(locRuntime);
        const locCtx = createFakeKoaContext({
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
              items: [{ id: 101 }, { id: 102 }],
            },
          ],
        });

        await locCtrl.resolve(locCtx as never);

        expect(locCtx.status).toBe(200);
        const locBody = locCtx.body as { resolvedRefs: ExternalRef[]; warnings: CopierWarning[] };
        expect(locBody.resolvedRefs).toEqual([
          expect.objectContaining({
            kind: 'relation',
            path: 'selectedBlogs',
            items: [{ id: 201, mainField: 'Public EN', publishedAt: null, locale: 'en' }],
          }),
        ]);
        expect(locBody.warnings.map((w) => w.code)).toEqual(['MISSING_LOCALE_TARGET']);
        expect(JSON.stringify(locCtx.body)).not.toContain('visibility');
      });
    });
  });
});
