import {
  applyExternalRefsToData,
  applyOriginGuard,
  deepClone,
  type ClipboardItemV1,
  type ExternalMediaRef,
  type ExternalRef,
  type ExternalRelationRef,
  type MediaAssetMetadata,
  type RelationTargetRefItem,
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

export function formatV4RelationRef(ref: ExternalRelationRef): V4NormalizedRelation[] {
  const isToMany = ref.relationType === 'oneToMany' || ref.relationType === 'manyToMany';
  const validItems = ref.items.filter(
    (item): item is RelationTargetRefItem & { id: number } =>
      typeof item.id === 'number' && Number.isFinite(item.id),
  );
  const effectiveItems = isToMany ? validItems : validItems.slice(0, 1);
  const fractionalKeys = generateV4FractionalKeys(effectiveItems.length);
  const mainFieldName = ref.mainFieldName;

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

export interface HydrateV4ExternalRefsOptions {
  data: Record<string, unknown>;
  resolvedRefs: ExternalRef[];
}

export function hydrateV4ExternalRefs(
  options: HydrateV4ExternalRefsOptions,
): Record<string, unknown> {
  const { data, resolvedRefs } = options;
  if (resolvedRefs.length === 0) {
    return data;
  }

  return applyExternalRefsToData(data, resolvedRefs, {
    formatMedia: (ref) => formatV4MediaRef(ref),
    formatRelation: (ref) => formatV4RelationRef(ref),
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
