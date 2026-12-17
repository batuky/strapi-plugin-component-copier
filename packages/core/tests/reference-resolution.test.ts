import { describe, it, expect } from 'vitest';
import {
  resolveReferences,
  type ExternalRef,
  type ReferenceResolutionRequest,
} from '../src/index';
import { createFakeResolvePort } from './fixtures/fake-resolve-port';
import { createPageSchemaRegistry } from './fixtures/page-schema';

function request(overrides: Partial<ReferenceResolutionRequest> = {}): ReferenceResolutionRequest {
  return {
    targetModelUid: 'api::page.page',
    sourceLocale: 'tr',
    targetLocale: 'en',
    externalRefs: [],
    ...overrides,
  };
}

describe('Reference Resolution', () => {
  it('returns no references and no warnings for empty input without touching the port', async () => {
    const port = createFakeResolvePort();

    const result = await resolveReferences(request(), port);

    expect(result).toEqual({ ok: true, resolvedRefs: [], warnings: [] });
    expect(port.mediaCalls).toEqual([]);
    expect(port.relationCalls).toEqual([]);
  });

  it('fails with MODEL_NOT_FOUND when the target content type is not in the current schema', async () => {
    const port = createFakeResolvePort();

    const result = await resolveReferences(request({ targetModelUid: 'api::gone.gone' }), port);

    expect(result).toEqual({
      ok: false,
      reason: 'MODEL_NOT_FOUND',
      message: 'Content type "api::gone.gone" was not found.',
    });
  });

  it('refreshes Media Asset metadata and drops deleted or unreadable Media Assets with a warning per path', async () => {
    const port = createFakeResolvePort({
      media: [
        { id: 10, name: 'hero.webp', url: '/uploads/hero.webp', mime: 'image/webp' },
        { id: 20, name: 'card.png', url: '/uploads/card.png' },
        { id: 30, name: 'secret.pdf', url: '/uploads/secret.pdf', readable: false },
        // 99 deleted
      ],
    });

    const result = await resolveReferences(
      request({
        externalRefs: [
          media('cover', [10], false, 'stale.webp'),
          media('gallery', [20, 99, 30], true),
          media('cards[1].icon', [99], false),
        ],
      }),
      port,
    );

    expect(result).toEqual({
      ok: true,
      resolvedRefs: [
        {
          kind: 'media',
          path: 'cover',
          multiple: false,
          ids: [10],
          metadata: [{ id: 10, name: 'hero.webp', url: '/uploads/hero.webp', mime: 'image/webp' }],
        },
        {
          kind: 'media',
          path: 'gallery',
          multiple: true,
          ids: [20],
          metadata: [{ id: 20, name: 'card.png', url: '/uploads/card.png' }],
        },
      ],
      warnings: [
        expect.objectContaining({ code: 'MISSING_MEDIA_ASSET', path: 'gallery', count: 2 }),
        expect.objectContaining({ code: 'MISSING_MEDIA_ASSET', path: 'cards[1].icon', count: 1 }),
      ],
    });
    // One batched lookup with de-duplicated ids.
    expect(port.mediaCalls).toEqual([[10, 20, 99, 30]]);
  });

  describe('cross-locale rule: Locale Resolution only for a localized target with both locales present and different', () => {
    const blogs = {
      'api::blog.blog': [
        {
          id: 101,
          mainField: 'Blog TR',
          locale: 'tr',
          localizations: [{ id: 201, mainField: 'Blog EN', locale: 'en' }],
        },
        { id: 102, mainField: 'Only TR', locale: 'tr', localizations: [] },
      ],
      'api::category.category': [{ id: 7, mainField: 'Engineering', locale: 'tr' }],
    };

    it.each([
      // [sourceLocale, targetLocale, resolved blog items]
      ['tr', 'en', [{ id: 201, mainField: 'Blog EN', locale: 'en' }]],
      ['tr', 'tr', [{ id: 101, mainField: 'Blog TR', locale: 'tr' }, { id: 102, mainField: 'Only TR', locale: 'tr' }]],
      [null, 'en', [{ id: 101, mainField: 'Blog TR', locale: 'tr' }, { id: 102, mainField: 'Only TR', locale: 'tr' }]],
      ['tr', null, [{ id: 101, mainField: 'Blog TR', locale: 'tr' }, { id: 102, mainField: 'Only TR', locale: 'tr' }]],
      [null, null, [{ id: 101, mainField: 'Blog TR', locale: 'tr' }, { id: 102, mainField: 'Only TR', locale: 'tr' }]],
    ] as const)('localized target, %s -> %s', async (sourceLocale, targetLocale, items) => {
      const port = createFakeResolvePort({ targets: blogs });

      const result = await resolveReferences(
        request({
          sourceLocale,
          targetLocale,
          externalRefs: [relation('featuredBlogs', 'api::blog.blog', true, [101, 102])],
        }),
        port,
      );

      const localeResolution = sourceLocale === 'tr' && targetLocale === 'en';
      expect(result).toEqual({
        ok: true,
        resolvedRefs: [{ ...relation('featuredBlogs', 'api::blog.blog', true, [], 'title'), items }],
        warnings: localeResolution
          ? [expect.objectContaining({ code: 'MISSING_LOCALE_TARGET', path: 'featuredBlogs', count: 1 })]
          : [],
      });
    });

    it('never applies Locale Resolution to a non-localized target, even across locales', async () => {
      const port = createFakeResolvePort({ targets: blogs });

      const result = await resolveReferences(
        request({ externalRefs: [relation('category', 'api::category.category', false, [7])] }),
        port,
      );

      expect(result).toEqual({
        ok: true,
        resolvedRefs: [
          {
            ...relation('category', 'api::category.category', false, [], 'name'),
            items: [{ id: 7, mainField: 'Engineering', locale: 'tr' }],
          },
        ],
        warnings: [],
      });
    });
  });

  describe('localization from the current schema, not the Clipboard Item hint', () => {
    it('applies Locale Resolution when the Clipboard Item says not localized but the schema now is', async () => {
      const port = createFakeResolvePort({
        targets: {
          'api::blog.blog': [
            { id: 101, locale: 'tr', localizations: [{ id: 201, mainField: 'Blog EN', locale: 'en' }] },
          ],
        },
      });

      const result = await resolveReferences(
        request({ externalRefs: [relation('featuredBlogs', 'api::blog.blog', false, [101])] }),
        port,
      );

      expect(result).toEqual({
        ok: true,
        resolvedRefs: [
          {
            ...relation('featuredBlogs', 'api::blog.blog', true, [], 'title'),
            items: [{ id: 201, mainField: 'Blog EN', locale: 'en' }],
          },
        ],
        warnings: [],
      });
    });

    it('looks targets up as-is when the Clipboard Item says localized but the schema no longer is', async () => {
      const port = createFakeResolvePort({
        targets: { 'api::category.category': [{ id: 7, mainField: 'Engineering' }] },
      });

      const result = await resolveReferences(
        request({ externalRefs: [relation('category', 'api::category.category', true, [7])] }),
        port,
      );

      expect(result).toEqual({
        ok: true,
        resolvedRefs: [
          {
            ...relation('category', 'api::category.category', false, [], 'name'),
            items: [{ id: 7, mainField: 'Engineering' }],
          },
        ],
        warnings: [],
      });
    });

    it('drops references to a Relation Target type that no longer exists in the schema', async () => {
      const port = createFakeResolvePort();

      const result = await resolveReferences(
        request({ externalRefs: [relation('legacy', 'api::removed.removed', true, [1, 2])] }),
        port,
      );

      expect(result).toEqual({
        ok: true,
        resolvedRefs: [],
        warnings: [expect.objectContaining({ code: 'MISSING_RELATION_TARGET', path: 'legacy', count: 2 })],
      });
      expect(port.relationCalls).toEqual([]);
    });
  });

  it('reports a missing localization only for a target readable in the source locale; deleted or unreadable targets are dropped', async () => {
    const port = createFakeResolvePort({
      targets: {
        'api::blog.blog': [
          { id: 101, locale: 'tr', localizations: [{ id: 201, mainField: 'Blog EN', locale: 'en' }] },
          { id: 102, locale: 'tr', localizations: [] },
          // 103 deleted
          { id: 104, locale: 'tr', readable: false, localizations: [{ id: 204, locale: 'en' }] },
          // The en localization exists but the editor cannot read it.
          { id: 105, locale: 'tr', localizations: [{ id: 205, locale: 'en', readable: false }] },
          { id: 106, mainField: 'Already EN', locale: 'en' },
        ],
      },
    });

    const result = await resolveReferences(
      request({
        externalRefs: [relation('featuredBlogs', 'api::blog.blog', true, [101, 102, 103, 104, 105, 106])],
      }),
      port,
    );

    expect(result).toEqual({
      ok: true,
      resolvedRefs: [
        {
          ...relation('featuredBlogs', 'api::blog.blog', true, [], 'title'),
          items: [
            { id: 201, mainField: 'Blog EN', locale: 'en' },
            { id: 106, mainField: 'Already EN', locale: 'en' },
          ],
        },
      ],
      warnings: [
        expect.objectContaining({
          code: 'MISSING_LOCALE_TARGET',
          path: 'featuredBlogs',
          count: 2,
          details: { targetUid: 'api::blog.blog', sourceLocale: 'tr', targetLocale: 'en' },
        }),
        expect.objectContaining({ code: 'MISSING_RELATION_TARGET', path: 'featuredBlogs', count: 2 }),
      ],
    });
  });

  it('batches one Relation Target lookup per content type and passes the source locale and requested status through', async () => {
    const port = createFakeResolvePort({
      targets: { 'api::tag.tag': [{ id: 1 }, { id: 2 }], 'api::blog.blog': [{ id: 101, locale: 'tr' }] },
    });

    await resolveReferences(
      request({
        sourceLocale: 'tr',
        targetLocale: 'tr',
        status: 'draft',
        externalRefs: [
          relation('tags', 'api::tag.tag', false, [1]),
          relation('cards[0].tags', 'api::tag.tag', false, [2, 1]),
          relation('featuredBlogs', 'api::blog.blog', true, [101]),
        ],
      }),
      port,
    );

    expect(port.relationCalls).toEqual([
      { targetUid: 'api::tag.tag', mainFieldName: 'slug', ids: [1, 2], documentIds: [], localized: false, sourceLocale: 'tr', targetLocale: null, status: 'draft' },
      { targetUid: 'api::blog.blog', mainFieldName: 'title', ids: [101], documentIds: [], localized: true, sourceLocale: 'tr', targetLocale: null, status: 'draft' },
    ]);
  });

  describe('Main Field from Content Manager configuration', () => {
    it('uses the Main Field configured for the owning component attribute and emits mainFieldName', async () => {
      const port = createFakeResolvePort({
        targets: {
          'api::blog.blog': [
            { id: 101, locale: 'en', fields: { title: 'Release Notes', slug: 'release-notes' } },
          ],
        },
        mainFieldFor: (componentUid, attribute) =>
          componentUid === 'sections.hero' && attribute === 'featuredBlogs' ? 'slug' : undefined,
      });

      const result = await resolveReferences(
        request({
          componentUid: 'sections.hero',
          sourceLocale: 'en',
          targetLocale: 'en',
          externalRefs: [relation('featuredBlogs', 'api::blog.blog', true, [101])],
        }),
        port,
      );

      expect(result).toEqual({
        ok: true,
        resolvedRefs: [
          {
            ...relation('featuredBlogs', 'api::blog.blog', true, [], 'slug'),
            items: [{ id: 101, mainField: 'release-notes', locale: 'en' }],
          },
        ],
        warnings: [],
      });
      expect(port.relationCalls).toEqual([
        expect.objectContaining({ targetUid: 'api::blog.blog', mainFieldName: 'slug' }),
      ]);
    });

    it('falls back to the target schema default when mainFieldFor returns undefined', async () => {
      const port = createFakeResolvePort({
        targets: {
          'api::blog.blog': [
            { id: 101, locale: 'en', fields: { title: 'Release Notes', slug: 'release-notes' } },
          ],
        },
        mainFieldFor: () => undefined,
      });

      const result = await resolveReferences(
        request({
          componentUid: 'sections.hero',
          sourceLocale: 'en',
          targetLocale: 'en',
          externalRefs: [relation('featuredBlogs', 'api::blog.blog', true, [101])],
        }),
        port,
      );

      expect(result).toEqual({
        ok: true,
        resolvedRefs: [
          {
            ...relation('featuredBlogs', 'api::blog.blog', true, [], 'title'),
            items: [{ id: 101, mainField: 'Release Notes', locale: 'en' }],
          },
        ],
        warnings: [],
      });
    });

    it('resolves the same Relation Target with different Main Fields in two components', async () => {
      const port = createFakeResolvePort({
        targets: {
          'api::blog.blog': [
            { id: 101, locale: 'en', fields: { title: 'Release Notes', slug: 'release-notes' } },
          ],
        },
        mainFieldFor: (componentUid, attribute) => {
          if (componentUid === 'sections.hero' && attribute === 'featuredBlogs') return 'slug';
          if (componentUid === 'elements.tag' && attribute === 'linkedBlog') return 'title';
          return undefined;
        },
      });

      const result = await resolveReferences(
        request({
          componentUid: 'sections.hero',
          sourceLocale: 'en',
          targetLocale: 'en',
          externalRefs: [
            relation('featuredBlogs', 'api::blog.blog', true, [101]),
            relation('cards[0].badge.tags[0].linkedBlog', 'api::blog.blog', true, [101]),
          ],
        }),
        port,
      );

      expect(result).toEqual({
        ok: true,
        resolvedRefs: [
          {
            ...relation('featuredBlogs', 'api::blog.blog', true, [], 'slug'),
            items: [{ id: 101, mainField: 'release-notes', locale: 'en' }],
          },
          {
            ...relation('cards[0].badge.tags[0].linkedBlog', 'api::blog.blog', true, [], 'title'),
            items: [{ id: 101, mainField: 'Release Notes', locale: 'en' }],
          },
        ],
        warnings: [],
      });
      expect(port.relationCalls).toHaveLength(2);
    });

    it('drops a client-supplied mainFieldName when the server resolves no Main Field', async () => {
      const baseRegistry = createPageSchemaRegistry();
      const registry = {
        ...baseRegistry,
        contentTypes: {
          ...baseRegistry.contentTypes,
          'api::counter.counter': {
            uid: 'api::counter.counter',
            options: { draftAndPublish: false },
            pluginOptions: { i18n: { localized: false } },
            attributes: {
              value: { type: 'integer' as const },
            },
          },
        },
      };
      const port = createFakeResolvePort({
        registry,
        targets: {
          'api::counter.counter': [{ id: 42 }],
        },
        mainFieldFor: () => undefined,
      });

      const withoutComponentUid = await resolveReferences(
        request({
          sourceLocale: 'en',
          targetLocale: 'en',
          externalRefs: [relation('counter', 'api::counter.counter', false, [42], 'removedField')],
        }),
        port,
      );

      const withComponentUid = await resolveReferences(
        request({
          componentUid: 'sections.hero',
          sourceLocale: 'en',
          targetLocale: 'en',
          externalRefs: [relation('counter', 'api::counter.counter', false, [42], 'removedField')],
        }),
        port,
      );

      const expectedResult = {
        ok: true,
        resolvedRefs: [
          {
            ...relation('counter', 'api::counter.counter', false, []),
            items: [{ id: 42 }],
          },
        ],
        warnings: [],
      };
      expect(withoutComponentUid).toEqual(expectedResult);
      expect(withComponentUid).toEqual(expectedResult);
      expect(port.relationCalls).toEqual([
        {
          targetUid: 'api::counter.counter',
          ids: [42],
          documentIds: [],
          localized: false,
          sourceLocale: 'en',
          targetLocale: null,
        },
        {
          targetUid: 'api::counter.counter',
          ids: [42],
          documentIds: [],
          localized: false,
          sourceLocale: 'en',
          targetLocale: null,
        },
      ]);
      for (const call of port.relationCalls) {
        expect(call).not.toHaveProperty('mainFieldName');
      }
    });

    it('uses the configured Main Field and ignores a client-supplied mainFieldName', async () => {
      const port = createFakeResolvePort({
        targets: {
          'api::blog.blog': [
            { id: 101, locale: 'en', fields: { title: 'Release Notes', slug: 'release-notes' } },
          ],
        },
        mainFieldFor: (componentUid, attribute) =>
          componentUid === 'sections.hero' && attribute === 'featuredBlogs' ? 'slug' : undefined,
      });

      const result = await resolveReferences(
        request({
          componentUid: 'sections.hero',
          sourceLocale: 'en',
          targetLocale: 'en',
          externalRefs: [
            relation('featuredBlogs', 'api::blog.blog', true, [101], 'removedField'),
          ],
        }),
        port,
      );

      expect(result).toEqual({
        ok: true,
        resolvedRefs: [
          {
            ...relation('featuredBlogs', 'api::blog.blog', true, [], 'slug'),
            items: [{ id: 101, mainField: 'release-notes', locale: 'en' }],
          },
        ],
        warnings: [],
      });
      expect(port.relationCalls).toEqual([
        expect.objectContaining({ targetUid: 'api::blog.blog', mainFieldName: 'slug' }),
      ]);
    });
  });
});

function relation(
  path: string,
  targetUid: string,
  isLocalizedTarget: boolean,
  ids: number[],
  mainFieldName?: string,
): ExternalRef {
  return {
    kind: 'relation',
    path,
    targetUid,
    relationType: 'manyToMany',
    isLocalizedTarget,
    ...(mainFieldName ? { mainFieldName } : {}),
    items: ids.map((id) => ({ id, mainField: `stale ${id}` })),
  };
}

function media(path: string, ids: number[], multiple: boolean, staleName = 'stale'): ExternalRef {
  return {
    kind: 'media',
    path,
    multiple,
    ids,
    metadata: ids.map((id) => ({ id, name: staleName, url: `/stale/${id}` })),
  };
}
