import {
  DEFAULT_MAX_DEPTH,
  type ClipboardItemV1,
  type ComponentSchema,
  type ContentTypeSchema,
  type CopierWarning,
  type DocumentStatus,
  type ExternalMediaRef,
  type ExternalRef,
  type ExternalRelationRef,
  type MediaAssetMetadata,
  type RelationTargetRefItem,
  type RelationType,
  type SchemaRegistry,
  type SlotKind,
  type StrapiMajor,
} from './types';

export interface SanitizeComponentOptions {
  registry: SchemaRegistry;
  componentUid: string;
  rawComponent: Record<string, unknown>;
  strapiMajor: StrapiMajor;
  sourceOrigin: string;
  sourceModelUid: string;
  sourceSlot: string;
  sourceSlotKind: SlotKind;
  sourceLocale: string | null;
  sourceStatus?: DocumentStatus;
  maxDepth?: number;
  clipId?: string;
  copiedAt?: string;
}

export interface SanitizeComponentResult {
  item: ClipboardItemV1;
  warnings: CopierWarning[];
}

export interface ComponentPickerSummary {
  componentUid: string;
  displayName: string;
  previewLabel: string;
  counts: {
    nested: number;
    media: number;
    relations: number;
  };
}

const VALID_RELATION_TYPES = new Set<RelationType>([
  'oneToOne',
  'oneToMany',
  'manyToOne',
  'manyToMany',
]);

const PREFERRED_PREVIEW_KEYS = [
  'title',
  'heading',
  'metaTitle',
  'name',
  'label',
  'headline',
  'subtitle',
  'caption',
  'text',
  'slug',
];

function isRecord(value: unknown): value is Record<string, unknown> {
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

function generateClipId(): string {
  const globalCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (globalCrypto && typeof globalCrypto.randomUUID === 'function') {
    return globalCrypto.randomUUID();
  }
  return `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeRelationType(raw: string): RelationType {
  if (VALID_RELATION_TYPES.has(raw as RelationType)) {
    return raw as RelationType;
  }
  return 'oneToOne';
}

function isToManyRelation(relationType: RelationType): boolean {
  return relationType === 'oneToMany' || relationType === 'manyToMany';
}

function unwrapRawEntity(raw: unknown): Record<string, unknown> | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (isRecord(raw['attributes'])) {
    return {
      ...(raw['id'] !== undefined ? { id: raw['id'] } : {}),
      ...(raw['documentId'] !== undefined ? { documentId: raw['documentId'] } : {}),
      ...raw['attributes'],
    };
  }
  return raw;
}

function unwrapRawList(raw: unknown): Record<string, unknown>[] {
  if (raw === null || raw === undefined) {
    return [];
  }
  const candidate = isRecord(raw) && 'data' in raw ? raw['data'] : raw;
  if (Array.isArray(candidate)) {
    const out: Record<string, unknown>[] = [];
    for (const entry of candidate) {
      const unwrapped = unwrapRawEntity(entry);
      if (unwrapped) {
        out.push(unwrapped);
      }
    }
    return out;
  }
  const single = unwrapRawEntity(candidate);
  return single ? [single] : [];
}

function extractMediaMetadata(raw: Record<string, unknown>): MediaAssetMetadata | null {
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
    meta.formats = isRecord(raw['formats']) ? deepClone(raw['formats']) : null;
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

function resolveTargetMainFieldName(targetSchema: ContentTypeSchema | undefined): string | undefined {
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

function extractRelationTargetItem(
  raw: Record<string, unknown>,
  mainFieldName: string | undefined,
): RelationTargetRefItem | null {
  const hasId = typeof raw['id'] === 'number' && Number.isFinite(raw['id']);
  const hasDocumentId = typeof raw['documentId'] === 'string' && raw['documentId'].length > 0;
  if (!hasId && !hasDocumentId) {
    return null;
  }

  const item: RelationTargetRefItem = {};
  if (hasId) {
    item.id = raw['id'] as number;
  }
  if (hasDocumentId) {
    item.documentId = raw['documentId'] as string;
  }

  const mainValue =
    (mainFieldName && raw[mainFieldName] !== undefined ? raw[mainFieldName] : undefined) ??
    raw['mainField'] ??
    raw['title'] ??
    raw['name'] ??
    raw['slug'] ??
    raw['label'];
  if (typeof mainValue === 'string' && mainValue.length > 0) {
    item.mainField = mainValue;
  }

  if (raw['publishedAt'] !== undefined) {
    item.publishedAt =
      typeof raw['publishedAt'] === 'string' || raw['publishedAt'] === null
        ? raw['publishedAt']
        : null;
  }
  if (raw['locale'] !== undefined) {
    item.locale =
      typeof raw['locale'] === 'string' || raw['locale'] === null ? raw['locale'] : null;
  }

  return item;
}

function stripHtmlAndTrim(raw: string): string {
  const withoutTags = raw.replace(/<[^>]*>/g, ' ');
  const normalized = withoutTags.replace(/\s+/g, ' ').trim();
  if (normalized.length <= 80) {
    return normalized;
  }
  return `${normalized.slice(0, 77)}...`;
}

function derivePreviewLabel(
  schema: ComponentSchema | undefined,
  sanitizedData: Record<string, unknown>,
  componentUid: string,
): string {
  // 1. Check preferred display keys first
  for (const key of PREFERRED_PREVIEW_KEYS) {
    const val = sanitizedData[key];
    if (typeof val === 'string') {
      const cleaned = stripHtmlAndTrim(val);
      if (cleaned.length > 0) {
        return cleaned;
      }
    }
  }

  // 2. Check remaining string/text/richtext/uid attributes in schema order
  if (schema) {
    for (const [attrName, attr] of Object.entries(schema.attributes)) {
      if (
        attr.type === 'string' ||
        attr.type === 'text' ||
        attr.type === 'richtext' ||
        attr.type === 'uid' ||
        attr.type === 'email'
      ) {
        const val = sanitizedData[attrName];
        if (typeof val === 'string') {
          const cleaned = stripHtmlAndTrim(val);
          if (cleaned.length > 0) {
            return cleaned;
          }
        }
      }
    }
  }

  // 3. Fall back to displayName or componentUid
  return schema?.info?.displayName ?? componentUid;
}

interface WalkContext {
  registry: SchemaRegistry;
  maxDepth: number;
  externalRefs: ExternalRef[];
  warnings: CopierWarning[];
  counts: {
    nested: number;
    media: number;
    relations: number;
  };
}

function joinPath(prefix: string, segment: string): string {
  return prefix ? `${prefix}.${segment}` : segment;
}

function sanitizeComponentTree(
  ctx: WalkContext,
  componentUid: string,
  rawObj: Record<string, unknown>,
  depth: number,
  ancestors: ReadonlySet<string>,
  pathPrefix: string,
): Record<string, unknown> {
  const schema = ctx.registry.components[componentUid];
  const nextAncestors = new Set(ancestors);
  nextAncestors.add(componentUid);

  const sanitized: Record<string, unknown> = {};

  if (!schema) {
    for (const [key, val] of Object.entries(rawObj)) {
      if (key === 'id' || key === 'documentId' || key === '__component' || key === '__temp_key__') {
        continue;
      }
      sanitized[key] = deepClone(val);
    }
    return sanitized;
  }

  for (const [attrName, attr] of Object.entries(schema.attributes)) {
    const attrPath = joinPath(pathPrefix, attrName);
    const hasOwn = Object.prototype.hasOwnProperty.call(rawObj, attrName);
    const rawVal = rawObj[attrName];

    // Strip password and private: true fields
    if (attr.type === 'password' || attr.private === true) {
      if (hasOwn && rawVal !== undefined && rawVal !== null) {
        ctx.warnings.push({
          code: 'STRIPPED_SENSITIVE_FIELD',
          message: `Sensitive ${attr.type === 'password' ? 'password' : 'private'} field "${attrPath}" was stripped from the copied snapshot.`,
          path: attrPath,
          field: attrName,
        });
      }
      continue;
    }

    if (attr.type === 'media') {
      const multiple = attr.multiple === true;
      sanitized[attrName] = multiple ? [] : null;
      const rawItems = unwrapRawList(rawVal);
      const metadata: MediaAssetMetadata[] = [];
      const ids: number[] = [];
      for (const mediaRaw of rawItems) {
        const meta = extractMediaMetadata(mediaRaw);
        if (meta) {
          ids.push(meta.id);
          metadata.push(meta);
        }
      }
      if (ids.length > 0) {
        ctx.counts.media += ids.length;
        const ref: ExternalMediaRef = {
          kind: 'media',
          path: attrPath,
          multiple,
          ids,
          metadata,
        };
        ctx.externalRefs.push(ref);
      }
      continue;
    }

    if (attr.type === 'relation') {
      const relationType = normalizeRelationType(attr.relation);
      const toMany = isToManyRelation(relationType);
      sanitized[attrName] = toMany ? [] : null;

      if (!attr.target) {
        continue;
      }

      const targetSchema = ctx.registry.contentTypes[attr.target];
      const mainFieldName = resolveTargetMainFieldName(targetSchema);
      const isLocalizedTarget = targetSchema?.pluginOptions?.i18n?.localized === true;
      const rawItems = unwrapRawList(rawVal);
      const items: RelationTargetRefItem[] = [];
      for (const relRaw of rawItems) {
        const refItem = extractRelationTargetItem(relRaw, mainFieldName);
        if (refItem) {
          items.push(refItem);
        }
      }

      if (items.length > 0) {
        ctx.counts.relations += items.length;
        const ref: ExternalRelationRef = {
          kind: 'relation',
          path: attrPath,
          targetUid: attr.target,
          relationType,
          isLocalizedTarget,
          items,
        };
        ctx.externalRefs.push(ref);
      }
      continue;
    }

    if (attr.type === 'component') {
      const repeatable = attr.repeatable === true;
      if (rawVal === null || rawVal === undefined) {
        sanitized[attrName] = repeatable ? [] : null;
        continue;
      }

      if (nextAncestors.has(attr.component)) {
        ctx.warnings.push({
          code: 'CYCLE_DETECTED',
          message: `Circular component reference detected at "${attrPath}" (${attr.component}); nested subtree omitted.`,
          path: attrPath,
          field: attrName,
          details: { componentUid: attr.component },
        });
        sanitized[attrName] = repeatable ? [] : null;
        continue;
      }

      if (depth >= ctx.maxDepth) {
        ctx.warnings.push({
          code: 'MAX_DEPTH_REACHED',
          message: `Maximum component nesting depth (${ctx.maxDepth}) reached at "${attrPath}".`,
          path: attrPath,
          field: attrName,
          details: { maxDepth: ctx.maxDepth, componentUid: attr.component },
        });
        sanitized[attrName] = repeatable ? [] : null;
        continue;
      }

      if (repeatable) {
        const list = Array.isArray(rawVal) ? rawVal : [];
        const sanitizedList: Record<string, unknown>[] = [];
        for (let i = 0; i < list.length; i += 1) {
          const entry = list[i];
          if (isRecord(entry)) {
            ctx.counts.nested += 1;
            sanitizedList.push(
              sanitizeComponentTree(
                ctx,
                attr.component,
                entry,
                depth + 1,
                nextAncestors,
                `${attrPath}[${i}]`,
              ),
            );
          }
        }
        sanitized[attrName] = sanitizedList;
      } else if (isRecord(rawVal)) {
        ctx.counts.nested += 1;
        sanitized[attrName] = sanitizeComponentTree(
          ctx,
          attr.component,
          rawVal,
          depth + 1,
          nextAncestors,
          attrPath,
        );
      } else {
        sanitized[attrName] = null;
      }
      continue;
    }

    // Scalar, richtext, blocks, json, date/time/datetime, enumeration, customField, etc.
    if (hasOwn && rawVal !== undefined) {
      sanitized[attrName] = deepClone(rawVal);
    }
  }

  return sanitized;
}

export function sanitizeComponentSnapshot(
  options: SanitizeComponentOptions,
): SanitizeComponentResult {
  const {
    registry,
    componentUid,
    rawComponent,
    strapiMajor,
    sourceOrigin,
    sourceModelUid,
    sourceSlot,
    sourceSlotKind,
    sourceLocale,
    sourceStatus,
    maxDepth = DEFAULT_MAX_DEPTH,
    clipId = generateClipId(),
    copiedAt = new Date().toISOString(),
  } = options;

  const ctx: WalkContext = {
    registry,
    maxDepth,
    externalRefs: [],
    warnings: [],
    counts: {
      nested: 0,
      media: 0,
      relations: 0,
    },
  };

  const data = sanitizeComponentTree(ctx, componentUid, rawComponent, 0, new Set<string>(), '');
  const schema = registry.components[componentUid];
  const previewLabel = derivePreviewLabel(schema, data, componentUid);

  const item: ClipboardItemV1 = {
    schemaVersion: 1,
    clipId,
    copiedAt,
    strapiMajor,
    sourceOrigin,
    sourceModelUid,
    sourceSlot,
    sourceSlotKind,
    sourceLocale,
    ...(sourceStatus !== undefined ? { sourceStatus } : {}),
    componentUid,
    previewLabel,
    counts: ctx.counts,
    data,
    externalRefs: ctx.externalRefs,
  };

  return {
    item,
    warnings: ctx.warnings,
  };
}

export function summarizeComponentForPicker(
  registry: SchemaRegistry,
  componentUid: string,
  rawComponent: Record<string, unknown>,
): ComponentPickerSummary {
  const ctx: WalkContext = {
    registry,
    maxDepth: DEFAULT_MAX_DEPTH,
    externalRefs: [],
    warnings: [],
    counts: {
      nested: 0,
      media: 0,
      relations: 0,
    },
  };
  const data = sanitizeComponentTree(ctx, componentUid, rawComponent, 0, new Set<string>(), '');
  const schema = registry.components[componentUid];
  return {
    componentUid,
    displayName: schema?.info?.displayName ?? componentUid,
    previewLabel: derivePreviewLabel(schema, data, componentUid),
    counts: ctx.counts,
  };
}
