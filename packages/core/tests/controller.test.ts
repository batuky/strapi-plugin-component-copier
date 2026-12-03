import { describe, it, expect } from 'vitest';
import {
  applyExternalRefsToData,
  createClipboardHistoryStore,
  createCopierController,
  sanitizeComponentSnapshot,
  type CopierEntryContext,
  type CopierTransport,
  type PreparedPastePayload,
  type ResolveRequest,
  type StorageAdapter,
} from '../src/index';
import { createPageSchemaRegistry } from './fixtures/page-schema';

function createMemoryStorage(): StorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('createCopierController (framework-free UI controller state machine)', () => {
  it('enforces isCreatingEntry copy guard, warns on dirty source entries, and executes copy -> history -> same-origin resolve -> paste', async () => {
    const registry = createPageSchemaRegistry();
    const storage = createMemoryStorage();
    const historyStore = createClipboardHistoryStore({ storage });

    let copyCalls = 0;
    const resolveRequests: ResolveRequest[] = [];
    const injectedPayloads: PreparedPastePayload[] = [];

    const transport: CopierTransport = {
      async copyComponent(req) {
        copyCalls += 1;
        return sanitizeComponentSnapshot({
          registry,
          componentUid: 'sections.hero',
          rawComponent: {
            id: 500,
            heading: 'Server Hero',
            backgroundImage: { id: 42, name: 'hero.webp', url: '/hero.webp' },
            featuredBlogs: [
              { id: 101, documentId: 'blog-101', title: 'Yazı', locale: 'tr' },
            ],
          },
          strapiMajor: 5,
          sourceOrigin: req.sourceOrigin,
          sourceModelUid: req.modelUid,
          sourceSlot: req.slotName,
          sourceSlotKind: req.slotKind,
          sourceLocale: req.locale,
          sourceStatus: req.status,
          clipId: 'clip-server-1',
          copiedAt: '2026-12-03T11:00:00.000Z',
        });
      },
      async resolveReferences(req) {
        resolveRequests.push(req);
        return {
          resolvedRefs: [
            {
              kind: 'media',
              path: 'backgroundImage',
              multiple: false,
              ids: [42],
              metadata: [{ id: 42, name: 'hero.webp', url: '/hero.webp' }],
            },
            {
              kind: 'relation',
              path: 'featuredBlogs',
              targetUid: 'api::blog.blog',
              relationType: 'oneToMany',
              isLocalizedTarget: true,
              items: [{ id: 201, documentId: 'blog-101', mainField: 'Post EN', locale: 'en' }],
            },
          ],
          warnings: [],
        };
      },
    };

    let ctx: CopierEntryContext = {
      modelUid: 'api::page.page',
      targetSchema: registry.contentTypes['api::page.page']!,
      registry,
      isCreatingEntry: true,
      isDirty: false,
      currentLocale: 'tr',
      currentStatus: 'draft',
      slotValues: {
        metadata: null,
        highlights: [],
        contentSections: [],
      },
    };

    const controller = createCopierController({
      historyStore,
      currentOrigin: 'https://cms.example.com',
      getContext: () => ctx,
      transport,
      formatComponentForForm: ({ data, resolvedRefs }) =>
        applyExternalRefsToData(data, resolvedRefs, {
          formatMedia: (ref) => (ref.multiple ? ref.metadata : ref.metadata[0] ?? null),
          formatRelation: (ref) => ({ connect: ref.items, disconnect: [] }),
        }),
      onInjectPaste: (payload) => {
        injectedPayloads.push(payload);
        ctx = {
          ...ctx,
          slotValues: {
            ...ctx.slotValues,
            [payload.slotName]: payload.nextSlotValue,
          },
        };
      },
    });

    // Zero idle requests on mount
    expect(copyCalls).toBe(0);
    expect(resolveRequests).toHaveLength(0);

    // Copy disabled on isCreatingEntry
    expect(controller.getCopyAvailability()).toEqual({
      canCopy: false,
      disabledReason: 'CREATING_ENTRY',
      warnUnsavedChanges: false,
    });
    const blockedCopy = await controller.copySlotItem({
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
    });
    expect(blockedCopy.ok).toBe(false);
    expect(copyCalls).toBe(0);

    // Switch to saved dirty Source Entry: copy enabled with unsaved-changes warning flag
    ctx = { ...ctx, isCreatingEntry: false, isDirty: true };
    expect(controller.getCopyAvailability()).toEqual({
      canCopy: true,
      warnUnsavedChanges: true,
    });

    const copied = await controller.copySlotItem({
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
    });
    expect(copied.ok).toBe(true);
    expect(copyCalls).toBe(1);
    expect(controller.getState().history).toHaveLength(1);

    // Navigate to a brand-new Target Entry in locale 'en' (isCreatingEntry: true) -> Paste MUST work!
    ctx = {
      ...ctx,
      isCreatingEntry: true,
      isDirty: false,
      currentLocale: 'en',
      slotValues: {
        metadata: null,
        highlights: [],
        contentSections: [{ __component: 'sections.blog-slider', title: 'Existing' }],
      },
    };

    const pasted = await controller.pasteLatest();
    expect(pasted.ok).toBe(true);
    expect(resolveRequests).toHaveLength(1);
    expect(resolveRequests[0]?.sourceLocale).toBe('tr');
    expect(resolveRequests[0]?.targetLocale).toBe('en');

    expect(injectedPayloads).toHaveLength(1);
    const injected = injectedPayloads[0]!;
    expect(injected.slotName).toBe('contentSections');
    expect(injected.insertedIndex).toBe(1);
    expect(injected.isCrossOrigin).toBe(false);
    expect(injected.insertedItem).toMatchObject({
      __component: 'sections.hero',
      heading: 'Server Hero',
      backgroundImage: { id: 42, name: 'hero.webp', url: '/hero.webp' },
      featuredBlogs: {
        connect: [{ id: 201, documentId: 'blog-101', mainField: 'Post EN', locale: 'en' }],
        disconnect: [],
      },
    });
  });

  it('skips server /resolve and strips External References on cross-origin JSON import while preserving non-reference data', async () => {
    const registry = createPageSchemaRegistry();
    const historyStore = createClipboardHistoryStore({ storage: createMemoryStorage() });
    let resolveCalled = 0;
    const injected: PreparedPastePayload[] = [];

    const { item: stagingClip } = sanitizeComponentSnapshot({
      registry,
      componentUid: 'meta.metadata',
      rawComponent: {
        id: 10,
        metaTitle: 'Staging SEO Title',
        metaDescription: 'Transferred safely across environments',
        shareImage: { id: 99, name: 'og.png', url: 'https://staging.cdn/og.png' },
        structuredData: { '@type': 'WebPage' },
      },
      strapiMajor: 5,
      sourceOrigin: 'https://staging.cms.example.com',
      sourceModelUid: 'api::page.page',
      sourceSlot: 'metadata',
      sourceSlotKind: 'single',
      sourceLocale: 'en',
      clipId: 'clip-staging-meta',
    });

    const controller = createCopierController({
      historyStore,
      currentOrigin: 'https://cms.example.com',
      getContext: () => ({
        modelUid: 'api::page.page',
        targetSchema: registry.contentTypes['api::page.page']!,
        registry,
        isCreatingEntry: false,
        isDirty: false,
        currentLocale: 'en',
        slotValues: {
          metadata: { metaTitle: 'Existing Production Meta' },
        },
      }),
      transport: {
        copyComponent: async () => {
          throw new Error('should not copy');
        },
        resolveReferences: async () => {
          resolveCalled += 1;
          return { resolvedRefs: [], warnings: [] };
        },
      },
      onInjectPaste: (payload) => injected.push(payload),
    });

    const imported = controller.importClipJson(JSON.stringify(stagingClip));
    expect(imported.ok).toBe(true);

    // Populated Single Component requires overwrite confirmation first
    const unconfirmed = await controller.paste({ clipId: 'clip-staging-meta' });
    expect(unconfirmed.ok).toBe(false);
    if (!unconfirmed.ok) {
      expect(unconfirmed.reason).toBe('OVERWRITE_CONFIRMATION_REQUIRED');
    }
    expect(resolveCalled).toBe(0);

    // Confirmed cross-origin overwrite succeeds without calling /resolve
    const confirmed = await controller.paste({
      clipId: 'clip-staging-meta',
      confirmOverwrite: true,
    });
    expect(confirmed.ok).toBe(true);
    expect(resolveCalled).toBe(0);
    expect(injected).toHaveLength(1);
    expect(injected[0]?.isCrossOrigin).toBe(true);
    expect(injected[0]?.resolvedRefs).toEqual([]);
    expect(injected[0]?.nextSlotValue).toEqual({
      metaTitle: 'Staging SEO Title',
      metaDescription: 'Transferred safely across environments',
      shareImage: null,
      structuredData: { '@type': 'WebPage' },
    });
    expect(injected[0]?.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'CROSS_ORIGIN_REFS_STRIPPED' }),
      ]),
    );
  });

  it('notifies subscribers on state transitions and requires explicit slot choice when multiple target slots are compatible', async () => {
    const registry = createPageSchemaRegistry();
    const historyStore = createClipboardHistoryStore({ storage: createMemoryStorage() });

    const { item: heroClip } = sanitizeComponentSnapshot({
      registry,
      componentUid: 'sections.hero',
      rawComponent: { heading: 'Multi-slot Hero' },
      strapiMajor: 4,
      sourceOrigin: 'https://cms.example.com',
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      clipId: 'clip-multi',
    });
    historyStore.add(heroClip);

    const observedModals: string[] = [];
    const injected: PreparedPastePayload[] = [];

    const controller = createCopierController({
      historyStore,
      currentOrigin: 'https://cms.example.com',
      getContext: () => ({
        modelUid: 'api::landing.landing',
        targetSchema: registry.contentTypes['api::landing.landing']!,
        registry,
        isCreatingEntry: false,
        isDirty: false,
        currentLocale: 'en',
        slotValues: {
          topBanner: [],
          bodySections: [],
        },
      }),
      transport: {
        copyComponent: async () => {
          throw new Error('unused');
        },
        resolveReferences: async () => ({ resolvedRefs: [], warnings: [] }),
      },
      onInjectPaste: (payload) => injected.push(payload),
    });

    const unsub = controller.subscribe((state) => {
      observedModals.push(state.modal);
    });

    controller.openPasteModal('clip-multi');
    expect(controller.getState().modal).toBe('paste');

    // Both topBanner and bodySections accept sections.hero -> requires choosing slot
    const ambiguous = await controller.paste();
    expect(ambiguous.ok).toBe(false);
    if (!ambiguous.ok) {
      expect(ambiguous.reason).toBe('TARGET_SLOT_REQUIRED');
    }

    controller.selectTargetSlot('bodySections');
    controller.setPlacement({ mode: 'top' });
    const resolved = await controller.paste();
    expect(resolved.ok).toBe(true);
    expect(injected[0]?.slotName).toBe('bodySections');
    expect(injected[0]?.insertedIndex).toBe(0);
    expect(controller.getState().modal).toBe('closed');
    expect(observedModals).toContain('paste');
    expect(observedModals[observedModals.length - 1]).toBe('closed');

    unsub();
  });

  it('propagates dynamic setMaxHistoryItems and copy response maxHistoryItems to Clipboard History and controller state', async () => {
    const registry = createPageSchemaRegistry();
    const storage = createMemoryStorage();
    const historyStore = createClipboardHistoryStore({ storage });

    let copySeq = 0;
    const controller = createCopierController({
      historyStore,
      currentOrigin: 'https://cms.example.com',
      getContext: () => ({
        modelUid: 'api::page.page',
        targetSchema: registry.contentTypes['api::page.page']!,
        registry,
        isCreatingEntry: false,
        isDirty: false,
        currentLocale: 'en',
        slotValues: { contentSections: [] },
      }),
      transport: {
        async copyComponent(req) {
          copySeq += 1;
          const sanitized = sanitizeComponentSnapshot({
            registry,
            componentUid: 'sections.hero',
            rawComponent: { heading: `Hero #${copySeq}` },
            strapiMajor: 5,
            sourceOrigin: req.sourceOrigin,
            sourceModelUid: req.modelUid,
            sourceSlot: req.slotName,
            sourceSlotKind: req.slotKind,
            sourceLocale: req.locale,
            clipId: `clip-copy-${copySeq}`,
          });
          return {
            ...sanitized,
            maxHistoryItems: 2,
          };
        },
        resolveReferences: async () => ({ resolvedRefs: [], warnings: [] }),
      },
      onInjectPaste: () => {},
    });

    expect(controller.getState().maxHistoryItems).toBe(10);

    // Explicitly apply config override before JSON import
    controller.setMaxHistoryItems(3);
    expect(controller.getState().maxHistoryItems).toBe(3);

    for (let i = 1; i <= 4; i += 1) {
      const { item } = sanitizeComponentSnapshot({
        registry,
        componentUid: 'sections.hero',
        rawComponent: { heading: `Imported #${i}` },
        strapiMajor: 5,
        sourceOrigin: 'https://cms.example.com',
        sourceModelUid: 'api::page.page',
        sourceSlot: 'contentSections',
        sourceSlotKind: 'dynamiczone',
        sourceLocale: 'en',
        clipId: `clip-import-${i}`,
      });
      const res = controller.importClipJson(JSON.stringify(item));
      expect(res.ok).toBe(true);
    }

    expect(controller.getState().history.map((c) => c.clipId)).toEqual([
      'clip-import-4',
      'clip-import-3',
      'clip-import-2',
    ]);

    // Copy response carrying maxHistoryItems: 2 updates limit and trims FIFO
    const copyRes = await controller.copySlotItem({
      slotName: 'contentSections',
      slotKind: 'dynamiczone',
      index: 0,
    });
    expect(copyRes.ok).toBe(true);
    expect(controller.getState().maxHistoryItems).toBe(2);
    expect(controller.getState().history.map((c) => c.clipId)).toEqual([
      'clip-copy-1',
      'clip-import-4',
    ]);
  });
});
