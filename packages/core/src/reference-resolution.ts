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
import { resolveMainField } from './utils';

export interface ReferenceResolutionRequest {
  /** Content type of the Target Entry being pasted into. */
  targetModelUid: string;
  /** Root component UID of the Clipboard Item, used to look up configured Main Fields along each ref path. */
  componentUid?: string;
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

/** One batched Relation Target lookup for a single content type and Main Field. */
export interface RelationTargetQuery {
  targetUid: string;
  /** Main Field attribute name to select and project onto `RelationTargetRefItem.mainField`. */
  mainFieldName?: string;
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
  /**
   * Main Field configured in the Content Manager for a relation attribute within a component,
   * or undefined when none is configured (core falls back to the target schema's default).
   */
  mainFieldFor?: (
    componentUid: string,
    attribute: string,
  ) => Promise<string | undefined> | string | undefined;
}

export async function resolveReferences(
  request: ReferenceResolutionRequest,
  port: ResolvePort,
): Promise<ReferenceResolutionResult> {
  const { targetModelUid, componentUid, sourceLocale, targetLocale, status } = request;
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

  const mainFieldCache = new Map<string, string | undefined>();
  const resolveMainFieldForPath = async (
    path: string,
    targetUid: string,
  ): Promise<string | undefined> => {
    if (componentUid && port.mainFieldFor) {
      const owner = resolveOwningComponentAttribute(registry, componentUid, path);
      if (owner) {
        const cacheKey = `${owner.componentUid}::${owner.attribute}`;
        let configured: string | undefined;
        if (mainFieldCache.has(cacheKey)) {
          configured = mainFieldCache.get(cacheKey);
        } else {
          const raw = await port.mainFieldFor(owner.componentUid, owner.attribute);
          configured = typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
          mainFieldCache.set(cacheKey, configured);
        }
        if (configured) {
          return configured;
        }
      }
    }
    return resolveMainField(registry.contentTypes[targetUid]);
  };

  // Whether a Relation Target is localized comes from the current schema; the flag recorded in
  // the Clipboard Item is only a hint and is overwritten here. Main Field is resolved from the
  // owning component's Content Manager configuration, falling back to the target schema's default.
  const externalRefs: ExternalRef[] = [];
  for (const ref of request.externalRefs) {
    if (ref.kind !== 'relation') {
      externalRefs.push(ref);
      continue;
    }
    const isLocalizedTarget = isLocalizedInSchema(registry, ref.targetUid);
    const mainFieldName = await resolveMainFieldForPath(ref.path, ref.targetUid);
    externalRefs.push({
      kind: 'relation',
      path: ref.path,
      targetUid: ref.targetUid,
      relationType: ref.relationType,
      isLocalizedTarget,
      items: ref.items,
      ...(mainFieldName ? { mainFieldName } : {}),
    });
  }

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
      ...(batch.mainFieldName !== undefined ? { mainFieldName: batch.mainFieldName } : {}),
      ids: batch.ids,
      documentIds: batch.documentIds,
      localized: batch.isLocalizedTarget,
      sourceLocale,
      targetLocale: batch.requiresLocaleResolution ? targetLocale : null,
      ...(status !== undefined ? { status } : {}),
    });
    relationsByTarget[batch.batchKey] = lookup.found;
    missingLocalizationKeys[batch.batchKey] = lookup.missingLocalization;
  }

  const reconciled = reconcileResolvedReferences({
    externalRefs,
    resolution: { mediaById, relationsByTarget, missingLocalizationKeys },
    sourceLocale,
    targetLocale,
  });

  return { ok: true, resolvedRefs: reconciled.resolvedRefs, warnings: reconciled.warnings };
}

function resolveOwningComponentAttribute(
  registry: SchemaRegistry,
  rootComponentUid: string,
  path: string,
): { componentUid: string; attribute: string } | null {
  const segments = path.split('.').map((seg) => seg.replace(/\[\d+\]$/, ''));
  const leafAttr = segments[segments.length - 1];
  if (!leafAttr) {
    return null;
  }
  let currentCompUid = rootComponentUid;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    if (!seg) {
      return null;
    }
    const compSchema = registry.components[currentCompUid];
    const attr = compSchema?.attributes[seg];
    if (!attr || attr.type !== 'component') {
      return null;
    }
    currentCompUid = attr.component;
  }
  return { componentUid: currentCompUid, attribute: leafAttr };
}

function isLocalizedInSchema(registry: SchemaRegistry, uid: string): boolean {
  return registry.contentTypes[uid]?.pluginOptions?.i18n?.localized === true;
}
