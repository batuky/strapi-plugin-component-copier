import { describe, it, expect } from 'vitest';
import {
  createClipboardHistoryStore,
  parseClipboardItemJson,
  serializeClipboardItem,
  type ClipboardItemV1,
  type StorageAdapter,
} from '../src/index';

function createMemoryStorage(options?: { maxChars?: number; alwaysThrowOnWrite?: boolean }): StorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      if (options?.alwaysThrowOnWrite) {
        const err = new Error('QuotaExceededError: Storage full');
        err.name = 'QuotaExceededError';
        throw err;
      }
      if (options?.maxChars !== undefined && value.length > options.maxChars) {
        const err = new Error('QuotaExceededError: Storage limit exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

function makeClip(id: number, overrides: Partial<ClipboardItemV1> = {}): ClipboardItemV1 {
  return {
    schemaVersion: 1,
    clipId: `clip-${id}`,
    copiedAt: `2026-12-03T10:00:${String(id).padStart(2, '0')}.000Z`,
    strapiMajor: 5,
    sourceOrigin: 'https://cms.example.com',
    sourceModelUid: 'api::page.page',
    sourceSlot: 'contentSections',
    sourceSlotKind: 'dynamiczone',
    sourceLocale: 'en',
    sourceStatus: 'draft',
    componentUid: 'sections.hero',
    previewLabel: `Hero #${id}`,
    counts: { nested: 1, media: 1, relations: 0 },
    data: { heading: `Hero #${id}` },
    externalRefs: [
      {
        kind: 'media',
        path: 'backgroundImage',
        multiple: false,
        ids: [id],
        metadata: [{ id, name: `img-${id}.png`, url: `https://cdn.example.com/img-${id}.png` }],
      },
    ],
    ...overrides,
  };
}

describe('Clipboard Item JSON validation & Clipboard History store', () => {
  it('round-trips a valid ClipboardItemV1 through serialize and parse', () => {
    const clip = makeClip(1);
    const json = serializeClipboardItem(clip);
    const parsed = parseClipboardItemJson(json);

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.item).toEqual(clip);
    }
  });

  it('accepts relation External References both with and without mainFieldName (schemaVersion: 1 backwards compatibility)', () => {
    const legacyClip = makeClip(1, {
      externalRefs: [
        {
          kind: 'relation',
          path: 'featuredBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [{ id: 101, mainField: 'Legacy Blog' }],
        },
      ],
    });
    const withMainFieldName = makeClip(2, {
      externalRefs: [
        {
          kind: 'relation',
          path: 'featuredBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          mainFieldName: 'slug',
          items: [{ id: 101, mainField: 'legacy-blog' }],
        },
      ],
    });

    expect(parseClipboardItemJson(serializeClipboardItem(legacyClip)).ok).toBe(true);
    expect(parseClipboardItemJson(serializeClipboardItem(withMainFieldName)).ok).toBe(true);
  });

  it('rejects malformed JSON and invalid ClipboardItemV1 payloads with clear validation errors', () => {
    const badSyntax = parseClipboardItemJson('{not valid json');
    expect(badSyntax.ok).toBe(false);
    if (!badSyntax.ok) {
      expect(badSyntax.error).toMatch(/json/i);
    }

    const wrongVersion = parseClipboardItemJson(
      JSON.stringify({ ...makeClip(1), schemaVersion: 2 }),
    );
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) {
      expect(wrongVersion.error).toMatch(/schemaVersion/i);
    }

    const badExternalRef = parseClipboardItemJson(
      JSON.stringify({
        ...makeClip(1),
        externalRefs: [{ kind: 'relation', path: 'blog', targetUid: '', relationType: 'invalid', isLocalizedTarget: true, items: [] }],
      }),
    );
    expect(badExternalRef.ok).toBe(false);
    if (!badExternalRef.ok) {
      expect(badExternalRef.error).toMatch(/externalRefs/i);
    }

    const missingData = parseClipboardItemJson(
      JSON.stringify({ ...makeClip(1), data: ['not-an-object'] }),
    );
    expect(missingData.ok).toBe(false);
    if (!missingData.ok) {
      expect(missingData.error).toMatch(/data/i);
    }
  });

  it('enforces bounded FIFO retention (default 10 and configurable maxHistoryItems) with single delete and clear', () => {
    const storage = createMemoryStorage();
    const defaultStore = createClipboardHistoryStore({ storage });

    for (let i = 1; i <= 12; i += 1) {
      defaultStore.add(makeClip(i));
    }

    const list = defaultStore.list();
    expect(list).toHaveLength(10);
    // Most recent first (clip-12 down to clip-3); clip-1 and clip-2 evicted FIFO
    expect(list[0]?.clipId).toBe('clip-12');
    expect(list[9]?.clipId).toBe('clip-3');
    expect(defaultStore.getLatest()?.clipId).toBe('clip-12');
    expect(defaultStore.getById('clip-1')).toBeNull();

    // Delete a single item
    defaultStore.remove('clip-10');
    expect(defaultStore.list()).toHaveLength(9);
    expect(defaultStore.getById('clip-10')).toBeNull();

    // Clear all
    defaultStore.clear();
    expect(defaultStore.list()).toEqual([]);
    expect(defaultStore.getLatest()).toBeNull();

    // Custom maxHistoryItems
    const boundedStore = createClipboardHistoryStore({ storage, maxHistoryItems: 3 });
    boundedStore.add(makeClip(1));
    boundedStore.add(makeClip(2));
    boundedStore.add(makeClip(3));
    boundedStore.add(makeClip(4));
    expect(boundedStore.list().map((c) => c.clipId)).toEqual(['clip-4', 'clip-3', 'clip-2']);
  });

  it('exports and imports Clipboard Items as JSON through the store', () => {
    const storeA = createClipboardHistoryStore({ storage: createMemoryStorage() });
    const storeB = createClipboardHistoryStore({ storage: createMemoryStorage() });

    storeA.add(makeClip(7));
    const exported = storeA.exportJson('clip-7');
    expect(exported).not.toBeNull();

    const imported = storeB.importJson(exported!);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.item.clipId).toBe('clip-7');
      expect(storeB.getLatest()?.clipId).toBe('clip-7');
    }

    const invalidImport = storeB.importJson('{"schemaVersion": 99}');
    expect(invalidImport.ok).toBe(false);
    expect(storeB.list()).toHaveLength(1);
  });

  it('survives storage quota errors and corrupted persisted storage gracefully', () => {
    // 1. Quota exceeded while persisting multiple items: trims oldest to fit
    const singleItemSize = JSON.stringify([makeClip(1)]).length;
    const tightStorage = createMemoryStorage({ maxChars: singleItemSize + 20 });
    const tightStore = createClipboardHistoryStore({ storage: tightStorage });

    tightStore.add(makeClip(1));
    const secondAdd = tightStore.add(makeClip(2));
    expect(secondAdd.items[0]?.clipId).toBe('clip-2');
    expect(secondAdd.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'STORAGE_QUOTA_EXCEEDED' }),
      ]),
    );

    // 2. Always throwing storage: never crashes, falls back in memory with warning
    const brokenStore = createClipboardHistoryStore({
      storage: createMemoryStorage({ alwaysThrowOnWrite: true }),
    });
    const res = brokenStore.add(makeClip(9));
    expect(res.items[0]?.clipId).toBe('clip-9');
    expect(brokenStore.getLatest()?.clipId).toBe('clip-9');
    expect(res.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'STORAGE_QUOTA_EXCEEDED' }),
      ]),
    );

    // 3. Corrupted JSON in storage recovers cleanly
    const corruptStorage = createMemoryStorage();
    corruptStorage.setItem('custom-key', '{{{corrupt');
    const recoveredStore = createClipboardHistoryStore({
      storage: corruptStorage,
      storageKey: 'custom-key',
    });
    expect(recoveredStore.list()).toEqual([]);
  });

  it('supports updating maxHistoryItems dynamically via setMaxHistoryItems and enforces FIFO trimming cleanly', () => {
    const storage = createMemoryStorage();
    const store = createClipboardHistoryStore({ storage });

    expect(store.getMaxHistoryItems()).toBe(10);
    for (let i = 1; i <= 5; i += 1) {
      store.add(makeClip(i));
    }
    expect(store.list().map((c) => c.clipId)).toEqual(['clip-5', 'clip-4', 'clip-3', 'clip-2', 'clip-1']);

    // Lowering the limit trims oldest items FIFO and persists the trimmed list
    const trimmed = store.setMaxHistoryItems(3);
    expect(store.getMaxHistoryItems()).toBe(3);
    expect(trimmed.map((c) => c.clipId)).toEqual(['clip-5', 'clip-4', 'clip-3']);
    expect(store.list().map((c) => c.clipId)).toEqual(['clip-5', 'clip-4', 'clip-3']);

    // Subsequent add & JSON import respect the updated bound
    store.add(makeClip(6));
    expect(store.list().map((c) => c.clipId)).toEqual(['clip-6', 'clip-5', 'clip-4']);

    const imported = store.importJson(serializeClipboardItem(makeClip(7)));
    expect(imported.ok).toBe(true);
    expect(store.list().map((c) => c.clipId)).toEqual(['clip-7', 'clip-6', 'clip-5']);

    // Raising the limit allows growing up to the new bound
    store.setMaxHistoryItems(5);
    expect(store.getMaxHistoryItems()).toBe(5);
    store.add(makeClip(8));
    store.add(makeClip(9));
    expect(store.list().map((c) => c.clipId)).toEqual(['clip-9', 'clip-8', 'clip-7', 'clip-6', 'clip-5']);

    // Invalid bounds are ignored safely
    store.setMaxHistoryItems(0);
    store.setMaxHistoryItems(Number.NaN);
    expect(store.getMaxHistoryItems()).toBe(5);
  });
});
