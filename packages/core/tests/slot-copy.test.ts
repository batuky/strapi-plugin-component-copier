import { describe, it, expect } from 'vitest';
import {
  FAILURE_HTTP_STATUS,
  copySlotItem,
  httpStatusForFailure,
  type ClipboardItemV1,
  type SlotCopyRequest,
  type SlotCopyResult,
} from '../src/index';
import { createFakeCopyPort } from './fixtures/fake-copy-port';
import { createPageSchemaRegistry } from './fixtures/page-schema';

const ORIGIN = 'https://cms.example.com';
const CONFIG = { maxDepth: 10 };

function request(overrides: Partial<SlotCopyRequest>): SlotCopyRequest {
  return {
    modelUid: 'api::page.page',
    slotName: 'contentSections',
    slotKind: 'dynamiczone',
    index: 0,
    sourceOrigin: ORIGIN,
    ...overrides,
  };
}

describe('Slot Copy', () => {
  describe('item extraction', () => {
    it('copies the item at the requested index of a Repeatable Component slot', async () => {
      const port = createFakeCopyPort({
        entry: {
          id: 31,
          locale: 'tr',
          highlights: [
            { id: 401, label: 'Uptime', metric: 99 },
            { id: 402, label: 'Customers', metric: 15000 },
          ],
        },
      });

      const result = await copySlotItem(
        request({ slotName: 'highlights', slotKind: 'repeatable', index: 1 }),
        CONFIG,
        port,
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.item.componentUid).toBe('elements.highlight');
      expect(result.item.sourceSlot).toBe('highlights');
      expect(result.item.sourceSlotKind).toBe('repeatable');
      expect(result.item.sourceModelUid).toBe('api::page.page');
      expect(result.item.sourceOrigin).toBe(ORIGIN);
      expect(result.item.strapiMajor).toBe(4);
      expect(result.item.data).toEqual({ label: 'Customers', metric: 15000, icon: null });
    });

    it('copies the component of a Single Component slot, ignoring any index', async () => {
      const port = createFakeCopyPort({
        entry: {
          id: 21,
          metadata: { id: 301, metaTitle: 'Pricing', metaDescription: 'Plans for every team.' },
        },
      });

      const result = await copySlotItem(
        request({ slotName: 'metadata', slotKind: 'single', index: 7 }),
        CONFIG,
        port,
      );

      const item = expectItem(result);
      expect(item.componentUid).toBe('meta.metadata');
      expect(item.sourceSlotKind).toBe('single');
      expect(item.data).toMatchObject({ metaTitle: 'Pricing', metaDescription: 'Plans for every team.' });
    });

    it('copies the Dynamic Zone item at the requested index with its persisted component UID', async () => {
      const port = createFakeCopyPort({
        entry: {
          id: 10,
          contentSections: [
            { id: 1, __component: 'sections.hero', heading: 'First' },
            { id: 2, __component: 'sections.blog-slider', title: 'Second' },
          ],
        },
      });

      const result = await copySlotItem(request({ index: 1 }), CONFIG, port);

      const item = expectItem(result);
      expect(item.componentUid).toBe('sections.blog-slider');
      expect(item.data).toMatchObject({ title: 'Second' });
    });

    it('returns the hinted Dynamic Zone item at its index when non-target siblings precede it (3c77324)', async () => {
      // Strapi drops Dynamic Zone rows whose component type is not a key of `populate.on`. If the
      // targeted populate listed only the hinted UID, the blog slider at index 0 would vanish and
      // index 1 would point past the end of the list.
      const port = createFakeCopyPort({
        entry: {
          id: 10,
          contentSections: [
            { id: 1, __component: 'sections.blog-slider', title: 'Unselected block' },
            {
              id: 2,
              __component: 'sections.hero',
              heading: 'Target Hero',
              primaryCta: { id: 3, text: 'Start', url: '/signup' },
            },
          ],
        },
      });

      const result = await copySlotItem(
        request({ index: 1, componentUid: 'sections.hero' }),
        CONFIG,
        port,
      );

      const item = expectItem(result);
      expect(item.componentUid).toBe('sections.hero');
      expect(item.data).toMatchObject({
        heading: 'Target Hero',
        primaryCta: { text: 'Start', url: '/signup' },
      });
    });

    it('ignores a component hint that is not allowed in the Dynamic Zone', async () => {
      const port = createFakeCopyPort({
        entry: {
          id: 10,
          contentSections: [
            {
              id: 1,
              __component: 'sections.hero',
              heading: 'Hero',
              primaryCta: { id: 3, text: 'Go', url: '/go' },
            },
          ],
        },
      });

      const result = await copySlotItem(
        request({ index: 0, componentUid: 'elements.cta' }),
        CONFIG,
        port,
      );

      const item = expectItem(result);
      expect(item.componentUid).toBe('sections.hero');
      expect(item.data).toMatchObject({ primaryCta: { text: 'Go', url: '/go' } });
    });

    it('returns the fully populated persisted item when the component hint is stale', async () => {
      // The Edit View shows an unsaved reorder: the editor clicked index 1 showing a hero, but
      // the blog slider is persisted there.
      const port = createFakeCopyPort({
        entry: {
          id: 77,
          contentSections: [
            { id: 1, __component: 'sections.hero', heading: 'Hero' },
            {
              id: 2,
              __component: 'sections.blog-slider',
              title: 'Persisted Slider',
              slides: [{ id: 5, overrideTitle: 'Slide A' }],
            },
          ],
        },
      });

      const result = await copySlotItem(
        request({ index: 1, componentUid: 'sections.hero' }),
        CONFIG,
        port,
      );

      const item = expectItem(result);
      expect(item.componentUid).toBe('sections.blog-slider');
      expect(item.data).toMatchObject({
        title: 'Persisted Slider',
        slides: [expect.objectContaining({ overrideTitle: 'Slide A' })],
      });
    });

    it('applies the configured maxDepth to the snapshot', async () => {
      const port = createFakeCopyPort({
        entry: {
          id: 1,
          contentSections: [
            {
              id: 10,
              __component: 'sections.hero',
              heading: 'Depth Test',
              cards: [{ id: 20, title: 'Card', badge: { id: 30, caption: 'Too deep' } }],
            },
          ],
        },
      });

      const result = await copySlotItem(request({ index: 0 }), { maxDepth: 1 }, port);

      const item = expectItem(result);
      const cards = item.data['cards'] as Array<Record<string, unknown>>;
      expect(cards[0]!['badge']).toBeNull();
      expect(result.ok && result.warnings).toContainEqual(
        expect.objectContaining({ code: 'MAX_DEPTH_REACHED' }),
      );
    });

    it.each([
      ['without a component hint', undefined],
      ['with a component hint', 'sections.hero'],
    ])(
      'returns only the copied item’s warnings, never those of cyclic Dynamic Zone sibling schemas (%s)',
      async (_label, componentUid) => {
        const port = createFakeCopyPort({
          entry: {
            id: 1,
            contentSections: [
              { id: 10, __component: 'sections.hero', heading: 'Deep', cards: [{ id: 20, badge: { id: 30 } }] },
            ],
          },
        });

        const result = await copySlotItem(
          request({ index: 0, ...(componentUid ? { componentUid } : {}) }),
          { maxDepth: 1 },
          port,
        );

        expect(result.ok && result.warnings).toEqual([
          expect.objectContaining({ code: 'MAX_DEPTH_REACHED', path: 'cards[0].badge' }),
        ]);
      },
    );
  });

  describe('failure reasons', () => {
    const persisted = {
      id: 10,
      metadata: null,
      highlights: [{ id: 1, label: 'Only' }],
      contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Only Block' }],
    };

    it.each([
      ['MODEL_NOT_FOUND', request({ modelUid: 'api::missing.missing' })],
      ['SLOT_NOT_FOUND', request({ slotName: 'nonExistentZone' })],
      ['SLOT_NOT_FOUND', request({ slotName: 'title', slotKind: 'single' })],
      ['SLOT_KIND_MISMATCH', request({ slotName: 'metadata', slotKind: 'repeatable' })],
      ['SLOT_KIND_MISMATCH', request({ slotName: 'highlights', slotKind: 'single' })],
      ['SLOT_KIND_MISMATCH', request({ slotName: 'highlights', slotKind: 'dynamiczone' })],
      ['INVALID_INDEX', request({ index: undefined })],
      ['INVALID_INDEX', request({ index: -1 })],
      ['INVALID_INDEX', request({ slotName: 'highlights', slotKind: 'repeatable', index: 1.5 })],
      ['ITEM_NOT_FOUND', request({ index: 5 })],
      ['ITEM_NOT_FOUND', request({ slotName: 'highlights', slotKind: 'repeatable', index: 3 })],
      ['ITEM_NOT_FOUND', request({ slotName: 'metadata', slotKind: 'single' })],
    ] as const)('returns %s', async (reason, req) => {
      const result = await copySlotItem(req, CONFIG, createFakeCopyPort({ entry: persisted }));
      expect(result).toMatchObject({ ok: false, reason });
    });

    it('returns ENTRY_NOT_FOUND when the port finds no Source Entry', async () => {
      const result = await copySlotItem(request({}), CONFIG, createFakeCopyPort({ entry: null }));
      expect(result).toMatchObject({ ok: false, reason: 'ENTRY_NOT_FOUND' });
    });

    it('returns ITEM_NOT_FOUND for a Dynamic Zone item without a component UID', async () => {
      const port = createFakeCopyPort({
        entry: { id: 10, contentSections: [{ id: 1, heading: 'No UID' }] },
      });
      const result = await copySlotItem(request({}), CONFIG, port);
      expect(result).toMatchObject({ ok: false, reason: 'ITEM_NOT_FOUND' });
    });

    it('returns FORBIDDEN_ENTRY when the editor cannot read the Source Entry row', async () => {
      const port = createFakeCopyPort({
        entry: { ...persisted, createdById: 42 },
        canReadEntry: (entry) => entry['createdById'] === 99,
      });
      const result = await copySlotItem(request({}), CONFIG, port);
      expect(result).toMatchObject({ ok: false, reason: 'FORBIDDEN_ENTRY' });
    });

    it('returns FORBIDDEN_SLOT when output sanitization strips the Component Slot', async () => {
      const port = createFakeCopyPort({
        entry: persisted,
        sanitizeOutput: ({ contentSections: _hidden, ...rest }) => rest,
      });
      const result = await copySlotItem(request({}), CONFIG, port);
      expect(result).toMatchObject({ ok: false, reason: 'FORBIDDEN_SLOT' });
    });

    it('does not treat an empty slot missing from sanitized output as forbidden', async () => {
      const port = createFakeCopyPort({
        entry: persisted,
        sanitizeOutput: ({ metadata: _empty, ...rest }) => rest,
      });
      const result = await copySlotItem(
        request({ slotName: 'metadata', slotKind: 'single' }),
        CONFIG,
        port,
      );
      expect(result).toMatchObject({ ok: false, reason: 'ITEM_NOT_FOUND' });
    });

    it('copies only the fields output sanitization keeps', async () => {
      const port = createFakeCopyPort({
        entry: {
          id: 10,
          contentSections: [
            { id: 1, __component: 'sections.hero', heading: 'Visible', bodyHtml: '<p>Restricted</p>' },
          ],
        },
        sanitizeOutput: (entry) => ({
          ...entry,
          contentSections: (entry['contentSections'] as Array<Record<string, unknown>>).map(
            ({ bodyHtml: _removed, ...rest }) => rest,
          ),
        }),
      });
      const item = expectItem(await copySlotItem(request({}), CONFIG, port));
      expect(item.data['heading']).toBe('Visible');
      expect(item.data['bodyHtml']).toBeUndefined();
    });

    it('maps every failure reason to an HTTP status in one table', () => {
      expect(FAILURE_HTTP_STATUS).toEqual({
        MODEL_NOT_FOUND: 404,
        SLOT_NOT_FOUND: 404,
        SLOT_KIND_MISMATCH: 400,
        INVALID_INDEX: 400,
        ENTRY_NOT_FOUND: 404,
        ITEM_NOT_FOUND: 404,
        FORBIDDEN_ENTRY: 403,
        FORBIDDEN_SLOT: 403,
      });
      expect(httpStatusForFailure('SLOT_KIND_MISMATCH')).toBe(400);
    });
  });

  describe('source locale', () => {
    const hero = [{ id: 1, __component: 'sections.hero', heading: 'Hero' }];

    it("records a localized Source Entry's own locale", async () => {
      const port = createFakeCopyPort({ entry: { id: 1, locale: 'tr', contentSections: hero } });
      const item = expectItem(await copySlotItem(request({ locale: 'en' }), CONFIG, port));
      expect(item.sourceLocale).toBe('tr');
    });

    it('falls back to the requested locale when a localized Source Entry carries none', async () => {
      const port = createFakeCopyPort({ entry: { id: 1, contentSections: hero } });
      const item = expectItem(await copySlotItem(request({ locale: 'en' }), CONFIG, port));
      expect(item.sourceLocale).toBe('en');
    });

    it('records no locale for a non-localized Source Entry', async () => {
      const registry = createPageSchemaRegistry();
      registry.contentTypes['api::landing.landing']!.pluginOptions = { i18n: { localized: false } };
      const port = createFakeCopyPort({
        registry,
        modelUid: 'api::landing.landing',
        entry: { id: 1, locale: 'en', bodySections: hero },
      });
      const item = expectItem(
        await copySlotItem(
          request({ modelUid: 'api::landing.landing', slotName: 'bodySections', locale: 'en' }),
          CONFIG,
          port,
        ),
      );
      expect(item.sourceLocale).toBeNull();
    });
  });

  describe('source status', () => {
    const entry = { id: 1, contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Hero' }] };

    it("records the port's draft/published status", async () => {
      const port = createFakeCopyPort({ entry, sourceStatus: 'draft' });
      const item = expectItem(await copySlotItem(request({}), CONFIG, port));
      expect(item.sourceStatus).toBe('draft');
    });

    it('records no status when the port has none', async () => {
      const item = expectItem(await copySlotItem(request({}), CONFIG, createFakeCopyPort({ entry })));
      expect(item.sourceStatus).toBeUndefined();
    });
  });

  describe('Main Field from Content Manager configuration', () => {
    it('populates and records the configured Main Field, falling back to the target schema default', async () => {
      const port = createFakeCopyPort({
        entry: {
          id: 10,
          locale: 'en',
          contentSections: [
            {
              id: 1,
              __component: 'sections.hero',
              heading: 'Hero',
              featuredBlogs: [{ id: 101, title: 'Release Notes', slug: 'release-notes', locale: 'en' }],
              category: { id: 7, name: 'Product' },
            },
          ],
        },
        mainFieldFor: (componentUid, attribute) =>
          componentUid === 'sections.hero' && attribute === 'featuredBlogs' ? 'slug' : undefined,
      });

      const item = expectItem(
        await copySlotItem(request({ index: 0, componentUid: 'sections.hero' }), CONFIG, port),
      );

      const populate = port.populateCalls[0] as {
        contentSections: { on: { 'sections.hero': { populate: Record<string, { fields: string[] }> } } };
      };
      expect(populate.contentSections.on['sections.hero'].populate['featuredBlogs']?.fields).toContain(
        'slug',
      );
      expect(populate.contentSections.on['sections.hero'].populate['category']?.fields).toContain(
        'name',
      );

      expect(item.externalRefs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'relation',
            path: 'featuredBlogs',
            mainFieldName: 'slug',
            items: [expect.objectContaining({ id: 101, mainField: 'release-notes' })],
          }),
          expect.objectContaining({
            kind: 'relation',
            path: 'category',
            mainFieldName: 'name',
            items: [expect.objectContaining({ id: 7, mainField: 'Product' })],
          }),
        ]),
      );
    });
  });
});

function expectItem(result: SlotCopyResult): ClipboardItemV1 {
  if (!result.ok) {
    throw new Error(`Expected a Clipboard Item, got ${result.reason}: ${result.message}`);
  }
  return result.item;
}
