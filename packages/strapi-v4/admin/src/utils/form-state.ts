import type {
  ComponentSchema,
  ExternalRef,
  SchemaRegistry,
  SlotKind,
} from '@strapi-plugin-component-copier/core';
import { hydrateV4ExternalRefs } from './external-refs';

const STRIPPED_METADATA_KEYS = new Set([
  'id',
  'documentId',
  '__component',
  '__temp_key__',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T;
  }
  const cloned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    cloned[k] = deepClone(v);
  }
  return cloned as T;
}

function extractMaxNumericKey(list: unknown): number {
  if (!Array.isArray(list)) {
    return -1;
  }
  let max = -1;
  for (const entry of list) {
    if (!isPlainObject(entry)) {
      continue;
    }
    for (const candidate of [entry['id'], entry['__temp_key__']]) {
      if (candidate === null || candidate === undefined || candidate === '') {
        continue;
      }
      const num = Number(candidate);
      if (Number.isFinite(num) && num > max) {
        max = num;
      }
    }
  }
  return max;
}

export function getNextV4TempKey(modifiedSlotValue: unknown, initialSlotValue: unknown): number {
  const maxModified = extractMaxNumericKey(modifiedSlotValue);
  const maxInitial = extractMaxNumericKey(initialSlotValue);
  return Math.max(maxModified, maxInitial) + 1;
}

export function formatTimeForV4(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parts = trimmed.split(':');
  if (parts.length === 2) {
    const hours = parts[0]!.padStart(2, '0');
    const minutes = parts[1]!.padStart(2, '0');
    return `${hours}:${minutes}:00`;
  }
  if (parts.length >= 3) {
    const hours = parts[0]!.padStart(2, '0');
    const minutes = parts[1]!.padStart(2, '0');
    const seconds = parts.slice(2).join(':');
    return `${hours}:${minutes}:${seconds}`;
  }
  return trimmed;
}

export function formatJsonForV4(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return JSON.stringify(value, null, 2);
}

function formatComponentNode(
  registry: SchemaRegistry,
  componentUid: string,
  rawData: Record<string, unknown>,
): Record<string, unknown> {
  const schema: ComponentSchema | undefined = registry.components[componentUid];
  const out: Record<string, unknown> = {};

  if (!schema) {
    for (const [key, val] of Object.entries(rawData)) {
      if (STRIPPED_METADATA_KEYS.has(key)) {
        continue;
      }
      out[key] = deepClone(val);
    }
    return out;
  }

  for (const [attrName, attr] of Object.entries(schema.attributes)) {
    if (attr.type === 'password' || attr.private === true) {
      continue;
    }

    const hasOwn = Object.prototype.hasOwnProperty.call(rawData, attrName);
    const val = rawData[attrName];

    if (attr.type === 'relation') {
      // Strapi v4 cleanData requires ALL relation fields (toOne & toMany) to be an array in modifiedData
      out[attrName] = Array.isArray(val) ? deepClone(val) : [];
      continue;
    }

    if (attr.type === 'media') {
      if (attr.multiple) {
        out[attrName] = Array.isArray(val) ? deepClone(val) : [];
      } else {
        out[attrName] = isPlainObject(val) ? deepClone(val) : null;
      }
      continue;
    }

    if (attr.type === 'json') {
      if (hasOwn) {
        out[attrName] = formatJsonForV4(val);
      }
      continue;
    }

    if (attr.type === 'time') {
      if (hasOwn) {
        out[attrName] = formatTimeForV4(val);
      }
      continue;
    }

    if (attr.type === 'component') {
      if (val === null || val === undefined) {
        out[attrName] = attr.repeatable ? [] : null;
        continue;
      }
      if (attr.repeatable) {
        const list = Array.isArray(val) ? val : [];
        const formattedList: Record<string, unknown>[] = [];
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          if (isPlainObject(item)) {
            formattedList.push({
              __temp_key__: i,
              ...formatComponentNode(registry, attr.component, item),
            });
          }
        }
        out[attrName] = formattedList;
      } else if (isPlainObject(val)) {
        out[attrName] = formatComponentNode(registry, attr.component, val);
      } else {
        out[attrName] = null;
      }
      continue;
    }

    if (hasOwn && val !== undefined) {
      out[attrName] = deepClone(val);
    }
  }

  return out;
}

export interface FormatComponentForV4FormOptions {
  registry: SchemaRegistry;
  componentUid: string;
  slotKind: SlotKind;
  data: Record<string, unknown>;
  resolvedRefs?: ExternalRef[];
  componentMetadatas?: Record<string, Record<string, unknown>>;
  modifiedSlotValue: unknown;
  initialSlotValue: unknown;
}

export function formatComponentForV4Form(
  options: FormatComponentForV4FormOptions,
): Record<string, unknown> {
  const {
    registry,
    componentUid,
    slotKind,
    data,
    resolvedRefs = [],
    componentMetadatas,
    modifiedSlotValue,
    initialSlotValue,
  } = options;

  const formattedBody = formatComponentNode(registry, componentUid, data);
  const hydratedBody =
    resolvedRefs.length > 0
      ? hydrateV4ExternalRefs({
          data: formattedBody,
          componentUid,
          registry,
          resolvedRefs,
          componentMetadatas,
        })
      : formattedBody;

  if (slotKind === 'dynamiczone' || slotKind === 'repeatable') {
    const nextTempKey = getNextV4TempKey(modifiedSlotValue, initialSlotValue);
    return {
      __temp_key__: nextTempKey,
      ...hydratedBody,
    };
  }

  return hydratedBody;
}
