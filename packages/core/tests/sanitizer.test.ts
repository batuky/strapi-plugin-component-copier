import { describe, it, expect } from 'vitest';
import { sanitizeComponentSnapshot, summarizeComponentForPicker } from '../src/index';
import { createPageSchemaRegistry } from './fixtures/page-schema';

function createRichHeroRawSnapshot(): Record<string, unknown> {
  return {
    id: 901,
    __component: 'sections.hero',
    __temp_key__: 4,
    heading: 'Launch Faster with Strapi',
    bodyHtml: '<p>Rich <strong>CKEditor</strong> HTML with <a href="/docs">links</a></p>',
    richBlocks: [
      {
        type: 'paragraph',
        children: [{ type: 'text', text: 'Strapi v5 blocks payload', bold: true }],
      },
    ],
    theme: 'brand',
    publishDate: '2026-06-15',
    publishTime: '09:30:00',
    scheduledAt: '2026-06-15T09:30:00.000Z',
    extraConfig: { layout: 'split', columns: 2, flags: ['a', 'b'] },
    accentColor: '#4945FF',
    isFeatured: true,
    priority: 10,
    apiSecret: 'super-secret-password-value',
    internalAuditToken: 'private-audit-token-xyz',
    backgroundImage: {
      id: 42,
      name: 'hero-bg.webp',
      url: 'https://cdn.example.com/hero-bg.webp',
      mime: 'image/webp',
      width: 1920,
      height: 1080,
      formats: { thumbnail: { url: 'https://cdn.example.com/thumb.webp' } },
      alternativeText: 'Hero background',
      caption: 'Main banner',
      extraUnusedBlob: 'ignored',
    },
    gallery: [
      {
        id: 43,
        name: 'slide-1.png',
        url: 'https://cdn.example.com/slide-1.png',
        mime: 'image/png',
        width: 800,
        height: 600,
      },
      {
        id: 44,
        name: 'slide-2.png',
        url: 'https://cdn.example.com/slide-2.png',
        mime: 'image/png',
        width: 800,
        height: 600,
      },
    ],
    featuredBlogs: [
      {
        id: 101,
        documentId: 'blog-doc-101',
        title: 'Release Notes v5',
        publishedAt: '2026-05-01T10:00:00.000Z',
        locale: 'en',
      },
      {
        id: 102,
        documentId: 'blog-doc-102',
        title: 'Migration Guide',
        publishedAt: null,
        locale: 'en',
      },
    ],
    category: {
      id: 7,
      documentId: 'cat-doc-7',
      name: 'Product',
      publishedAt: '2026-01-01T00:00:00.000Z',
    },
    leadAuthor: {
      id: 3,
      documentId: 'author-doc-3',
      fullName: 'Ada Lovelace',
    },
    relatedTags: [
      { id: 11, documentId: 'tag-doc-11', slug: 'cms' },
      { id: 12, documentId: 'tag-doc-12', slug: 'headless' },
    ],
    primaryCta: {
      id: 501,
      __temp_key__: 0,
      text: 'Get Started',
      url: '/signup',
      secretKey: 'cta-secret',
      icon: {
        id: 55,
        name: 'arrow.svg',
        url: 'https://cdn.example.com/arrow.svg',
        mime: 'image/svg+xml',
      },
    },
    secondaryCta: null,
    cards: [
      {
        id: 601,
        __temp_key__: 1,
        title: 'Card One',
        summary: '<p>Card <em>summary</em></p>',
        privateTrackingId: 'track-001',
        thumbnail: {
          id: 66,
          name: 'card-1.jpg',
          url: 'https://cdn.example.com/card-1.jpg',
          mime: 'image/jpeg',
        },
        badge: {
          id: 701,
          __temp_key__: 2,
          caption: 'New Feature',
          badgeImage: null,
          tags: [
            {
              id: 801,
              __temp_key__: 3,
              name: 'Deep Tag A',
              hiddenFlag: true,
              linkedBlog: {
                id: 109,
                documentId: 'blog-doc-109',
                title: 'Deeply Linked Blog',
                publishedAt: '2026-04-10T08:00:00.000Z',
                locale: 'en',
              },
            },
          ],
        },
      },
    ],
  };
}

describe('sanitizeComponentSnapshot (recursive sanitizer & ClipboardItemV1 builder)', () => {
  it('strips DB ids, __temp_key__, password, and private fields across 4 nesting levels while preserving all non-reference values verbatim', () => {
    const registry = createPageSchemaRegistry();
    const raw = createRichHeroRawSnapshot();

    const { item, warnings } = sanitizeComponentSnapshot({
      registry,
      componentUid: 'sections.hero',
      rawComponent: raw,
      strapiMajor: 5,
      sourceOrigin: 'https://cms.example.com',
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      sourceStatus: 'draft',
      clipId: 'clip-hero-1',
      copiedAt: '2026-12-03T10:00:00.000Z',
    });

    // Envelope metadata
    expect(item.schemaVersion).toBe(1);
    expect(item.clipId).toBe('clip-hero-1');
    expect(item.copiedAt).toBe('2026-12-03T10:00:00.000Z');
    expect(item.strapiMajor).toBe(5);
    expect(item.sourceOrigin).toBe('https://cms.example.com');
    expect(item.sourceModelUid).toBe('api::page.page');
    expect(item.sourceSlot).toBe('contentSections');
    expect(item.sourceSlotKind).toBe('dynamiczone');
    expect(item.sourceLocale).toBe('en');
    expect(item.sourceStatus).toBe('draft');
    expect(item.componentUid).toBe('sections.hero');
    expect(item.previewLabel).toBe('Launch Faster with Strapi');

    // Root DB id, __component, __temp_key__, password, and private fields stripped
    expect(item.data).not.toHaveProperty('id');
    expect(item.data).not.toHaveProperty('__component');
    expect(item.data).not.toHaveProperty('__temp_key__');
    expect(item.data).not.toHaveProperty('apiSecret');
    expect(item.data).not.toHaveProperty('internalAuditToken');

    // Scalars, CKEditor HTML, Strapi v5 Blocks, JSON, date/time/datetime, enum, customField preserved verbatim
    expect(item.data['heading']).toBe('Launch Faster with Strapi');
    expect(item.data['bodyHtml']).toBe(
      '<p>Rich <strong>CKEditor</strong> HTML with <a href="/docs">links</a></p>',
    );
    expect(item.data['richBlocks']).toEqual([
      {
        type: 'paragraph',
        children: [{ type: 'text', text: 'Strapi v5 blocks payload', bold: true }],
      },
    ]);
    expect(item.data['theme']).toBe('brand');
    expect(item.data['publishDate']).toBe('2026-06-15');
    expect(item.data['publishTime']).toBe('09:30:00');
    expect(item.data['scheduledAt']).toBe('2026-06-15T09:30:00.000Z');
    expect(item.data['extraConfig']).toEqual({ layout: 'split', columns: 2, flags: ['a', 'b'] });
    expect(item.data['accentColor']).toBe('#4945FF');
    expect(item.data['isFeatured']).toBe(true);
    expect(item.data['priority']).toBe(10);

    // Nested level 1 (primaryCta): id, __temp_key__, password stripped
    const primaryCta = item.data['primaryCta'] as Record<string, unknown>;
    expect(primaryCta).toEqual({
      text: 'Get Started',
      url: '/signup',
      icon: null,
    });
    expect(item.data['secondaryCta']).toBeNull();

    // Nested levels 1 -> 2 -> 3 -> 4 (cards[0] -> badge -> tags[0]): all ids, __temp_key__, private fields stripped
    const cards = item.data['cards'] as Array<Record<string, unknown>>;
    expect(cards).toHaveLength(1);
    expect(cards[0]).toEqual({
      title: 'Card One',
      summary: '<p>Card <em>summary</em></p>',
      thumbnail: null,
      badge: {
        caption: 'New Feature',
        badgeImage: null,
        tags: [
          {
            name: 'Deep Tag A',
            linkedBlog: null,
          },
        ],
      },
    });

    // External Reference slots initialized cleanly in data (single=null, multiple/toMany=[])
    expect(item.data['backgroundImage']).toBeNull();
    expect(item.data['gallery']).toEqual([]);
    expect(item.data['featuredBlogs']).toEqual([]);
    expect(item.data['category']).toBeNull();
    expect(item.data['leadAuthor']).toBeNull();
    expect(item.data['relatedTags']).toEqual([]);

    // Counts: nested = primaryCta(1) + cards[0](1) + badge(1) + tags[0](1) = 4
    // media = backgroundImage(1) + gallery(2) + primaryCta.icon(1) + cards[0].thumbnail(1) = 5
    // relations = featuredBlogs(2) + category(1) + leadAuthor(1) + relatedTags(2) + deep linkedBlog(1) = 7
    expect(item.counts).toEqual({
      nested: 4,
      media: 5,
      relations: 7,
    });

    // External references accurately captured with paths and metadata
    expect(item.externalRefs).toEqual(
      expect.arrayContaining([
        {
          kind: 'media',
          path: 'backgroundImage',
          multiple: false,
          ids: [42],
          metadata: [
            {
              id: 42,
              name: 'hero-bg.webp',
              url: 'https://cdn.example.com/hero-bg.webp',
              mime: 'image/webp',
              width: 1920,
              height: 1080,
              formats: { thumbnail: { url: 'https://cdn.example.com/thumb.webp' } },
              alternativeText: 'Hero background',
              caption: 'Main banner',
            },
          ],
        },
        {
          kind: 'media',
          path: 'gallery',
          multiple: true,
          ids: [43, 44],
          metadata: [
            {
              id: 43,
              name: 'slide-1.png',
              url: 'https://cdn.example.com/slide-1.png',
              mime: 'image/png',
              width: 800,
              height: 600,
            },
            {
              id: 44,
              name: 'slide-2.png',
              url: 'https://cdn.example.com/slide-2.png',
              mime: 'image/png',
              width: 800,
              height: 600,
            },
          ],
        },
        {
          kind: 'media',
          path: 'primaryCta.icon',
          multiple: false,
          ids: [55],
          metadata: [
            {
              id: 55,
              name: 'arrow.svg',
              url: 'https://cdn.example.com/arrow.svg',
              mime: 'image/svg+xml',
            },
          ],
        },
        {
          kind: 'media',
          path: 'cards[0].thumbnail',
          multiple: false,
          ids: [66],
          metadata: [
            {
              id: 66,
              name: 'card-1.jpg',
              url: 'https://cdn.example.com/card-1.jpg',
              mime: 'image/jpeg',
            },
          ],
        },
        {
          kind: 'relation',
          path: 'featuredBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          mainFieldName: 'title',
          items: [
            {
              id: 101,
              documentId: 'blog-doc-101',
              mainField: 'Release Notes v5',
              publishedAt: '2026-05-01T10:00:00.000Z',
              locale: 'en',
            },
            {
              id: 102,
              documentId: 'blog-doc-102',
              mainField: 'Migration Guide',
              publishedAt: null,
              locale: 'en',
            },
          ],
        },
        {
          kind: 'relation',
          path: 'category',
          targetUid: 'api::category.category',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          mainFieldName: 'name',
          items: [
            {
              id: 7,
              documentId: 'cat-doc-7',
              mainField: 'Product',
              publishedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        },
        {
          kind: 'relation',
          path: 'leadAuthor',
          targetUid: 'api::author.author',
          relationType: 'oneToOne',
          isLocalizedTarget: false,
          mainFieldName: 'fullName',
          items: [
            {
              id: 3,
              documentId: 'author-doc-3',
              mainField: 'Ada Lovelace',
            },
          ],
        },
        {
          kind: 'relation',
          path: 'relatedTags',
          targetUid: 'api::tag.tag',
          relationType: 'manyToMany',
          isLocalizedTarget: false,
          mainFieldName: 'slug',
          items: [
            { id: 11, documentId: 'tag-doc-11', mainField: 'cms' },
            { id: 12, documentId: 'tag-doc-12', mainField: 'headless' },
          ],
        },
        {
          kind: 'relation',
          path: 'cards[0].badge.tags[0].linkedBlog',
          targetUid: 'api::blog.blog',
          relationType: 'oneToOne',
          isLocalizedTarget: true,
          mainFieldName: 'title',
          items: [
            {
              id: 109,
              documentId: 'blog-doc-109',
              mainField: 'Deeply Linked Blog',
              publishedAt: '2026-04-10T08:00:00.000Z',
              locale: 'en',
            },
          ],
        },
      ]),
    );

    // Stripped sensitive fields produce explicit warnings
    const strippedPaths = warnings
      .filter((w) => w.code === 'STRIPPED_SENSITIVE_FIELD')
      .map((w) => w.path);
    expect(strippedPaths).toEqual([
      'apiSecret',
      'internalAuditToken',
      'primaryCta.secretKey',
      'cards[0].privateTrackingId',
      'cards[0].badge.tags[0].hiddenFlag',
    ]);
  });

  it('deep-clones JSON and blocks so mutating source input after sanitization does not affect Clipboard Item', () => {
    const registry = createPageSchemaRegistry();
    const raw = createRichHeroRawSnapshot();

    const { item } = sanitizeComponentSnapshot({
      registry,
      componentUid: 'sections.hero',
      rawComponent: raw,
      strapiMajor: 5,
      sourceOrigin: 'https://cms.example.com',
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
    });

    (raw['extraConfig'] as Record<string, unknown>)['layout'] = 'mutated';
    expect((item.data['extraConfig'] as Record<string, unknown>)['layout']).toBe('split');
  });

  it('derives a readable previewLabel from stripped HTML or falls back to component display name', () => {
    const registry = createPageSchemaRegistry();

    const fromHtml = summarizeComponentForPicker(registry, 'sections.hero', {
      heading: '',
      bodyHtml: '<h2><strong>Hello</strong> <em>World</em></h2>',
    });
    expect(fromHtml.previewLabel).toBe('Hello World');
    expect(fromHtml.displayName).toBe('Hero Section');

    const fallback = summarizeComponentForPicker(registry, 'meta.metadata', {
      metaTitle: '   ',
      metaDescription: null,
    });
    expect(fallback.previewLabel).toBe('Metadata');
  });
});
