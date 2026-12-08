import type {
  ClipboardItemV1,
  CopierWarning,
  DocumentStatus,
  ExternalMediaRef,
  ExternalRef,
  ExternalRelationRef,
  MediaAssetMetadata,
  RelationTargetRefItem,
} from './types';
import { deepClone } from './utils';

export interface ApplyOriginGuardOptions {
  item: Pick<ClipboardItemV1, 'sourceOrigin' | 'externalRefs'>;
  currentOrigin: string;
  externalRefs?: ExternalRef[];
}

export interface OriginGuardResult {
  isCrossOrigin: boolean;
  externalRefs: ExternalRef[];
  strippedMediaCount: number;
  strippedRelationCount: number;
  warnings: CopierWarning[];
}

export interface RelationResolutionBatch {
  batchKey: string;
  targetUid: string;
  mainFieldName?: string;
  isLocalizedTarget: boolean;
  requiresLocaleResolution: boolean;
  sourceLocale: string | null;
  targetLocale: string | null;
  targetStatus?: DocumentStatus;
  ids: number[];
  documentIds: string[];
}

export function relationBatchKey(targetUid: string, mainFieldName?: string): string {
  return mainFieldName ? `${targetUid}::${mainFieldName}` : targetUid;
}

export interface ResolutionPlan {
  mediaIds: number[];
  relationBatches: RelationResolutionBatch[];
}

export interface PlanExternalReferenceResolutionOptions {
  externalRefs: ExternalRef[];
  sourceLocale: string | null;
  targetLocale: string | null;
  targetStatus?: DocumentStatus;
}

/**
 * Lookup keys (Relation Target id as a string, or documentId) of targets the editor can read in
 * the source locale that have no localization in the target locale. The one shape for missing
 * localizations, per Relation Target content type.
 */
export type MissingLocalizationKeys = readonly string[];

/**
 * The single cross-locale rule: Locale Resolution applies only when the Relation Target's
 * content type is localized in the current schema and both locales are present and differ.
 */
export function appliesLocaleResolution(
  localizedTarget: boolean,
  sourceLocale: string | null,
  targetLocale: string | null,
): boolean {
  return localizedTarget && sourceLocale !== null && targetLocale !== null && sourceLocale !== targetLocale;
}

export interface ResolvedReferenceLookup {
  mediaById: Record<number, MediaAssetMetadata>;
  relationsByTarget: Record<string, Record<string, RelationTargetRefItem>>;
  missingLocalizationKeys?: Record<string, MissingLocalizationKeys>;
}

export interface ReconcileResolvedReferencesOptions {
  externalRefs: ExternalRef[];
  resolution: ResolvedReferenceLookup;
  sourceLocale: string | null;
  targetLocale: string | null;
}

export interface ReconcileReferencesResult {
  resolvedRefs: ExternalRef[];
  warnings: CopierWarning[];
  droppedMediaCount: number;
  droppedRelationCount: number;
  missingLocalizationCount: number;
}

export interface ExternalRefFormatters {
  formatMedia: (ref: ExternalMediaRef) => unknown;
  formatRelation: (ref: ExternalRelationRef) => unknown;
}

function normalizeOrigin(origin: string): string | null {
  const trimmed = origin.trim();
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?(?:[/?#]|$)/.exec(
    trimmed,
  );
  if (!match || !match[1] || !match[2]) {
    return null;
  }
  const protocol = match[1].toLowerCase();
  const host = match[2].toLowerCase();
  const rawPort = match[3] ?? '';
  const isDefaultPort =
    (protocol === 'http' && rawPort === '80') || (protocol === 'https' && rawPort === '443');
  const portSuffix = rawPort && !isDefaultPort ? `:${rawPort}` : '';
  return `${protocol}://${host}${portSuffix}`;
}

export function isSameOrigin(sourceOrigin: string, currentOrigin: string): boolean {
  const normSource = normalizeOrigin(sourceOrigin);
  const normCurrent = normalizeOrigin(currentOrigin);
  if (normSource === null || normCurrent === null) {
    return sourceOrigin.trim() === currentOrigin.trim();
  }
  return normSource === normCurrent;
}

export function applyOriginGuard(options: ApplyOriginGuardOptions): OriginGuardResult {
  const { item, currentOrigin } = options;
  const refs = options.externalRefs ?? item.externalRefs;

  if (isSameOrigin(item.sourceOrigin, currentOrigin)) {
    return {
      isCrossOrigin: false,
      externalRefs: deepClone(refs),
      strippedMediaCount: 0,
      strippedRelationCount: 0,
      warnings: [],
    };
  }

  let strippedMediaCount = 0;
  let strippedRelationCount = 0;

  for (const ref of refs) {
    if (ref.kind === 'media') {
      strippedMediaCount += ref.ids.length;
    } else {
      strippedRelationCount += ref.items.length;
    }
  }

  const warnings: CopierWarning[] = [];
  if (strippedMediaCount > 0 || strippedRelationCount > 0) {
    warnings.push({
      code: 'CROSS_ORIGIN_REFS_STRIPPED',
      message: `Cross-origin paste detected ("${item.sourceOrigin}" -> "${currentOrigin}"); stripped ${strippedMediaCount} Media Asset reference(s) and ${strippedRelationCount} Relation Target reference(s) to prevent ID collisions.`,
      count: strippedMediaCount + strippedRelationCount,
      details: {
        sourceOrigin: item.sourceOrigin,
        currentOrigin,
        strippedMediaCount,
        strippedRelationCount,
      },
    });
  }

  return {
    isCrossOrigin: true,
    externalRefs: [],
    strippedMediaCount,
    strippedRelationCount,
    warnings,
  };
}

export function planExternalReferenceResolution(
  options: PlanExternalReferenceResolutionOptions,
): ResolutionPlan {
  const { externalRefs, sourceLocale, targetLocale, targetStatus } = options;

  const mediaIdSet = new Set<number>();
  const batchMap = new Map<
    string,
    {
      batchKey: string;
      targetUid: string;
      mainFieldName?: string;
      isLocalizedTarget: boolean;
      requiresLocaleResolution: boolean;
      ids: Set<number>;
      documentIds: Set<string>;
    }
  >();

  for (const ref of externalRefs) {
    if (ref.kind === 'media') {
      for (const id of ref.ids) {
        mediaIdSet.add(id);
      }
      continue;
    }

    const batchKey = relationBatchKey(ref.targetUid, ref.mainFieldName);
    let batch = batchMap.get(batchKey);
    if (!batch) {
      batch = {
        batchKey,
        targetUid: ref.targetUid,
        ...(ref.mainFieldName ? { mainFieldName: ref.mainFieldName } : {}),
        isLocalizedTarget: ref.isLocalizedTarget,
        requiresLocaleResolution: appliesLocaleResolution(
          ref.isLocalizedTarget,
          sourceLocale,
          targetLocale,
        ),
        ids: new Set<number>(),
        documentIds: new Set<string>(),
      };
      batchMap.set(batchKey, batch);
    } else if (ref.isLocalizedTarget) {
      batch.isLocalizedTarget = true;
      batch.requiresLocaleResolution = appliesLocaleResolution(true, sourceLocale, targetLocale);
    }

    for (const item of ref.items) {
      if (typeof item.id === 'number') {
        batch.ids.add(item.id);
      }
      if (typeof item.documentId === 'string' && item.documentId.length > 0) {
        batch.documentIds.add(item.documentId);
      }
    }
  }

  const relationBatches: RelationResolutionBatch[] = [];
  for (const batch of batchMap.values()) {
    relationBatches.push({
      batchKey: batch.batchKey,
      targetUid: batch.targetUid,
      ...(batch.mainFieldName ? { mainFieldName: batch.mainFieldName } : {}),
      isLocalizedTarget: batch.isLocalizedTarget,
      requiresLocaleResolution: batch.requiresLocaleResolution,
      sourceLocale,
      targetLocale,
      ...(targetStatus !== undefined ? { targetStatus } : {}),
      ids: Array.from(batch.ids),
      documentIds: Array.from(batch.documentIds),
    });
  }

  return {
    mediaIds: Array.from(mediaIdSet),
    relationBatches,
  };
}

function getLookupKeys(item: RelationTargetRefItem): string[] {
  const keys: string[] = [];
  if (typeof item.documentId === 'string' && item.documentId.length > 0) {
    keys.push(item.documentId);
  }
  if (typeof item.id === 'number') {
    keys.push(String(item.id));
  }
  return keys;
}

function hasMissingLocalizationKey(
  missingMap: Record<string, MissingLocalizationKeys> | undefined,
  targetUid: string,
  keys: string[],
): boolean {
  const entry = missingMap?.[targetUid];
  return entry !== undefined && keys.some((k) => entry.includes(k));
}

export function reconcileResolvedReferences(
  options: ReconcileResolvedReferencesOptions,
): ReconcileReferencesResult {
  const { externalRefs, resolution, sourceLocale, targetLocale } = options;

  const resolvedRefs: ExternalRef[] = [];
  const warnings: CopierWarning[] = [];
  let droppedMediaCount = 0;
  let droppedRelationCount = 0;
  let missingLocalizationCount = 0;

  for (const ref of externalRefs) {
    if (ref.kind === 'media') {
      const keptIds: number[] = [];
      const keptMeta: MediaAssetMetadata[] = [];
      let missingInField = 0;

      for (const id of ref.ids) {
        const resolved = resolution.mediaById[id];
        if (resolved) {
          keptIds.push(resolved.id);
          keptMeta.push(deepClone(resolved));
        } else {
          missingInField += 1;
          droppedMediaCount += 1;
        }
      }

      if (missingInField > 0) {
        warnings.push({
          code: 'MISSING_MEDIA_ASSET',
          message: `Skipped ${missingInField} missing or deleted Media Asset reference(s) at "${ref.path}".`,
          path: ref.path,
          count: missingInField,
        });
      }

      if (keptIds.length > 0) {
        resolvedRefs.push({
          kind: 'media',
          path: ref.path,
          multiple: ref.multiple,
          ids: keptIds,
          metadata: keptMeta,
        });
      }
      continue;
    }

    // ref.kind === 'relation'
    const batchKey = relationBatchKey(ref.targetUid, ref.mainFieldName);
    const targetMap =
      resolution.relationsByTarget[batchKey] ?? resolution.relationsByTarget[ref.targetUid] ?? {};
    const keptItems: RelationTargetRefItem[] = [];
    let missingLocaleInField = 0;
    let missingDeletedInField = 0;

    for (const item of ref.items) {
      const keys = getLookupKeys(item);
      let resolved: RelationTargetRefItem | undefined;
      for (const k of keys) {
        if (targetMap[k]) {
          resolved = targetMap[k];
          break;
        }
      }

      if (resolved) {
        keptItems.push(deepClone(resolved));
      } else if (
        appliesLocaleResolution(ref.isLocalizedTarget, sourceLocale, targetLocale) &&
        (hasMissingLocalizationKey(resolution.missingLocalizationKeys, batchKey, keys) ||
          hasMissingLocalizationKey(resolution.missingLocalizationKeys, ref.targetUid, keys))
      ) {
        missingLocaleInField += 1;
        missingLocalizationCount += 1;
      } else {
        missingDeletedInField += 1;
        droppedRelationCount += 1;
      }
    }

    if (missingLocaleInField > 0) {
      warnings.push({
        code: 'MISSING_LOCALE_TARGET',
        message: `Skipped ${missingLocaleInField} localized Relation Target(s) at "${ref.path}" (${ref.targetUid}) with no "${targetLocale}" localization.`,
        path: ref.path,
        count: missingLocaleInField,
        details: { targetUid: ref.targetUid, sourceLocale, targetLocale },
      });
    }

    if (missingDeletedInField > 0) {
      warnings.push({
        code: 'MISSING_RELATION_TARGET',
        message: `Skipped ${missingDeletedInField} deleted or unavailable Relation Target(s) at "${ref.path}" (${ref.targetUid}).`,
        path: ref.path,
        count: missingDeletedInField,
        details: { targetUid: ref.targetUid },
      });
    }

    if (keptItems.length > 0) {
      resolvedRefs.push({
        kind: 'relation',
        path: ref.path,
        targetUid: ref.targetUid,
        relationType: ref.relationType,
        isLocalizedTarget: ref.isLocalizedTarget,
        ...(ref.mainFieldName ? { mainFieldName: ref.mainFieldName } : {}),
        items: keptItems,
      });
    }
  }

  return {
    resolvedRefs,
    warnings,
    droppedMediaCount,
    droppedRelationCount,
    missingLocalizationCount,
  };
}

interface PathToken {
  key: string;
  index?: number;
}

function parsePathTokens(path: string): PathToken[] {
  return path.split('.').map((segment) => {
    const match = /^([^[]+)\[(\d+)\]$/.exec(segment);
    if (match && match[1] && match[2] !== undefined) {
      return { key: match[1], index: Number(match[2]) };
    }
    return { key: segment };
  });
}

function setAtPath(root: Record<string, unknown>, path: string, value: unknown): void {
  const tokens = parsePathTokens(path);
  let cursor: unknown = root;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token || typeof cursor !== 'object' || cursor === null || Array.isArray(cursor)) {
      return;
    }
    const obj = cursor as Record<string, unknown>;
    const isLast = i === tokens.length - 1;

    if (isLast) {
      if (token.index !== undefined) {
        const arr = obj[token.key];
        if (Array.isArray(arr) && token.index >= 0 && token.index < arr.length) {
          arr[token.index] = value;
        }
      } else {
        obj[token.key] = value;
      }
      return;
    }

    const next = obj[token.key];
    if (token.index !== undefined) {
      if (!Array.isArray(next)) {
        return;
      }
      cursor = next[token.index];
    } else {
      cursor = next;
    }
  }
}

export function applyExternalRefsToData(
  data: Record<string, unknown>,
  resolvedRefs: ExternalRef[],
  formatters: ExternalRefFormatters,
): Record<string, unknown> {
  const cloned = deepClone(data);
  for (const ref of resolvedRefs) {
    const formatted =
      ref.kind === 'media' ? formatters.formatMedia(ref) : formatters.formatRelation(ref);
    setAtPath(cloned, ref.path, formatted);
  }
  return cloned;
}
