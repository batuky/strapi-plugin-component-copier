import type { MediaAssetMetadata } from './types';

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T;
  }
  const cloned: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    cloned[key] = deepClone(entry);
  }
  return cloned as T;
}

export function resolveMainField(
  schema:
    | {
        mainField?: string;
        attributes?: Record<string, { type: string; private?: boolean }>;
      }
    | undefined,
): string | undefined {
  if (!schema) {
    return undefined;
  }
  if (schema.mainField) {
    return schema.mainField;
  }
  for (const [attrName, attr] of Object.entries(schema.attributes ?? {})) {
    if ((attr.type === 'string' || attr.type === 'uid') && !attr.private) {
      return attrName;
    }
  }
  return undefined;
}

export function toMediaAssetMetadata(raw: Record<string, unknown>): MediaAssetMetadata | null {
  const id = typeof raw['id'] === 'number' ? raw['id'] : Number(raw['id']);
  if (!Number.isFinite(id)) {
    return null;
  }

  const meta: MediaAssetMetadata = {
    id,
    name: typeof raw['name'] === 'string' ? raw['name'] : String(id),
    url: typeof raw['url'] === 'string' ? raw['url'] : '',
  };

  if (typeof raw['mime'] === 'string') {
    meta.mime = raw['mime'];
  }
  if (raw['width'] !== undefined) {
    meta.width = typeof raw['width'] === 'number' || raw['width'] === null ? raw['width'] : null;
  }
  if (raw['height'] !== undefined) {
    meta.height = typeof raw['height'] === 'number' || raw['height'] === null ? raw['height'] : null;
  }
  if (raw['formats'] !== undefined) {
    meta.formats = isPlainObject(raw['formats']) ? deepClone(raw['formats']) : null;
  }
  if (raw['alternativeText'] !== undefined) {
    meta.alternativeText =
      typeof raw['alternativeText'] === 'string' || raw['alternativeText'] === null
        ? raw['alternativeText']
        : null;
  }
  if (raw['caption'] !== undefined) {
    meta.caption =
      typeof raw['caption'] === 'string' || raw['caption'] === null ? raw['caption'] : null;
  }

  return meta;
}
