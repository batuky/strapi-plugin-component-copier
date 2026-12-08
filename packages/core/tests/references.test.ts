import { describe, it, expect } from 'vitest';
import {
  applyExternalRefsToData,
  applyOriginGuard,
  isSameOrigin,
  type ExternalRef,
} from '../src/index';

const sampleRefs: ExternalRef[] = [
  {
    kind: 'media',
    path: 'backgroundImage',
    multiple: false,
    ids: [42],
    metadata: [{ id: 42, name: 'hero.webp', url: 'https://cdn.example.com/hero.webp' }],
  },
  {
    kind: 'media',
    path: 'gallery',
    multiple: true,
    ids: [43, 44],
    metadata: [
      { id: 43, name: 'g1.png', url: 'https://cdn.example.com/g1.png' },
      { id: 44, name: 'g2.png', url: 'https://cdn.example.com/g2.png' },
    ],
  },
  {
    kind: 'relation',
    path: 'featuredBlogs',
    targetUid: 'api::blog.blog',
    relationType: 'oneToMany',
    isLocalizedTarget: true,
    items: [
      { id: 101, documentId: 'blog-101', mainField: 'Yazı 1', locale: 'tr' },
      { id: 102, documentId: 'blog-102', mainField: 'Yazı 2 (no en)', locale: 'tr' },
      { id: 103, documentId: 'blog-103', mainField: 'Deleted Blog', locale: 'tr' },
    ],
  },
  {
    kind: 'relation',
    path: 'category',
    targetUid: 'api::category.category',
    relationType: 'manyToOne',
    isLocalizedTarget: false,
    items: [{ id: 7, documentId: 'cat-7', mainField: 'Engineering' }],
  },
];

// Locale Resolution and reconcile rules are tested through the Reference Resolution module in
// reference-resolution.test.ts.
describe('Origin Guard and applying External References', () => {
  it('strictly compares origins including subdomains, ports, and protocols', () => {
    expect(isSameOrigin('https://cms.example.com', 'https://cms.example.com')).toBe(true);
    expect(isSameOrigin('https://CMS.EXAMPLE.COM:443/', 'https://cms.example.com')).toBe(true);
    // Subdomain difference MUST be treated as cross-origin
    expect(isSameOrigin('https://staging.cms.example.com', 'https://cms.example.com')).toBe(false);
    // Port difference MUST be treated as cross-origin
    expect(isSameOrigin('http://localhost:1337', 'http://localhost:1338')).toBe(false);
    // Protocol difference MUST be treated as cross-origin
    expect(isSameOrigin('http://cms.example.com', 'https://cms.example.com')).toBe(false);
  });

  it('strips all External References on cross-origin paste with a clear warning while preserving same-origin refs', () => {
    const crossOrigin = applyOriginGuard({
      item: {
        sourceOrigin: 'https://staging.cms.example.com',
        externalRefs: sampleRefs,
      },
      currentOrigin: 'https://cms.example.com',
    });

    expect(crossOrigin.isCrossOrigin).toBe(true);
    expect(crossOrigin.externalRefs).toEqual([]);
    expect(crossOrigin.strippedMediaCount).toBe(3);
    expect(crossOrigin.strippedRelationCount).toBe(4);
    expect(crossOrigin.warnings).toEqual([
      expect.objectContaining({
        code: 'CROSS_ORIGIN_REFS_STRIPPED',
      }),
    ]);

    const sameOrigin = applyOriginGuard({
      item: {
        sourceOrigin: 'https://cms.example.com',
        externalRefs: sampleRefs,
      },
      currentOrigin: 'https://cms.example.com',
    });

    expect(sameOrigin.isCrossOrigin).toBe(false);
    expect(sameOrigin.externalRefs).toEqual(sampleRefs);
    expect(sameOrigin.strippedMediaCount).toBe(0);
    expect(sameOrigin.strippedRelationCount).toBe(0);
    expect(sameOrigin.warnings).toEqual([]);
  });

  it('applies formatted resolved External References into nested component data paths immutably', () => {
    const baseData: Record<string, unknown> = {
      heading: 'Hello',
      backgroundImage: null,
      cards: [
        {
          title: 'Card 1',
          badge: {
            tags: [{ name: 'Deep', linkedBlog: null }],
          },
        },
      ],
    };

    const resolvedRefs: ExternalRef[] = [
      {
        kind: 'media',
        path: 'backgroundImage',
        multiple: false,
        ids: [42],
        metadata: [{ id: 42, name: 'hero.webp', url: '/hero.webp' }],
      },
      {
        kind: 'relation',
        path: 'cards[0].badge.tags[0].linkedBlog',
        targetUid: 'api::blog.blog',
        relationType: 'oneToOne',
        isLocalizedTarget: true,
        items: [{ id: 201, documentId: 'blog-101', mainField: 'Post 1 (EN)', locale: 'en' }],
      },
    ];

    const injected = applyExternalRefsToData(baseData, resolvedRefs, {
      formatMedia: (ref) => (ref.multiple ? ref.metadata : ref.metadata[0] ?? null),
      formatRelation: (ref) => ({ connect: ref.items.map((i) => ({ documentId: i.documentId })), disconnect: [] }),
    });

    expect(injected['backgroundImage']).toEqual({ id: 42, name: 'hero.webp', url: '/hero.webp' });
    const cards = injected['cards'] as Array<{ badge: { tags: Array<{ linkedBlog: unknown }> } }>;
    expect(cards[0]?.badge.tags[0]?.linkedBlog).toEqual({
      connect: [{ documentId: 'blog-101' }],
      disconnect: [],
    });

    // Original input data is never mutated
    expect(baseData['backgroundImage']).toBeNull();
  });
});
