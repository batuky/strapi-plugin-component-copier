import { describe, it, expect } from 'vitest';
import {
  checkSlotCompatibility,
  findCompatibleSlots,
  previewSchemaDrift,
  reconcileSchemaDrift,
  summarizeHistoryCompatibility,
  type ClipboardItemV1,
  type ExternalRef,
  type SchemaRegistry,
} from '../src/index';
import { createPageSchemaRegistry } from './fixtures/page-schema';

describe('Compatibility, repeatable max guard & Schema Drift engine', () => {
  it('detects compatible slots, multi-slot targets, single-component overwrite confirmation, incompatible UIDs, and max limits', () => {
    const registry = createPageSchemaRegistry();
    const pageSchema = registry.contentTypes['api::page.page']!;
    const landingSchema = registry.contentTypes['api::landing.landing']!;

    // Multiple compatible Dynamic Zone slots on api::landing.landing
    const heroSlots = findCompatibleSlots({
      targetSchema: landingSchema,
      componentUid: 'sections.hero',
      currentSlotValues: {
        topBanner: [{ __component: 'sections.hero' }, { __component: 'sections.hero' }], // at max: 2
        bodySections: [{ __component: 'sections.hero' }],
      },
    });

    const topBanner = heroSlots.find((s) => s.slotName === 'topBanner');
    const bodySections = heroSlots.find((s) => s.slotName === 'bodySections');
    expect(topBanner?.compatible).toBe(false);
    expect(topBanner?.blockedReason).toBe('MAX_LIMIT_REACHED');
    expect(topBanner?.currentCount).toBe(2);
    expect(topBanner?.max).toBe(2);

    expect(bodySections?.compatible).toBe(true);
    expect(bodySections?.slotKind).toBe('dynamiczone');

    // Repeatable Component at max: 3 on api::page.page
    const repeatableAtMax = checkSlotCompatibility({
      targetSchema: pageSchema,
      slotName: 'highlights',
      componentUid: 'elements.highlight',
      currentSlotValue: [{ label: '1' }, { label: '2' }, { label: '3' }],
    });
    expect(repeatableAtMax.compatible).toBe(false);
    expect(repeatableAtMax.blockedReason).toBe('MAX_LIMIT_REACHED');

    // Repeatable Component under max
    const repeatableOk = checkSlotCompatibility({
      targetSchema: pageSchema,
      slotName: 'highlights',
      componentUid: 'elements.highlight',
      currentSlotValue: [{ label: '1' }],
    });
    expect(repeatableOk.compatible).toBe(true);
    expect(repeatableOk.requiresOverwriteConfirmation).toBe(false);

    // Incompatible component UID blocked clearly
    const incompatible = checkSlotCompatibility({
      targetSchema: pageSchema,
      slotName: 'highlights',
      componentUid: 'sections.hero',
      currentSlotValue: [],
    });
    expect(incompatible.compatible).toBe(false);
    expect(incompatible.blockedReason).toBe('INCOMPATIBLE_COMPONENT');
    expect(incompatible.message).toMatch(/sections\.hero/);

    // Populated Single Component requires overwrite confirmation; empty does not
    const singlePopulated = checkSlotCompatibility({
      targetSchema: pageSchema,
      slotName: 'metadata',
      componentUid: 'meta.metadata',
      currentSlotValue: { metaTitle: 'Existing Title' },
    });
    expect(singlePopulated.compatible).toBe(true);
    expect(singlePopulated.requiresOverwriteConfirmation).toBe(true);

    const singleEmpty = checkSlotCompatibility({
      targetSchema: pageSchema,
      slotName: 'metadata',
      componentUid: 'meta.metadata',
      currentSlotValue: null,
    });
    expect(singleEmpty.compatible).toBe(true);
    expect(singleEmpty.requiresOverwriteConfirmation).toBe(false);
  });

  it('reconciles Schema Drift by stripping removed fields, type-mismatched fields, and drifted externalRefs while reporting warnings', () => {
    const baseRegistry = createPageSchemaRegistry();

    // Create a drifted target registry:
    // - sections.hero lost 'legacyField' (unknown), changed 'priority' from integer -> boolean,
    //   removed 'brand' from theme enum, changed 'backgroundImage' from media -> string,
    //   and changed 'category' relation target to 'api::tag.tag'.
    // - elements.cta lost 'deprecatedNote'.
    const driftedRegistry: SchemaRegistry = {
      contentTypes: baseRegistry.contentTypes,
      components: {
        ...baseRegistry.components,
        'sections.hero': {
          uid: 'sections.hero',
          info: { displayName: 'Hero Section' },
          attributes: {
            heading: { type: 'string' },
            theme: { type: 'enumeration', enum: ['light', 'dark'] }, // 'brand' removed
            priority: { type: 'boolean' }, // drifted from integer to boolean
            backgroundImage: { type: 'string' }, // drifted from media to string
            gallery: { type: 'media', multiple: true },
            featuredBlogs: { type: 'relation', relation: 'oneToMany', target: 'api::blog.blog' },
            category: { type: 'relation', relation: 'manyToOne', target: 'api::tag.tag' }, // targetUid drifted
            primaryCta: { type: 'component', component: 'elements.cta', repeatable: false },
          },
        },
      },
    };

    const sourceData: Record<string, unknown> = {
      heading: 'Valid Heading',
      legacyField: 'removed in target schema',
      theme: 'brand',
      priority: 42,
      backgroundImage: null,
      gallery: [],
      featuredBlogs: [],
      category: null,
      primaryCta: {
        text: 'Click me',
        url: '/go',
        deprecatedNote: 'old note removed',
        icon: null,
      },
    };

    const sourceRefs: ExternalRef[] = [
      {
        kind: 'media',
        path: 'backgroundImage',
        multiple: false,
        ids: [10],
        metadata: [{ id: 10, name: 'bg.png', url: '/bg.png' }],
      },
      {
        kind: 'media',
        path: 'gallery',
        multiple: true,
        ids: [11],
        metadata: [{ id: 11, name: 'g1.png', url: '/g1.png' }],
      },
      {
        kind: 'relation',
        path: 'featuredBlogs',
        targetUid: 'api::blog.blog',
        relationType: 'oneToMany',
        isLocalizedTarget: true,
        items: [{ id: 101, documentId: 'blog-101', mainField: 'Post 1' }],
      },
      {
        kind: 'relation',
        path: 'category',
        targetUid: 'api::category.category',
        relationType: 'manyToOne',
        isLocalizedTarget: false,
        items: [{ id: 5, documentId: 'cat-5', mainField: 'News' }],
      },
      {
        kind: 'media',
        path: 'primaryCta.icon',
        multiple: false,
        ids: [22],
        metadata: [{ id: 22, name: 'icon.svg', url: '/icon.svg' }],
      },
    ];

    const result = reconcileSchemaDrift({
      registry: driftedRegistry,
      componentUid: 'sections.hero',
      data: sourceData,
      externalRefs: sourceRefs,
    });

    // Valid fields preserved
    expect(result.data['heading']).toBe('Valid Heading');
    expect(result.data['primaryCta']).toEqual({
      text: 'Click me',
      url: '/go',
      icon: null,
    });

    // Removed & mismatched fields stripped from data
    expect(result.data).not.toHaveProperty('legacyField');
    expect(result.data).not.toHaveProperty('theme');
    expect(result.data).not.toHaveProperty('priority');
    expect((result.data['primaryCta'] as Record<string, unknown>)).not.toHaveProperty('deprecatedNote');

    // Only compatible externalRefs retained (gallery, featuredBlogs, primaryCta.icon)
    expect(result.externalRefs.map((r) => r.path)).toEqual([
      'gallery',
      'featuredBlogs',
      'primaryCta.icon',
    ]);

    // Skipped fields & non-blocking warnings reported clearly
    expect(result.skippedFields).toEqual(
      expect.arrayContaining([
        'legacyField',
        'theme',
        'priority',
        'backgroundImage',
        'category',
        'primaryCta.deprecatedNote',
      ]),
    );
    expect(result.warnings.some((w) => w.code === 'SCHEMA_DRIFT_UNKNOWN_FIELD' && w.path === 'legacyField')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'SCHEMA_DRIFT_UNKNOWN_FIELD' && w.path === 'primaryCta.deprecatedNote')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'SCHEMA_DRIFT_TYPE_MISMATCH' && w.path === 'priority')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'SCHEMA_DRIFT_TYPE_MISMATCH' && w.path === 'theme')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'SCHEMA_DRIFT_TYPE_MISMATCH' && w.path === 'backgroundImage')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'SCHEMA_DRIFT_TYPE_MISMATCH' && w.path === 'category')).toBe(true);
  });

  it('detects relation cardinality drift (toOne <-> toMany) in reconcileSchemaDrift, stripping mismatched fields and refs with SCHEMA_DRIFT_TYPE_MISMATCH warnings', () => {
    const baseRegistry = createPageSchemaRegistry();

    // Target schema flipped relation cardinalities on sections.hero and nested elements.tag:
    // - featuredBlogs: oneToMany (source) -> manyToOne (target)
    // - category: manyToOne (source) -> manyToMany (target)
    // - leadAuthor: oneToOne (source) -> oneToMany (target)
    // - relatedTags: manyToMany (source) -> oneToOne (target)
    const driftedRegistry: SchemaRegistry = {
      contentTypes: baseRegistry.contentTypes,
      components: {
        ...baseRegistry.components,
        'sections.hero': {
          uid: 'sections.hero',
          info: { displayName: 'Hero Section' },
          attributes: {
            heading: { type: 'string' },
            featuredBlogs: { type: 'relation', relation: 'manyToOne', target: 'api::blog.blog' },
            category: { type: 'relation', relation: 'manyToMany', target: 'api::category.category' },
            leadAuthor: { type: 'relation', relation: 'oneToMany', target: 'api::author.author' },
            relatedTags: { type: 'relation', relation: 'oneToOne', target: 'api::tag.tag' },
            cards: { type: 'component', component: 'elements.card', repeatable: true },
          },
        },
        'elements.tag-item': {
          uid: 'elements.tag-item',
          info: { displayName: 'Tag Item' },
          attributes: {
            name: { type: 'string' },
            // Drifted from oneToOne (source) -> oneToMany (target)
            linkedBlog: { type: 'relation', relation: 'oneToMany', target: 'api::blog.blog' },
          },
        },
      },
    };

    const sourceData: Record<string, unknown> = {
      heading: 'Cardinality Test',
      featuredBlogs: [],
      category: null,
      leadAuthor: null,
      relatedTags: [],
      cards: [
        {
          title: 'Nested Card',
          badge: {
            caption: 'New',
            tags: [{ name: 'Blog Tag', linkedBlog: null }],
          },
        },
      ],
    };

    const sourceRefs: ExternalRef[] = [
      {
        kind: 'relation',
        path: 'featuredBlogs',
        targetUid: 'api::blog.blog',
        relationType: 'oneToMany',
        isLocalizedTarget: true,
        items: [{ id: 101, documentId: 'blog-101', mainField: 'Post 1' }],
      },
      {
        kind: 'relation',
        path: 'category',
        targetUid: 'api::category.category',
        relationType: 'manyToOne',
        isLocalizedTarget: false,
        items: [{ id: 5, documentId: 'cat-5', mainField: 'News' }],
      },
      {
        kind: 'relation',
        path: 'leadAuthor',
        targetUid: 'api::author.author',
        relationType: 'oneToOne',
        isLocalizedTarget: false,
        items: [{ id: 9, documentId: 'author-9', mainField: 'Ada' }],
      },
      {
        kind: 'relation',
        path: 'relatedTags',
        targetUid: 'api::tag.tag',
        relationType: 'manyToMany',
        isLocalizedTarget: false,
        items: [{ id: 12, documentId: 'tag-12', mainField: 'Release' }],
      },
      {
        kind: 'relation',
        path: 'cards[0].badge.tags[0].linkedBlog',
        targetUid: 'api::blog.blog',
        relationType: 'manyToOne',
        isLocalizedTarget: true,
        items: [{ id: 102, documentId: 'blog-102', mainField: 'Nested Post' }],
      },
    ];

    const result = reconcileSchemaDrift({
      registry: driftedRegistry,
      componentUid: 'sections.hero',
      data: sourceData,
      externalRefs: sourceRefs,
    });

    // All 5 mismatched relation refs stripped
    expect(result.externalRefs).toEqual([]);

    // All 5 mismatched relation fields stripped from reconciled data as well
    expect(result.data['heading']).toBe('Cardinality Test');
    expect(result.data).not.toHaveProperty('featuredBlogs');
    expect(result.data).not.toHaveProperty('category');
    expect(result.data).not.toHaveProperty('leadAuthor');
    expect(result.data).not.toHaveProperty('relatedTags');
    const nestedTag = (
      ((result.data['cards'] as Array<Record<string, unknown>>)[0]!['badge'] as Record<
        string,
        unknown
      >)['tags'] as Array<Record<string, unknown>>
    )[0]!;
    expect(nestedTag['name']).toBe('Blog Tag');
    expect(nestedTag).not.toHaveProperty('linkedBlog');

    const expectedPaths = [
      'featuredBlogs',
      'category',
      'leadAuthor',
      'relatedTags',
      'cards[0].badge.tags[0].linkedBlog',
    ];
    expect(result.skippedFields).toEqual(expect.arrayContaining(expectedPaths));
    for (const path of expectedPaths) {
      const matchingWarnings = result.warnings.filter(
        (w) => w.code === 'SCHEMA_DRIFT_TYPE_MISMATCH' && w.path === path,
      );
      expect(matchingWarnings).toHaveLength(1);
    }
  });

  it('summarizes Clipboard History compatibility across compatible, max_limit, and incompatible items', () => {
    const registry = createPageSchemaRegistry();
    const pageSchema = registry.contentTypes['api::page.page']!;

    const history: Pick<ClipboardItemV1, 'clipId' | 'componentUid'>[] = [
      { clipId: 'clip-hero', componentUid: 'sections.hero' },
      { clipId: 'clip-highlight', componentUid: 'elements.highlight' },
      { clipId: 'clip-unknown', componentUid: 'sections.removed' },
    ];

    const summary = summarizeHistoryCompatibility({
      history,
      targetSchema: pageSchema,
      currentSlotValues: {
        contentSections: [],
        highlights: [{ label: '1' }, { label: '2' }, { label: '3' }], // at max: 3
      },
    });

    expect(summary['clip-hero']?.status).toBe('compatible');
    expect(summary['clip-hero']?.slots.some((s) => s.slotName === 'contentSections' && s.compatible)).toBe(true);

    expect(summary['clip-highlight']?.status).toBe('max_limit');
    expect(summary['clip-highlight']?.slots[0]?.blockedReason).toBe('MAX_LIMIT_REACHED');

    expect(summary['clip-unknown']?.status).toBe('incompatible');
    expect(summary['clip-unknown']?.slots).toEqual([]);
  });

  it('previews Schema Drift only when an active compatible Component Slot is resolved and fields would be skipped', () => {
    const registry = createPageSchemaRegistry();
    const landingSchema = registry.contentTypes['api::landing.landing']!;

    const driftedClip: Pick<ClipboardItemV1, 'componentUid' | 'data' | 'externalRefs'> = {
      componentUid: 'sections.hero',
      data: {
        heading: 'Valid Heading',
        removedField: 'gone',
        priority: 'not-an-integer',
      },
      externalRefs: [],
    };

    const cleanClip: Pick<ClipboardItemV1, 'componentUid' | 'data' | 'externalRefs'> = {
      componentUid: 'sections.hero',
      data: {
        heading: 'Clean Heading',
        priority: 5,
      },
      externalRefs: [],
    };

    // Two compatible slots on api::landing.landing (topBanner and bodySections)
    const twoSlots = findCompatibleSlots({
      targetSchema: landingSchema,
      componentUid: 'sections.hero',
      currentSlotValues: { topBanner: [], bodySections: [] },
    });

    // Neither slot selected yet -> no preview
    expect(
      previewSchemaDrift({
        clip: driftedClip,
        registry,
        compatibleSlots: twoSlots,
        selectedTargetSlot: null,
      }),
    ).toBeNull();

    // Selecting a compatible slot -> returns skipped fields
    const preview = previewSchemaDrift({
      clip: driftedClip,
      registry,
      compatibleSlots: twoSlots,
      selectedTargetSlot: 'bodySections',
    });
    expect(preview).not.toBeNull();
    expect(preview?.skippedFields).toEqual(['removedField', 'priority']);

    // Selecting a blocked slot -> no preview
    const oneBlockedOneOpen = findCompatibleSlots({
      targetSchema: landingSchema,
      componentUid: 'sections.hero',
      currentSlotValues: {
        topBanner: [{ __component: 'sections.hero' }, { __component: 'sections.hero' }], // at max: 2
        bodySections: [],
      },
    });
    expect(
      previewSchemaDrift({
        clip: driftedClip,
        registry,
        compatibleSlots: oneBlockedOneOpen,
        selectedTargetSlot: 'topBanner',
      }),
    ).toBeNull();

    // Single usable slot with null selectedTargetSlot -> auto-resolves active slot and previews drift
    const autoPreview = previewSchemaDrift({
      clip: driftedClip,
      registry,
      compatibleSlots: oneBlockedOneOpen,
      selectedTargetSlot: null,
    });
    expect(autoPreview?.skippedFields).toEqual(['removedField', 'priority']);

    // Clean clip with no drifted fields -> null
    expect(
      previewSchemaDrift({
        clip: cleanClip,
        registry,
        compatibleSlots: twoSlots,
        selectedTargetSlot: 'bodySections',
      }),
    ).toBeNull();

    // Null clip -> null
    expect(
      previewSchemaDrift({
        clip: null,
        registry,
        compatibleSlots: twoSlots,
        selectedTargetSlot: 'bodySections',
      }),
    ).toBeNull();
  });
});
