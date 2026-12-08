import type {
  CopierWarning,
  DocumentStatus,
  ExternalRef,
  MediaAssetMetadata,
  RelationTargetRefItem,
  SchemaRegistry,
} from './types';
import {
  planExternalReferenceResolution,
  reconcileResolvedReferences,
  type MissingLocalizationKeys,
} from './references';

export interface ReferenceResolutionRequest {
  /** Content type of the Target Entry being pasted into. */
  targetModelUid: string;
  externalRefs: ExternalRef[];
  sourceLocale: string | null;
  targetLocale: string | null;
  /** Draft/published status to look Relation Targets up in, when the major distinguishes them. */
  status?: DocumentStatus;
}

/**
 * Why Reference Resolution was refused. Shares MODEL_NOT_FOUND (and its 404 row in
 * FAILURE_HTTP_STATUS) with Slot Copy. Target-model RBAC stays in the adapter controller.
 */
export type ResolutionFailureReason = 'MODEL_NOT_FOUND';

export type ReferenceResolutionResult =
  | { ok: true; resolvedRefs: ExternalRef[]; warnings: CopierWarning[] }
  | { ok: false; reason: ResolutionFailureReason; message: string };

/** One batched Relation Target lookup for a single content type. */
export interface RelationTargetQuery {
  targetUid: string;
  ids: number[];
  documentIds: string[];
  /** Whether the content type is localized in the current schema. */
  localized: boolean;
  /**
   * Locale of the Source Entry, i.e. the locale the targets were recorded in. A major that
   * addresses localizations by locale (v5) looks as-is targets up here, and checks here whether a
   * target lacking a target-locale localization is still readable in the source locale.
   */
  sourceLocale: string | null;
  /**
   * Set only when Locale Resolution applies: return each target's localization in this locale.
   * Null means look the targets up as-is.
   */
  targetLocale: string | null;
  status?: DocumentStatus;
}

export interface RelationTargetLookup {
  /** Readable Relation Targets keyed by the id (as a string) or documentId they were looked up by. */
  found: Record<string, RelationTargetRefItem>;
  /** Keys of targets readable in the source locale with no readable localization in the target locale. */
  missingLocalization: MissingLocalizationKeys;
}

export interface ResolvePort {
  registry: SchemaRegistry;
  /** Readable Media Assets among `ids`; empty when the editor cannot read the Media Library. */
  findMediaAssets: (ids: number[]) => Promise<MediaAssetMetadata[]>;
  /** Readable, sanitized Relation Targets; unreadable or absent rows are omitted. */
  findRelationTargets: (query: RelationTargetQuery) => Promise<RelationTargetLookup>;
}

export async function resolveReferences(
  request: ReferenceResolutionRequest,
  port: ResolvePort,
): Promise<ReferenceResolutionResult> {
  const { targetModelUid, sourceLocale, targetLocale, status } = request;
  const { registry } = port;

  if (!registry.contentTypes[targetModelUid]) {
    return {
      ok: false,
      reason: 'MODEL_NOT_FOUND',
      message: `Content type "${targetModelUid}" was not found.`,
    };
  }

  if (request.externalRefs.length === 0) {
    return { ok: true, resolvedRefs: [], warnings: [] };
  }

  // Whether a Relation Target is localized comes from the current schema; the flag recorded in
  // the Clipboard Item is only a hint and is overwritten here.
  const externalRefs = request.externalRefs.map((ref): ExternalRef => {
    if (ref.kind !== 'relation') {
      return ref;
    }
    const isLocalizedTarget = isLocalizedInSchema(registry, ref.targetUid);
    return isLocalizedTarget === ref.isLocalizedTarget ? ref : { ...ref, isLocalizedTarget };
  });

  const plan = planExternalReferenceResolution({ externalRefs, sourceLocale, targetLocale });

  const mediaById: Record<number, MediaAssetMetadata> = {};
  if (plan.mediaIds.length > 0) {
    for (const asset of await port.findMediaAssets(plan.mediaIds)) {
      mediaById[asset.id] = asset;
    }
  }

  const relationsByTarget: Record<string, Record<string, RelationTargetRefItem>> = {};
  const missingLocalizationKeys: Record<string, MissingLocalizationKeys> = {};
  for (const batch of plan.relationBatches) {
    // A Relation Target type that no longer exists has nothing to look up: its items are dropped.
    if (!registry.contentTypes[batch.targetUid]) {
      continue;
    }
    if (batch.ids.length === 0 && batch.documentIds.length === 0) {
      continue;
    }
    const lookup = await port.findRelationTargets({
      targetUid: batch.targetUid,
      ids: batch.ids,
      documentIds: batch.documentIds,
      localized: batch.isLocalizedTarget,
      sourceLocale,
      targetLocale: batch.requiresLocaleResolution ? targetLocale : null,
      ...(status !== undefined ? { status } : {}),
    });
    relationsByTarget[batch.targetUid] = lookup.found;
    missingLocalizationKeys[batch.targetUid] = lookup.missingLocalization;
  }

  const reconciled = reconcileResolvedReferences({
    externalRefs,
    resolution: { mediaById, relationsByTarget, missingLocalizationKeys },
    sourceLocale,
    targetLocale,
  });

  return { ok: true, resolvedRefs: reconciled.resolvedRefs, warnings: reconciled.warnings };
}

function isLocalizedInSchema(registry: SchemaRegistry, uid: string): boolean {
  return registry.contentTypes[uid]?.pluginOptions?.i18n?.localized === true;
}
