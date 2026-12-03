import {
  applyExternalRefsToData,
  applyOriginGuard,
  type ClipboardItemV1,
  type ExternalMediaRef,
  type ExternalRef,
  type ExternalRelationRef,
  type MediaAssetMetadata,
  type RelationTargetRefItem,
  type SchemaRegistry,
} from '@strapi-plugin-component-copier/core';

const BASE_62_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export interface V4NormalizedRelation {
  id: number;
  mainField: string | number;
  href: string;
  publicationState: 'published' | 'draft' | false;
  publishedAt?: string | null;
  locale?: string | null;
  __temp_key__: string;
  [mainFieldName: string]: unknown;
}

export interface CrossOriginPreviewInfo {
  isCrossOrigin: boolean;
  sourceOrigin: string;
  currentOrigin: string;
  strippedMediaCount: number;
  strippedRelationCount: number;
}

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

function incrementFractionalInteger(intPart: string): string {
  const head = intPart[0]!;
  const digits = intPart.slice(1).split('');
  let carry = true;

  for (let i = digits.length - 1; carry && i >= 0; i -= 1) {
    const idx = BASE_62_DIGITS.indexOf(digits[i]!) + 1;
    if (idx === BASE_62_DIGITS.length) {
      digits[i] = '0';
    } else {
      digits[i] = BASE_62_DIGITS[idx]!;
      carry = false;
    }
  }

  if (carry) {
    if (head === 'Z') {
      return 'a0';
    }
    const nextHead = String.fromCharCode(head.charCodeAt(0) + 1);
    digits.push('0');
    return nextHead + digits.join('');
  }

  return head + digits.join('');
}

/**
 * Generates strictly lexicographically ordered base-62 keys matching
 * Rocicorp `fractional-indexing` (`generateNKeysBetween(null, null, count)`),
 * compatible with Strapi v4's `RelationInputDataManager`.
 */
export function generateV4FractionalKeys(count: number): string[] {
  if (count <= 0) {
    return [];
  }
  const keys: string[] = [];
  let current = 'a0';
  for (let i = 0; i < count; i += 1) {
    keys.push(current);
    current = incrementFractionalInteger(current);
  }
  return keys;
}

function resolvePublicationState(item: RelationTargetRefItem): 'published' | 'draft' | false {
  if (item.publishedAt === undefined) {
    return false;
  }
  if (typeof item.publishedAt === 'string' && item.publishedAt.length > 0) {
    return 'published';
  }
  return 'draft';
}

export function formatV4MediaRef(
  ref: ExternalMediaRef,
): MediaAssetMetadata | MediaAssetMetadata[] | null {
  const items = ref.metadata.map((m) => deepClone(m));
  if (ref.multiple) {
    return items;
  }
  return items[0] ?? null;
}

export function formatV4RelationRef(
  ref: ExternalRelationRef,
  mainFieldName?: string,
): V4NormalizedRelation[] {
  const isToMany = ref.relationType === 'oneToMany' || ref.relationType === 'manyToMany';
  const validItems = ref.items.filter(
    (item): item is RelationTargetRefItem & { id: number } =>
      typeof item.id === 'number' && Number.isFinite(item.id),
  );
  const effectiveItems = isToMany ? validItems : validItems.slice(0, 1);
  const fractionalKeys = generateV4FractionalKeys(effectiveItems.length);

  return effectiveItems.map((item, idx) => {
    const displayValue: string | number =
      typeof item.mainField === 'string' && item.mainField.length > 0 ? item.mainField : item.id;

    const normalized: V4NormalizedRelation = {
      id: item.id,
      mainField: displayValue,
      href: `/content-manager/collection-types/${ref.targetUid}/${item.id}`,
      publicationState: resolvePublicationState(item),
      __temp_key__: fractionalKeys[idx]!,
    };

    if (mainFieldName && mainFieldName !== 'id' && mainFieldName !== 'mainField') {
      normalized[mainFieldName] = displayValue;
    }

    if (item.publishedAt !== undefined) {
      normalized.publishedAt = item.publishedAt;
    }

    if (item.locale !== undefined) {
      normalized.locale = item.locale;
    }

    return normalized;
  });
}

function resolveRelationMainFieldName(
  registry: SchemaRegistry,
  rootComponentUid: string,
  ref: ExternalRelationRef,
  componentMetadatas?: Record<string, Record<string, unknown>>,
): string | undefined {
  const segments = ref.path.split('.').map((seg) => seg.replace(/\[\d+\]$/, ''));
  let currentCompUid = rootComponentUid;
  const leafAttr = segments[segments.length - 1];

  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    if (!seg) {
      break;
    }
    const compSchema = registry.components[currentCompUid];
    const attr = compSchema?.attributes[seg];
    if (!attr || attr.type !== 'component') {
      break;
    }
    currentCompUid = attr.component;
  }

  if (leafAttr && componentMetadatas) {
    const compMeta = componentMetadatas[currentCompUid];
    const attrMeta = isPlainObject(compMeta?.[leafAttr])
      ? (compMeta![leafAttr] as Record<string, unknown>)
      : undefined;
    const editMeta = isPlainObject(attrMeta?.['edit'])
      ? (attrMeta!['edit'] as Record<string, unknown>)
      : undefined;
    const listMeta = isPlainObject(attrMeta?.['list'])
      ? (attrMeta!['list'] as Record<string, unknown>)
      : undefined;
    const mainFieldObj = isPlainObject(editMeta?.['mainField'])
      ? (editMeta!['mainField'] as Record<string, unknown>)
      : isPlainObject(listMeta?.['mainField'])
        ? (listMeta!['mainField'] as Record<string, unknown>)
        : undefined;
    if (typeof mainFieldObj?.['name'] === 'string' && mainFieldObj['name'].length > 0) {
      return mainFieldObj['name'];
    }
  }

  return registry.contentTypes[ref.targetUid]?.mainField;
}

export function extractComponentMetadatas(
  components: Record<string, { metadatas?: Record<string, unknown> }> | undefined,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [uid, comp] of Object.entries(components ?? {})) {
    if (isPlainObject(comp?.metadatas)) {
      out[uid] = comp.metadatas;
    }
  }
  return out;
}

export interface HydrateV4ExternalRefsOptions {
  data: Record<string, unknown>;
  componentUid: string;
  registry: SchemaRegistry;
  resolvedRefs: ExternalRef[];
  componentMetadatas?: Record<string, Record<string, unknown>>;
}

export function hydrateV4ExternalRefs(
  options: HydrateV4ExternalRefsOptions,
): Record<string, unknown> {
  const { data, componentUid, registry, resolvedRefs, componentMetadatas } = options;
  if (resolvedRefs.length === 0) {
    return data;
  }

  return applyExternalRefsToData(data, resolvedRefs, {
    formatMedia: (ref) => formatV4MediaRef(ref),
    formatRelation: (ref) =>
      formatV4RelationRef(
        ref,
        resolveRelationMainFieldName(registry, componentUid, ref, componentMetadatas),
      ),
  });
}

export function getCrossOriginPreviewInfo(
  clip: ClipboardItemV1 | null,
  currentOrigin: string,
): CrossOriginPreviewInfo | null {
  if (!clip) {
    return null;
  }
  const guard = applyOriginGuard({
    item: clip,
    currentOrigin,
  });
  if (!guard.isCrossOrigin) {
    return null;
  }
  return {
    isCrossOrigin: true,
    sourceOrigin: clip.sourceOrigin,
    currentOrigin,
    strippedMediaCount: guard.strippedMediaCount,
    strippedRelationCount: guard.strippedRelationCount,
  };
}
