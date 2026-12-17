import {
  DEFAULT_MAX_DEPTH,
  getComponentSlots,
  type AttributeSchema,
  type ClipboardItemV1,
  type ContentTypeSchema,
  type CopierWarning,
  type ExternalRef,
  type SchemaRegistry,
  type SlotKind,
} from './types';
import { deepClone, isPlainObject } from './utils';

export type SlotBlockedReason =
  | 'SLOT_NOT_FOUND'
  | 'INCOMPATIBLE_COMPONENT'
  | 'MAX_LIMIT_REACHED';

export interface SlotCompatibilityResult {
  slotName: string;
  slotKind: SlotKind | null;
  compatible: boolean;
  blockedReason?: SlotBlockedReason;
  message?: string;
  currentCount: number;
  max?: number;
  requiresOverwriteConfirmation: boolean;
}

export interface CheckSlotCompatibilityOptions {
  targetSchema: ContentTypeSchema;
  slotName: string;
  componentUid: string;
  currentSlotValue?: unknown;
}

export interface FindCompatibleSlotsOptions {
  targetSchema: ContentTypeSchema;
  componentUid: string;
  currentSlotValues?: Record<string, unknown>;
}

export interface ReconcileSchemaDriftOptions {
  registry: SchemaRegistry;
  componentUid: string;
  data: Record<string, unknown>;
  externalRefs: ExternalRef[];
  maxDepth?: number;
}

export interface SchemaDriftResult {
  data: Record<string, unknown>;
  externalRefs: ExternalRef[];
  warnings: CopierWarning[];
  skippedFields: string[];
}

export type ClipCompatibilityStatus = 'compatible' | 'max_limit' | 'incompatible';

export interface ClipCompatibilitySummary {
  status: ClipCompatibilityStatus;
  slots: SlotCompatibilityResult[];
}

export interface SummarizeHistoryCompatibilityOptions {
  history: readonly Pick<ClipboardItemV1, 'clipId' | 'componentUid'>[];
  targetSchema: ContentTypeSchema;
  currentSlotValues?: Record<string, unknown>;
}

export interface PreviewSchemaDriftOptions {
  clip: Pick<ClipboardItemV1, 'componentUid' | 'data' | 'externalRefs'> | null;
  registry: SchemaRegistry;
  compatibleSlots: readonly SlotCompatibilityResult[];
  selectedTargetSlot?: string | null;
  maxDepth?: number;
}

function joinPath(prefix: string, segment: string): string {
  return prefix ? `${prefix}.${segment}` : segment;
}

function isToManyRelationString(relation: string): boolean {
  return relation === 'oneToMany' || relation === 'manyToMany';
}

function deleteAtPath(root: Record<string, unknown>, path: string): void {
  const segments = path.split('.');
  let cursor: unknown = root;

  for (let i = 0; i < segments.length; i += 1) {
    const rawSeg = segments[i];
    if (!rawSeg || !isPlainObject(cursor)) {
      return;
    }

    const match = /^([^[]+)\[(\d+)\]$/.exec(rawSeg);
    const key = match ? match[1]! : rawSeg;
    const index = match ? Number(match[2]) : undefined;

    if (i === segments.length - 1) {
      if (index === undefined) {
        delete cursor[key];
      }
      return;
    }

    const next = cursor[key];
    if (index !== undefined) {
      if (!Array.isArray(next)) {
        return;
      }
      cursor = next[index];
    } else {
      cursor = next;
    }
  }
}

function hasWarningAtPath(
  warnings: readonly CopierWarning[],
  code: CopierWarning['code'],
  path: string,
): boolean {
  return warnings.some((w) => w.code === code && w.path === path);
}

export function checkSlotCompatibility(
  options: CheckSlotCompatibilityOptions,
): SlotCompatibilityResult {
  const { targetSchema, slotName, componentUid, currentSlotValue } = options;
  const slots = getComponentSlots(targetSchema);
  const slot = slots.find((s) => s.name === slotName);

  if (!slot) {
    return {
      slotName,
      slotKind: null,
      compatible: false,
      blockedReason: 'SLOT_NOT_FOUND',
      message: `Component Slot "${slotName}" does not exist on target model "${targetSchema.uid}".`,
      currentCount: 0,
      requiresOverwriteConfirmation: false,
    };
  }

  const currentCount =
    slot.kind === 'single'
      ? currentSlotValue !== null && currentSlotValue !== undefined
        ? 1
        : 0
      : Array.isArray(currentSlotValue)
        ? currentSlotValue.length
        : 0;

  if (!slot.componentUids.includes(componentUid)) {
    return {
      slotName: slot.name,
      slotKind: slot.kind,
      compatible: false,
      blockedReason: 'INCOMPATIBLE_COMPONENT',
      message: `Component "${componentUid}" is not allowed in Component Slot "${slot.name}" (allowed: ${slot.componentUids.join(', ')}).`,
      currentCount,
      max: slot.max,
      requiresOverwriteConfirmation: false,
    };
  }

  if (slot.kind !== 'single' && slot.max !== undefined && currentCount >= slot.max) {
    return {
      slotName: slot.name,
      slotKind: slot.kind,
      compatible: false,
      blockedReason: 'MAX_LIMIT_REACHED',
      message: `Component Slot "${slot.name}" has reached its maximum limit of ${slot.max} item(s).`,
      currentCount,
      max: slot.max,
      requiresOverwriteConfirmation: false,
    };
  }

  const requiresOverwriteConfirmation = slot.kind === 'single' && currentCount > 0;

  return {
    slotName: slot.name,
    slotKind: slot.kind,
    compatible: true,
    currentCount,
    max: slot.max,
    requiresOverwriteConfirmation,
  };
}

export function findCompatibleSlots(
  options: FindCompatibleSlotsOptions,
): SlotCompatibilityResult[] {
  const { targetSchema, componentUid, currentSlotValues = {} } = options;
  const slots = getComponentSlots(targetSchema);

  return slots
    .filter((slot) => slot.componentUids.includes(componentUid))
    .map((slot) =>
      checkSlotCompatibility({
        targetSchema,
        slotName: slot.name,
        componentUid,
        currentSlotValue: currentSlotValues[slot.name],
      }),
    );
}

function isValueCompatibleWithAttribute(attr: AttributeSchema, value: unknown): boolean {
  if (value === null) {
    return true;
  }

  switch (attr.type) {
    case 'string':
    case 'text':
    case 'richtext':
    case 'email':
    case 'uid':
    case 'date':
    case 'time':
    case 'datetime':
      return typeof value === 'string';
    case 'timestamp':
      return typeof value === 'string' || typeof value === 'number';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'float':
    case 'decimal':
      return typeof value === 'number' && Number.isFinite(value);
    case 'biginteger':
      return typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value));
    case 'boolean':
      return typeof value === 'boolean';
    case 'enumeration':
      return typeof value === 'string' && attr.enum.includes(value);
    case 'blocks':
      return Array.isArray(value);
    case 'json':
    case 'customField':
      return true;
    case 'media':
      return attr.multiple ? Array.isArray(value) : value === null || isPlainObject(value);
    case 'relation':
      return isToManyRelationString(attr.relation)
        ? Array.isArray(value)
        : value === null || isPlainObject(value);
    case 'component':
      return attr.repeatable ? Array.isArray(value) : isPlainObject(value);
    case 'password':
    case 'dynamiczone':
      return false;
  }
}

function resolveAttributeAtPath(
  registry: SchemaRegistry,
  rootComponentUid: string,
  refPath: string,
): AttributeSchema | null {
  const segments = refPath.split('.').map((seg) => seg.replace(/\[\d+\]$/, ''));
  let currentUid = rootComponentUid;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg) {
      return null;
    }
    const schema = registry.components[currentUid];
    if (!schema) {
      return null;
    }
    const attr = schema.attributes[seg];
    if (!attr) {
      return null;
    }
    if (i === segments.length - 1) {
      return attr;
    }
    if (attr.type !== 'component') {
      return null;
    }
    currentUid = attr.component;
  }

  return null;
}

function reconcileComponentData(
  registry: SchemaRegistry,
  componentUid: string,
  rawData: Record<string, unknown>,
  depth: number,
  maxDepth: number,
  pathPrefix: string,
  warnings: CopierWarning[],
  skippedFields: string[],
): Record<string, unknown> {
  const schema = registry.components[componentUid];
  if (!schema) {
    return deepClone(rawData);
  }

  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(rawData)) {
    if (key === 'id' || key === 'documentId' || key === '__component' || key === '__temp_key__') {
      continue;
    }

    const fieldPath = joinPath(pathPrefix, key);
    const attr = schema.attributes[key];

    if (!attr) {
      skippedFields.push(fieldPath);
      warnings.push({
        code: 'SCHEMA_DRIFT_UNKNOWN_FIELD',
        message: `Field "${fieldPath}" does not exist in target component "${componentUid}" and was skipped.`,
        path: fieldPath,
        field: key,
      });
      continue;
    }

    if (attr.type === 'password' || attr.private === true) {
      skippedFields.push(fieldPath);
      warnings.push({
        code: 'STRIPPED_SENSITIVE_FIELD',
        message: `Sensitive field "${fieldPath}" was stripped during target reconciliation.`,
        path: fieldPath,
        field: key,
      });
      continue;
    }

    if (attr.type === 'component') {
      if (value === null) {
        out[key] = attr.repeatable ? [] : null;
        continue;
      }

      if (depth >= maxDepth) {
        warnings.push({
          code: 'MAX_DEPTH_REACHED',
          message: `Maximum nesting depth (${maxDepth}) reached at "${fieldPath}".`,
          path: fieldPath,
          field: key,
        });
        out[key] = attr.repeatable ? [] : null;
        continue;
      }

      if (attr.repeatable) {
        if (!Array.isArray(value)) {
          skippedFields.push(fieldPath);
          warnings.push({
            code: 'SCHEMA_DRIFT_TYPE_MISMATCH',
            message: `Field "${fieldPath}" expected a repeatable component list in target schema and was skipped.`,
            path: fieldPath,
            field: key,
          });
          continue;
        }
        const items: Record<string, unknown>[] = [];
        for (let i = 0; i < value.length; i += 1) {
          const entry = value[i];
          if (isPlainObject(entry)) {
            items.push(
              reconcileComponentData(
                registry,
                attr.component,
                entry,
                depth + 1,
                maxDepth,
                `${fieldPath}[${i}]`,
                warnings,
                skippedFields,
              ),
            );
          }
        }
        out[key] = items;
        continue;
      }

      if (!isPlainObject(value)) {
        skippedFields.push(fieldPath);
        warnings.push({
          code: 'SCHEMA_DRIFT_TYPE_MISMATCH',
          message: `Field "${fieldPath}" expected a single component object in target schema and was skipped.`,
          path: fieldPath,
          field: key,
        });
        continue;
      }

      out[key] = reconcileComponentData(
        registry,
        attr.component,
        value,
        depth + 1,
        maxDepth,
        fieldPath,
        warnings,
        skippedFields,
      );
      continue;
    }

    if (!isValueCompatibleWithAttribute(attr, value)) {
      skippedFields.push(fieldPath);
      warnings.push({
        code: 'SCHEMA_DRIFT_TYPE_MISMATCH',
        message: `Field "${fieldPath}" value is incompatible with target type "${attr.type}" and was skipped.`,
        path: fieldPath,
        field: key,
      });
      continue;
    }

    out[key] = deepClone(value);
  }

  return out;
}

export function reconcileSchemaDrift(options: ReconcileSchemaDriftOptions): SchemaDriftResult {
  const {
    registry,
    componentUid,
    data,
    externalRefs,
    maxDepth = DEFAULT_MAX_DEPTH,
  } = options;

  const warnings: CopierWarning[] = [];
  const skippedFields: string[] = [];

  const reconciledData = reconcileComponentData(
    registry,
    componentUid,
    data,
    0,
    maxDepth,
    '',
    warnings,
    skippedFields,
  );

  const keptRefs: ExternalRef[] = [];

  for (const ref of externalRefs) {
    const targetAttr = resolveAttributeAtPath(registry, componentUid, ref.path);

    if (!targetAttr) {
      if (!skippedFields.includes(ref.path)) {
        skippedFields.push(ref.path);
      }
      warnings.push({
        code: 'SCHEMA_DRIFT_UNKNOWN_FIELD',
        message: `External Reference field "${ref.path}" does not exist in target schema and was skipped.`,
        path: ref.path,
      });
      continue;
    }

    if (targetAttr.private === true) {
      if (!skippedFields.includes(ref.path)) {
        skippedFields.push(ref.path);
      }
      warnings.push({
        code: 'STRIPPED_SENSITIVE_FIELD',
        message: `Private External Reference field "${ref.path}" was skipped.`,
        path: ref.path,
      });
      continue;
    }

    if (ref.kind === 'media') {
      if (targetAttr.type !== 'media' || Boolean(targetAttr.multiple) !== ref.multiple) {
        deleteAtPath(reconciledData, ref.path);
        if (!skippedFields.includes(ref.path)) {
          skippedFields.push(ref.path);
        }
        if (!hasWarningAtPath(warnings, 'SCHEMA_DRIFT_TYPE_MISMATCH', ref.path)) {
          warnings.push({
            code: 'SCHEMA_DRIFT_TYPE_MISMATCH',
            message: `Media Asset field "${ref.path}" does not match target attribute type "${targetAttr.type}" and was skipped.`,
            path: ref.path,
          });
        }
        continue;
      }
      keptRefs.push(deepClone(ref));
      continue;
    }

    // ref.kind === 'relation'
    const cardinalityMismatch =
      targetAttr.type === 'relation' &&
      isToManyRelationString(targetAttr.relation) !== isToManyRelationString(ref.relationType);

    if (targetAttr.type !== 'relation' || targetAttr.target !== ref.targetUid || cardinalityMismatch) {
      deleteAtPath(reconciledData, ref.path);
      if (!skippedFields.includes(ref.path)) {
        skippedFields.push(ref.path);
      }
      if (!hasWarningAtPath(warnings, 'SCHEMA_DRIFT_TYPE_MISMATCH', ref.path)) {
        warnings.push({
          code: 'SCHEMA_DRIFT_TYPE_MISMATCH',
          message: cardinalityMismatch
            ? `Relation Target field "${ref.path}" cardinality ("${ref.relationType}") does not match target relation ("${targetAttr.relation}") and was skipped.`
            : `Relation Target field "${ref.path}" (${ref.targetUid}) does not match target attribute in target schema and was skipped.`,
          path: ref.path,
        });
      }
      continue;
    }

    keptRefs.push(deepClone(ref));
  }

  return {
    data: reconciledData,
    externalRefs: keptRefs,
    warnings,
    skippedFields,
  };
}

export function summarizeHistoryCompatibility(
  options: SummarizeHistoryCompatibilityOptions,
): Record<string, ClipCompatibilitySummary> {
  const { history, targetSchema, currentSlotValues } = options;
  const map: Record<string, ClipCompatibilitySummary> = {};

  for (const clip of history) {
    const candidateSlots = findCompatibleSlots({
      targetSchema,
      componentUid: clip.componentUid,
      currentSlotValues,
    });
    let status: ClipCompatibilityStatus = 'incompatible';
    if (candidateSlots.some((s) => s.compatible)) {
      status = 'compatible';
    } else if (candidateSlots.some((s) => s.blockedReason === 'MAX_LIMIT_REACHED')) {
      status = 'max_limit';
    }
    map[clip.clipId] = { status, slots: candidateSlots };
  }

  return map;
}

export function previewSchemaDrift(
  options: PreviewSchemaDriftOptions,
): SchemaDriftResult | null {
  const { clip, registry, compatibleSlots, selectedTargetSlot, maxDepth } = options;
  if (!clip) {
    return null;
  }

  const validSlots = compatibleSlots.filter((s) => s.compatible);
  const activeSlot =
    selectedTargetSlot !== undefined
      ? selectedTargetSlot
        ? validSlots.find((s) => s.slotName === selectedTargetSlot)
        : validSlots.length === 1
          ? validSlots[0]
          : undefined
      : validSlots[0];

  if (!activeSlot) {
    return null;
  }

  const drift = reconcileSchemaDrift({
    registry,
    componentUid: clip.componentUid,
    data: clip.data,
    externalRefs: clip.externalRefs,
    maxDepth,
  });

  return drift.skippedFields.length > 0 ? drift : null;
}
