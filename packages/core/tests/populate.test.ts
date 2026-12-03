import { describe, it, expect } from 'vitest';
import { buildSlotPopulate, MEDIA_POPULATE_FIELDS } from '../src/index';
import { createPageSchemaRegistry } from './fixtures/page-schema';

describe('buildSlotPopulate (targeted single-slot populate builder)', () => {
  it('populates only the requested Dynamic Zone slot with 4-level nesting, minimal relation projections, and sibling component reuse', () => {
    const registry = createPageSchemaRegistry();

    const result = buildSlotPopulate({
      registry,
      modelUid: 'api::page.page',
      slotName: 'contentSections',
      targetComponentUids: ['sections.hero'],
    });

    // Only the requested Component Slot is populated — sibling slots and top-level relations are excluded
    expect(Object.keys(result.populate)).toEqual(['contentSections']);

    const slotPopulate = result.populate['contentSections'] as {
      on: Record<string, true | { populate: Record<string, unknown> }>;
    };
    // All allowed DZ UIDs remain in `on` so Strapi's morphToMany query preserves item indices,
    // while non-target siblings stay lightweight `true` (no nested joins or sibling warnings).
    expect(Object.keys(slotPopulate.on)).toEqual([
      'sections.hero',
      'sections.blog-slider',
      'sections.recursive-tree',
      'sections.cycle-root',
    ]);
    expect(slotPopulate.on['sections.blog-slider']).toBe(true);
    expect(slotPopulate.on['sections.recursive-tree']).toBe(true);
    expect(slotPopulate.on['sections.cycle-root']).toBe(true);

    const heroPopulate = (slotPopulate.on['sections.hero'] as { populate: Record<string, unknown> })
      .populate;

    // Media uses lightweight metadata projection
    expect(heroPopulate['backgroundImage']).toEqual({ fields: [...MEDIA_POPULATE_FIELDS] });
    expect(heroPopulate['gallery']).toEqual({ fields: [...MEDIA_POPULATE_FIELDS] });

    // Relations project only minimal link/display fields (never deep populating target entities)
    expect(heroPopulate['featuredBlogs']).toEqual({
      fields: ['id', 'documentId', 'title', 'publishedAt', 'locale'],
    });
    expect(heroPopulate['category']).toEqual({
      fields: ['id', 'documentId', 'name', 'publishedAt'],
    });
    expect(heroPopulate['leadAuthor']).toEqual({
      fields: ['id', 'documentId', 'fullName'],
    });
    expect(heroPopulate['relatedTags']).toEqual({
      fields: ['id', 'documentId', 'slug'],
    });

    // Sibling fields referencing the same component UID (elements.cta) are BOTH populated
    expect(heroPopulate['primaryCta']).toEqual({
      populate: {
        icon: { fields: [...MEDIA_POPULATE_FIELDS] },
      },
    });
    expect(heroPopulate['secondaryCta']).toEqual({
      populate: {
        icon: { fields: [...MEDIA_POPULATE_FIELDS] },
      },
    });

    // 4-level nesting: sections.hero -> cards -> badge -> tags -> linkedBlog
    expect(heroPopulate['cards']).toEqual({
      populate: {
        thumbnail: { fields: [...MEDIA_POPULATE_FIELDS] },
        badge: {
          populate: {
            badgeImage: { fields: [...MEDIA_POPULATE_FIELDS] },
            tags: {
              populate: {
                linkedBlog: {
                  fields: ['id', 'documentId', 'title', 'publishedAt', 'locale'],
                },
              },
            },
          },
        },
      },
    });

    // Private fields are never populated
    expect(heroPopulate['internalAuditToken']).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });

  it('omits documentId from relation projections when targeting Strapi v4', () => {
    const registry = createPageSchemaRegistry();

    const result = buildSlotPopulate({
      registry,
      modelUid: 'api::page.page',
      slotName: 'contentSections',
      targetComponentUids: ['sections.blog-slider'],
      strapiMajor: 4,
    });

    const slotPopulate = result.populate['contentSections'] as {
      on: Record<string, { populate: Record<string, unknown> }>;
    };
    const slidePopulate = (
      slotPopulate.on['sections.blog-slider']!.populate['slides'] as {
        populate: Record<string, unknown>;
      }
    ).populate;

    expect(slidePopulate['blog']).toEqual({
      fields: ['id', 'title', 'publishedAt', 'locale'],
    });
  });

  it('populates Single Component and Repeatable Component slots directly without dynamiczone on-clauses', () => {
    const registry = createPageSchemaRegistry();

    const singleResult = buildSlotPopulate({
      registry,
      modelUid: 'api::page.page',
      slotName: 'metadata',
    });

    expect(singleResult.populate).toEqual({
      metadata: {
        populate: {
          shareImage: { fields: [...MEDIA_POPULATE_FIELDS] },
        },
      },
    });

    const repeatableResult = buildSlotPopulate({
      registry,
      modelUid: 'api::page.page',
      slotName: 'highlights',
    });

    expect(repeatableResult.populate).toEqual({
      highlights: {
        populate: {
          icon: { fields: [...MEDIA_POPULATE_FIELDS] },
        },
      },
    });
  });

  it('caps nested component traversal at maxDepth and emits MAX_DEPTH_REACHED warning', () => {
    const registry = createPageSchemaRegistry();

    // sections.hero (depth 0) -> cards (depth 1) -> badge (depth 2) -> tags (depth 3 blocked by maxDepth: 2)
    const result = buildSlotPopulate({
      registry,
      modelUid: 'api::page.page',
      slotName: 'contentSections',
      targetComponentUids: ['sections.hero'],
      maxDepth: 2,
    });

    const slotPopulate = result.populate['contentSections'] as {
      on: Record<string, { populate: Record<string, unknown> }>;
    };
    const cardsPopulate = (
      slotPopulate.on['sections.hero']!.populate['cards'] as {
        populate: Record<string, unknown>;
      }
    ).populate;
    const badgePopulate = (
      cardsPopulate['badge'] as { populate: Record<string, unknown> }
    ).populate;

    expect(badgePopulate['badgeImage']).toEqual({ fields: [...MEDIA_POPULATE_FIELDS] });
    expect(badgePopulate['tags']).toBeUndefined();
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'MAX_DEPTH_REACHED',
          path: 'contentSections.sections.hero.cards.badge.tags',
        }),
      ]),
    );
  });

  it('terminates without infinite recursion on self-recursive and mutually circular component graphs', () => {
    const registry = createPageSchemaRegistry();

    const selfCycle = buildSlotPopulate({
      registry,
      modelUid: 'api::page.page',
      slotName: 'contentSections',
      targetComponentUids: ['sections.recursive-tree'],
    });

    expect(selfCycle.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'CYCLE_DETECTED',
        }),
      ]),
    );

    const mutualCycle = buildSlotPopulate({
      registry,
      modelUid: 'api::page.page',
      slotName: 'contentSections',
      targetComponentUids: ['sections.cycle-root'],
    });

    expect(mutualCycle.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'CYCLE_DETECTED',
        }),
      ]),
    );
  });

  it('throws a descriptive error when modelUid or slotName is not a valid Component Slot', () => {
    const registry = createPageSchemaRegistry();

    expect(() =>
      buildSlotPopulate({
        registry,
        modelUid: 'api::missing.missing',
        slotName: 'contentSections',
      }),
    ).toThrow(/model/i);

    expect(() =>
      buildSlotPopulate({
        registry,
        modelUid: 'api::page.page',
        slotName: 'title',
      }),
    ).toThrow(/slot/i);
  });
});
