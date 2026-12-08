import {
  CLIPBOARD_STORAGE_KEY,
  DEFAULT_MAX_HISTORY_ITEMS,
  type ClipboardItemV1,
  type CopierWarning,
  type ExternalMediaRef,
  type ExternalRef,
  type ExternalRelationRef,
  type RelationType,
  type SlotKind,
} from './types';
import { isPlainObject } from './utils';

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type ParseClipboardResult =
  | { ok: true; item: ClipboardItemV1 }
  | { ok: false; error: string };

export interface ClipboardHistoryStoreOptions {
  storage: StorageAdapter;
  storageKey?: string;
  maxHistoryItems?: number;
}

export interface AddClipboardItemResult {
  items: ClipboardItemV1[];
  warnings: CopierWarning[];
}

export type ImportClipboardJsonResult =
  | { ok: true; item: ClipboardItemV1; items: ClipboardItemV1[]; warnings: CopierWarning[] }
  | { ok: false; error: string };

export interface ClipboardHistoryStore {
  list(): ClipboardItemV1[];
  getLatest(): ClipboardItemV1 | null;
  getById(clipId: string): ClipboardItemV1 | null;
  getMaxHistoryItems(): number;
  setMaxHistoryItems(maxHistoryItems: number): ClipboardItemV1[];
  add(item: ClipboardItemV1): AddClipboardItemResult;
  remove(clipId: string): ClipboardItemV1[];
  clear(): void;
  exportJson(clipId: string): string | null;
  importJson(json: string): ImportClipboardJsonResult;
}

const VALID_SLOT_KINDS = new Set<SlotKind>(['single', 'repeatable', 'dynamiczone']);
const VALID_RELATION_TYPES = new Set<RelationType>([
  'oneToOne',
  'oneToMany',
  'manyToOne',
  'manyToMany',
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function validateExternalRef(raw: unknown, index = 0): string | null {
  if (!isPlainObject(raw)) {
    return `externalRefs[${index}] must be an object.`;
  }
  if (!isNonEmptyString(raw['path'])) {
    return `externalRefs[${index}].path must be a non-empty string.`;
  }

  if (raw['kind'] === 'media') {
    const ref = raw as unknown as Partial<ExternalMediaRef>;
    if (typeof ref.multiple !== 'boolean') {
      return `externalRefs[${index}].multiple must be a boolean.`;
    }
    if (!Array.isArray(ref.ids) || !ref.ids.every((id) => typeof id === 'number' && Number.isFinite(id))) {
      return `externalRefs[${index}].ids must be an array of numbers.`;
    }
    if (!Array.isArray(ref.metadata)) {
      return `externalRefs[${index}].metadata must be an array.`;
    }
    for (let m = 0; m < ref.metadata.length; m += 1) {
      const meta = ref.metadata[m];
      if (!isPlainObject(meta) || typeof meta['id'] !== 'number' || typeof meta['name'] !== 'string' || typeof meta['url'] !== 'string') {
        return `externalRefs[${index}].metadata[${m}] must include numeric id, string name, and string url.`;
      }
    }
    return null;
  }

  if (raw['kind'] === 'relation') {
    const ref = raw as unknown as Partial<ExternalRelationRef>;
    if (!isNonEmptyString(ref.targetUid)) {
      return `externalRefs[${index}].targetUid must be a non-empty string.`;
    }
    if (typeof ref.relationType !== 'string' || !VALID_RELATION_TYPES.has(ref.relationType as RelationType)) {
      return `externalRefs[${index}].relationType must be one of oneToOne, oneToMany, manyToOne, manyToMany.`;
    }
    if (typeof ref.isLocalizedTarget !== 'boolean') {
      return `externalRefs[${index}].isLocalizedTarget must be a boolean.`;
    }
    if (ref.mainFieldName !== undefined && !isNonEmptyString(ref.mainFieldName)) {
      return `externalRefs[${index}].mainFieldName must be a non-empty string when provided.`;
    }
    if (!Array.isArray(ref.items)) {
      return `externalRefs[${index}].items must be an array.`;
    }
    for (let r = 0; r < ref.items.length; r += 1) {
      const item = ref.items[r];
      if (!isPlainObject(item)) {
        return `externalRefs[${index}].items[${r}] must be an object.`;
      }
      const hasId = typeof item['id'] === 'number' && Number.isFinite(item['id']);
      const hasDocId = typeof item['documentId'] === 'string' && item['documentId'].length > 0;
      if (!hasId && !hasDocId) {
        return `externalRefs[${index}].items[${r}] must specify a numeric id or non-empty documentId.`;
      }
    }
    return null;
  }

  return `externalRefs[${index}].kind must be "media" or "relation".`;
}

export function validateClipboardItem(raw: unknown): ParseClipboardResult {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Clipboard Item must be a JSON object.' };
  }

  if (raw['schemaVersion'] !== 1) {
    return {
      ok: false,
      error: `Unsupported Clipboard Item schemaVersion "${String(raw['schemaVersion'])}"; expected 1.`,
    };
  }

  const requiredStringFields = [
    'clipId',
    'copiedAt',
    'sourceOrigin',
    'sourceModelUid',
    'sourceSlot',
    'componentUid',
    'previewLabel',
  ] as const;

  for (const field of requiredStringFields) {
    if (!isNonEmptyString(raw[field])) {
      return { ok: false, error: `Clipboard Item field "${field}" must be a non-empty string.` };
    }
  }

  if (raw['strapiMajor'] !== 4 && raw['strapiMajor'] !== 5) {
    return { ok: false, error: 'Clipboard Item field "strapiMajor" must be 4 or 5.' };
  }

  if (typeof raw['sourceSlotKind'] !== 'string' || !VALID_SLOT_KINDS.has(raw['sourceSlotKind'] as SlotKind)) {
    return {
      ok: false,
      error: 'Clipboard Item field "sourceSlotKind" must be "single", "repeatable", or "dynamiczone".',
    };
  }

  if (raw['sourceLocale'] !== null && typeof raw['sourceLocale'] !== 'string') {
    return { ok: false, error: 'Clipboard Item field "sourceLocale" must be a string or null.' };
  }

  if (
    raw['sourceStatus'] !== undefined &&
    raw['sourceStatus'] !== 'draft' &&
    raw['sourceStatus'] !== 'published'
  ) {
    return {
      ok: false,
      error: 'Clipboard Item field "sourceStatus" must be "draft", "published", or undefined.',
    };
  }

  const counts = raw['counts'];
  if (
    !isPlainObject(counts) ||
    !isNonNegativeInt(counts['nested']) ||
    !isNonNegativeInt(counts['media']) ||
    !isNonNegativeInt(counts['relations'])
  ) {
    return {
      ok: false,
      error: 'Clipboard Item field "counts" must contain non-negative integers nested, media, and relations.',
    };
  }

  if (!isPlainObject(raw['data'])) {
    return { ok: false, error: 'Clipboard Item field "data" must be a plain object.' };
  }

  if (!Array.isArray(raw['externalRefs'])) {
    return { ok: false, error: 'Clipboard Item field "externalRefs" must be an array.' };
  }

  for (let i = 0; i < raw['externalRefs'].length; i += 1) {
    const err = validateExternalRef(raw['externalRefs'][i], i);
    if (err) {
      return { ok: false, error: err };
    }
  }

  const validated: ClipboardItemV1 = {
    schemaVersion: 1,
    clipId: raw['clipId'] as string,
    copiedAt: raw['copiedAt'] as string,
    strapiMajor: raw['strapiMajor'] as 4 | 5,
    sourceOrigin: raw['sourceOrigin'] as string,
    sourceModelUid: raw['sourceModelUid'] as string,
    sourceSlot: raw['sourceSlot'] as string,
    sourceSlotKind: raw['sourceSlotKind'] as SlotKind,
    sourceLocale: raw['sourceLocale'] as string | null,
    ...(raw['sourceStatus'] !== undefined
      ? { sourceStatus: raw['sourceStatus'] as 'draft' | 'published' }
      : {}),
    componentUid: raw['componentUid'] as string,
    previewLabel: raw['previewLabel'] as string,
    counts: {
      nested: counts['nested'] as number,
      media: counts['media'] as number,
      relations: counts['relations'] as number,
    },
    data: raw['data'] as Record<string, unknown>,
    externalRefs: raw['externalRefs'] as ExternalRef[],
  };

  return { ok: true, item: validated };
}

export function parseClipboardItemJson(json: string): ParseClipboardResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Invalid JSON: ${detail}` };
  }
  return validateClipboardItem(parsed);
}

export function serializeClipboardItem(item: ClipboardItemV1): string {
  return JSON.stringify(item, null, 2);
}

function getBrowserLocalStorage(): StorageAdapter | null {
  try {
    const scope = globalThis as {
      window?: { localStorage?: StorageAdapter };
      localStorage?: StorageAdapter;
    };
    const storage = scope.window?.localStorage ?? scope.localStorage;
    if (
      storage &&
      typeof storage.getItem === 'function' &&
      typeof storage.setItem === 'function' &&
      typeof storage.removeItem === 'function'
    ) {
      return storage;
    }
  } catch {
    // Accessing localStorage can throw in sandboxed/private browsing contexts
  }
  return null;
}

export function createBrowserStorageAdapter(): StorageAdapter {
  const memory = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      try {
        const storage = getBrowserLocalStorage();
        if (storage) {
          return storage.getItem(key);
        }
      } catch {
        // Fallback to memory storage when localStorage read fails
      }
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      const storage = getBrowserLocalStorage();
      if (storage) {
        storage.setItem(key, value);
        return;
      }
      memory.set(key, value);
    },
    removeItem(key: string): void {
      try {
        const storage = getBrowserLocalStorage();
        if (storage) {
          storage.removeItem(key);
          return;
        }
      } catch {
        // Fallback to memory storage
      }
      memory.delete(key);
    },
  };
}

export function createClipboardHistoryStore(
  options: ClipboardHistoryStoreOptions,
): ClipboardHistoryStore {
  const {
    storage,
    storageKey = CLIPBOARD_STORAGE_KEY,
    maxHistoryItems = DEFAULT_MAX_HISTORY_ITEMS,
  } = options;

  let limit = Math.max(1, Math.floor(maxHistoryItems));
  let memoryFallback: ClipboardItemV1[] | null = null;

  function readItems(): ClipboardItemV1[] {
    if (memoryFallback !== null) {
      return [...memoryFallback];
    }
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) {
        return [];
      }
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      const validItems: ClipboardItemV1[] = [];
      for (const entry of parsed) {
        const res = validateClipboardItem(entry);
        if (res.ok) {
          validItems.push(res.item);
        }
      }
      return validItems.slice(0, limit);
    } catch {
      return [];
    }
  }

  function writeItems(items: ClipboardItemV1[]): { persisted: ClipboardItemV1[]; warnings: CopierWarning[] } {
    const warnings: CopierWarning[] = [];
    const candidate = items.slice(0, limit);

    try {
      storage.setItem(storageKey, JSON.stringify(candidate));
      memoryFallback = null;
      return { persisted: candidate, warnings };
    } catch {
      // Storage quota exceeded or blocked: try trimming oldest items until it fits
      for (let len = candidate.length - 1; len >= 1; len -= 1) {
        const trimmed = candidate.slice(0, len);
        try {
          storage.setItem(storageKey, JSON.stringify(trimmed));
          memoryFallback = null;
          warnings.push({
            code: 'STORAGE_QUOTA_EXCEEDED',
            message: `Browser storage quota exceeded; evicted ${candidate.length - len} older Clipboard History item(s) to fit.`,
            count: candidate.length - len,
          });
          return { persisted: trimmed, warnings };
        } catch {
          // keep trying smaller slice
        }
      }

      // Even a single item could not be written to storage: keep in-memory fallback
      memoryFallback = candidate;
      warnings.push({
        code: 'STORAGE_QUOTA_EXCEEDED',
        message: 'Browser storage could not persist Clipboard History; keeping item in memory for this session.',
      });
      return { persisted: candidate, warnings };
    }
  }

  return {
    list(): ClipboardItemV1[] {
      return readItems();
    },

    getLatest(): ClipboardItemV1 | null {
      const items = readItems();
      return items[0] ?? null;
    },

    getById(clipId: string): ClipboardItemV1 | null {
      const items = readItems();
      return items.find((item) => item.clipId === clipId) ?? null;
    },

    getMaxHistoryItems(): number {
      return limit;
    },

    setMaxHistoryItems(nextMax: number): ClipboardItemV1[] {
      if (typeof nextMax !== 'number' || !Number.isFinite(nextMax) || nextMax < 1) {
        return readItems();
      }
      const nextLimit = Math.floor(nextMax);
      const existing = readItems();
      limit = nextLimit;
      if (existing.length > limit) {
        const { persisted } = writeItems(existing.slice(0, limit));
        return persisted;
      }
      return existing;
    },

    add(item: ClipboardItemV1): AddClipboardItemResult {
      const existing = readItems().filter((entry) => entry.clipId !== item.clipId);
      const next = [item, ...existing].slice(0, limit);
      const { persisted, warnings } = writeItems(next);
      return { items: persisted, warnings };
    },

    remove(clipId: string): ClipboardItemV1[] {
      const next = readItems().filter((entry) => entry.clipId !== clipId);
      const { persisted } = writeItems(next);
      return persisted;
    },

    clear(): void {
      memoryFallback = null;
      try {
        storage.removeItem(storageKey);
      } catch {
        memoryFallback = [];
      }
    },

    exportJson(clipId: string): string | null {
      const found = readItems().find((entry) => entry.clipId === clipId);
      if (!found) {
        return null;
      }
      return serializeClipboardItem(found);
    },

    importJson(json: string): ImportClipboardJsonResult {
      const parsed = parseClipboardItemJson(json);
      if (!parsed.ok) {
        return parsed;
      }
      const added = this.add(parsed.item);
      return {
        ok: true,
        item: parsed.item,
        items: added.items,
        warnings: added.warnings,
      };
    },
  };
}
