import {
  applyExternalRefsToData,
  type ExternalMediaRef,
  type ExternalRef,
  type ExternalRelationRef,
  type SchemaRegistry,
  type SlotKind,
} from '@strapi-plugin-component-copier/core';
import { generateNKeysBetween } from 'fractional-indexing';

export interface FormatV5ComponentOptions {
  registry: SchemaRegistry;
  componentUid: string;
  slotKind: SlotKind;
  data: Record<string, unknown>;
  resolvedRefs: ExternalRef[];
  currentSlotValue: unknown;
  targetMainFields?: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => deepClone(entry)) as unknown as T;
  }
  const copy: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    copy[key] = deepClone(val);
  }
  return copy as T;
}

/**
 * Generates a unique fractional-indexing key strictly after all existing keys
 * in a Strapi v5 Content Manager Dynamic Zone or Repeatable Component array.
 */
export function generateNextV5TempKey(existingList: unknown): string {
  const existingKeys = new Set<string>();
  if (Array.isArray(existingList)) {
    for (const item of existingList) {
      if (isRecord(item) && typeof item['__temp_key__'] === 'string' && item['__temp_key__'].length > 0) {
        existingKeys.add(item['__temp_key__']);
      }
    }
  }

  let lowerBound: string | null =
    existingKeys.size > 0 ? (Array.from(existingKeys).sort().pop() ?? null) : null;
  let nextKey = '';
  do {
    const [candidate] = generateNKeysBetween(lowerBound, null, 1);
    nextKey = candidate ?? 'a0';
    if (existingKeys.has(nextKey)) {
      lowerBound = nextKey;
    }
  } while (existingKeys.has(nextKey));

  return nextKey;
}

function resolveMainFieldName(
  targetUid: string,
  registry: SchemaRegistry,
  targetMainFields?: Record<string, string>,
): string | undefined {
  if (targetMainFields && typeof targetMainFields[targetUid] === 'string' && targetMainFields[targetUid].length > 0) {
    return targetMainFields[targetUid];
  }
  const targetSchema = registry.contentTypes[targetUid];
  if (!targetSchema) {
    return undefined;
  }
  if (targetSchema.mainField) {
    return targetSchema.mainField;
  }
  for (const [attrName, attr] of Object.entries(targetSchema.attributes)) {
    if ((attr.type === 'string' || attr.type === 'uid') && !attr.private) {
      return attrName;
    }
  }
  return undefined;
}

function sanitizeMediaObjectForV5(item: Record<string, unknown>): Record<string, unknown> {
  const cloned = deepClone(item);
  delete cloned['documentId'];
  if (typeof cloned['id'] !== 'number') {
    const parsedId = Number(cloned['id']);
    if (Number.isFinite(parsedId)) {
      cloned['id'] = parsedId;
    }
  }
  return cloned;
}

function formatMediaForV5(ref: ExternalMediaRef): unknown {
  if (ref.multiple) {
    return ref.metadata.map((item) =>
      sanitizeMediaObjectForV5(item as unknown as Record<string, unknown>),
    );
  }
  return ref.metadata[0]
    ? sanitizeMediaObjectForV5(ref.metadata[0] as unknown as Record<string, unknown>)
    : null;
}

function formatRelationForV5(
  ref: ExternalRelationRef,
  registry: SchemaRegistry,
  targetMainFields?: Record<string, string>,
): {
  connect: Array<Record<string, unknown>>;
  disconnect: never[];
} {
  const isToOne = ref.relationType === 'oneToOne' || ref.relationType === 'manyToOne';
  const items = isToOne ? ref.items.slice(0, 1) : ref.items;
  if (items.length === 0) {
    return { connect: [], disconnect: [] };
  }

  const mainFieldName = resolveMainFieldName(ref.targetUid, registry, targetMainFields);
  const keys = generateNKeysBetween(null, null, items.length);
  const connect = items.map((item, idx) => {
    const locale = item.locale ?? null;
    const label =
      item.mainField ?? item.documentId ?? (item.id !== undefined ? String(item.id) : '');
    const status = item.publishedAt ? 'published' : 'draft';
    const localeQuery = locale ? `?plugins[i18n][locale]=${encodeURIComponent(locale)}` : '';
    const href = item.documentId
      ? `../collection-types/${ref.targetUid}/${item.documentId}${localeQuery}`
      : undefined;

    return {
      ...(item.id !== undefined ? { id: item.id } : {}),
      ...(item.documentId !== undefined ? { documentId: item.documentId } : {}),
      locale,
      status,
      ...(mainFieldName && item.mainField !== undefined
        ? { [mainFieldName]: item.mainField }
        : item.mainField !== undefined
          ? { mainField: item.mainField }
          : {}),
      label,
      ...(href ? { href } : {}),
      apiData: {
        ...(item.id !== undefined ? { id: item.id } : {}),
        ...(item.documentId !== undefined ? { documentId: item.documentId } : {}),
        locale,
      },
      __temp_key__: keys[idx] ?? `a${idx}`,
    };
  });

  return { connect, disconnect: [] };
}

function prepareV5ComponentTree(
  registry: SchemaRegistry,
  componentUid: string,
  rawObj: Record<string, unknown>,
): Record<string, unknown> {
  const schema = registry.components[componentUid];
  const out: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(rawObj)) {
    if (key === 'id' || key === 'documentId' || key === '__temp_key__' || key === '__component') {
      continue;
    }

    const attr = schema?.attributes[key];
    if (!attr) {
      out[key] = deepClone(val);
      continue;
    }

    if (attr.type === 'component') {
      if (attr.repeatable) {
        const list = Array.isArray(val) ? val : [];
        const validItems = list.filter((entry): entry is Record<string, unknown> => isRecord(entry));
        const nestedKeys = generateNKeysBetween(null, null, validItems.length);
        out[key] = validItems.map((entry, idx) => ({
          ...prepareV5ComponentTree(registry, attr.component, entry),
          __temp_key__: nestedKeys[idx] ?? `a${idx}`,
        }));
      } else if (isRecord(val)) {
        out[key] = prepareV5ComponentTree(registry, attr.component, val);
      } else {
        out[key] = null;
      }
      continue;
    }

    if (attr.type === 'relation') {
      if (isRecord(val) && Array.isArray(val['connect']) && Array.isArray(val['disconnect'])) {
        out[key] = deepClone(val);
      } else {
        out[key] = { connect: [], disconnect: [] };
      }
      continue;
    }

    if (attr.type === 'media') {
      if (attr.multiple) {
        out[key] = Array.isArray(val) ? deepClone(val) : [];
      } else {
        out[key] = isRecord(val) ? deepClone(val) : null;
      }
      continue;
    }

    // Scalars, blocks, richtext, json, boolean (null preserved), date/time, enumeration, customField
    out[key] = deepClone(val);
  }

  return out;
}

export function formatComponentForV5FormState(
  options: FormatV5ComponentOptions,
): Record<string, unknown> {
  const { registry, componentUid, slotKind, data, resolvedRefs, currentSlotValue, targetMainFields } =
    options;

  const withRefs = applyExternalRefsToData(data, resolvedRefs, {
    formatMedia: formatMediaForV5,
    formatRelation: (ref) => formatRelationForV5(ref, registry, targetMainFields),
  });

  const prepared = prepareV5ComponentTree(registry, componentUid, withRefs);

  if (slotKind === 'dynamiczone' || slotKind === 'repeatable') {
    prepared['__temp_key__'] = generateNextV5TempKey(currentSlotValue);
  }

  return prepared;
}
