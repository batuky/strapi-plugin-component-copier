import {
  isPlainObject,
  MEDIA_POPULATE_FIELDS,
  resolveMainField,
  resolveReferences,
  toMediaAssetMetadata,
  type DocumentStatus,
  type ExternalRef,
  type MediaAssetMetadata,
  type ReferenceResolutionResult,
  type RelationTargetRefItem,
  type ResolvePort,
  type SchemaRegistry,
} from '@strapi-plugin-component-copier/core';
import {
  normalizeRegistryFromStrapi,
  type StrapiPermissionChecker,
  type StrapiV5Runtime,
} from '../types';

export interface ResolveExternalReferencesParams {
  targetModelUid: string;
  sourceLocale: string | null;
  targetLocale: string | null;
  targetStatus?: DocumentStatus;
  externalRefs: ExternalRef[];
  userAbility: unknown;
}

/**
 * Core's result, plus the per-target Main Field map the admin still reads to label relations.
 * Core behaviour does not depend on it; it goes away with the v5 Main Field ticket.
 */
export type ResolveExternalReferencesResult =
  | (Extract<ReferenceResolutionResult, { ok: true }> & {
      targetMainFields: Record<string, string>;
    })
  | Extract<ReferenceResolutionResult, { ok: false }>;

interface PermissionCheckerService {
  create: (params: { userAbility: unknown; model: string }) => StrapiPermissionChecker;
}

const UPLOAD_FILE_UID = 'plugin::upload.file';

function canReadMediaAssets(
  permissionCheckerService: PermissionCheckerService,
  userAbility: unknown,
): boolean {
  const caslAbility = userAbility as { can?: (action: string, subject?: string) => boolean };
  if (typeof caslAbility?.can === 'function') {
    if (
      caslAbility.can('plugin::upload.read') ||
      caslAbility.can('plugin::upload.assets.download')
    ) {
      return true;
    }
  }

  try {
    return permissionCheckerService.create({ userAbility, model: UPLOAD_FILE_UID }).can.read();
  } catch {
    return false;
  }
}

function buildMinimalRelationFields(
  mainFieldName: string | undefined,
  hasDraftAndPublish: boolean,
  isLocalized: boolean,
): string[] {
  const fields: string[] = ['id', 'documentId'];
  if (mainFieldName && !fields.includes(mainFieldName)) {
    fields.push(mainFieldName);
  }
  if (hasDraftAndPublish) {
    fields.push('publishedAt');
  }
  if (isLocalized) {
    fields.push('locale');
  }
  return fields;
}

function toRelationTargetRefItem(
  doc: Record<string, unknown>,
  mainFieldName: string | undefined,
): RelationTargetRefItem | null {
  const hasId = typeof doc['id'] === 'number' && Number.isFinite(doc['id']);
  const hasDocumentId = typeof doc['documentId'] === 'string' && doc['documentId'].length > 0;
  if (!hasId && !hasDocumentId) {
    return null;
  }

  const item: RelationTargetRefItem = {};
  if (hasId) {
    item.id = doc['id'] as number;
  }
  if (hasDocumentId) {
    item.documentId = doc['documentId'] as string;
  }

  const rawMain =
    (mainFieldName && doc[mainFieldName] !== undefined ? doc[mainFieldName] : undefined) ??
    doc['mainField'] ??
    doc['title'] ??
    doc['name'] ??
    doc['slug'];
  if (typeof rawMain === 'string' && rawMain.length > 0) {
    item.mainField = rawMain;
  }

  if (doc['publishedAt'] !== undefined) {
    item.publishedAt =
      typeof doc['publishedAt'] === 'string' || doc['publishedAt'] === null
        ? doc['publishedAt']
        : null;
  }
  if (doc['locale'] !== undefined) {
    item.locale =
      typeof doc['locale'] === 'string' || doc['locale'] === null ? doc['locale'] : null;
  }

  return item;
}

export interface V5ResolvePortOptions {
  userAbility: unknown;
}

/**
 * The v5 resolve port: Media Asset lookup in `plugin::upload.file` under Media Library RBAC, and
 * Relation Target lookup through the Document Service by documentId, with locale and status in
 * the Content Manager permission query, row-level RBAC and output sanitization. A target-locale
 * counterpart is the same documentId in the target locale; a target without one is reported as a
 * missing localization only when the editor can read it in the source locale.
 */
export function createV5ResolvePort(
  strapi: StrapiV5Runtime,
  { userAbility }: V5ResolvePortOptions,
): ResolvePort {
  const permissionCheckerService = strapi
    .plugin('content-manager')
    .service('permission-checker') as PermissionCheckerService;
  const registry = normalizeRegistryFromStrapi(strapi);

  return {
    registry,

    async findMediaAssets(ids) {
      if (!strapi.db?.query || !canReadMediaAssets(permissionCheckerService, userAbility)) {
        return [];
      }
      const files = await strapi.db.query(UPLOAD_FILE_UID).findMany({
        where: { id: { $in: ids } },
        select: [...MEDIA_POPULATE_FIELDS],
      });
      const assets: MediaAssetMetadata[] = [];
      for (const file of files) {
        const meta = isPlainObject(file) ? toMediaAssetMetadata(file) : null;
        if (meta) {
          assets.push(meta);
        }
      }
      return assets;
    },

    async findRelationTargets({ targetUid, ids, documentIds, localized, sourceLocale, targetLocale, status }) {
      const found: Record<string, RelationTargetRefItem> = {};
      const missingLocalization: string[] = [];
      const targetSchema = registry.contentTypes[targetUid];
      const docsApi = strapi.documents(targetUid);
      if (!targetSchema || typeof docsApi.findMany !== 'function') {
        return { found, missingLocalization };
      }

      const checker = permissionCheckerService.create({ userAbility, model: targetUid });
      if (checker.cannot.read()) {
        return { found, missingLocalization };
      }

      const useDocumentIds = documentIds.length > 0;
      if (!useDocumentIds && ids.length === 0) {
        return { found, missingLocalization };
      }

      const hasDraftAndPublish = targetSchema.options?.draftAndPublish !== false;
      const lookupStatus = hasDraftAndPublish ? (status ?? 'draft') : undefined;
      // Without Locale Resolution, a target is looked up in the locale it was recorded in.
      const lookupLocale = localized ? (targetLocale ?? sourceLocale ?? undefined) : undefined;
      const mainFieldName = resolveMainField(targetSchema);

      const permissionQuery = await checker.sanitizedQuery.read({
        filters: useDocumentIds ? { documentId: { $in: documentIds } } : { id: { $in: ids } },
        ...(lookupLocale !== undefined ? { locale: lookupLocale } : {}),
        ...(lookupStatus !== undefined ? { status: lookupStatus } : {}),
      });
      const rows = await docsApi.findMany({
        ...permissionQuery,
        fields: buildMinimalRelationFields(mainFieldName, hasDraftAndPublish, localized),
      });

      for (const row of rows) {
        if (!isPlainObject(row) || checker.cannot.read(row)) {
          continue;
        }
        const item = toRelationTargetRefItem(await checker.sanitizeOutput(row), mainFieldName);
        if (!item) {
          continue;
        }
        if (useDocumentIds && item.documentId) {
          found[item.documentId] = item;
        } else if (item.id !== undefined) {
          found[String(item.id)] = item;
        }
      }

      if (targetLocale === null || !sourceLocale || !useDocumentIds) {
        return { found, missingLocalization };
      }

      // Tell a missing localization apart from a deleted or unreadable target: only a target the
      // editor can read in the source locale counts as missing.
      const unresolved = documentIds.filter((documentId) => !(documentId in found));
      if (unresolved.length === 0) {
        return { found, missingLocalization };
      }
      const sourceQuery = await checker.sanitizedQuery.read({
        filters: { documentId: { $in: unresolved } },
        locale: sourceLocale,
      });
      const sourceRows = await docsApi.findMany({ ...sourceQuery, fields: ['id', 'documentId'] });
      for (const row of sourceRows) {
        if (!isPlainObject(row) || checker.cannot.read(row)) {
          continue;
        }
        const documentId = row['documentId'];
        if (
          typeof documentId === 'string' &&
          unresolved.includes(documentId) &&
          !missingLocalization.includes(documentId)
        ) {
          missingLocalization.push(documentId);
        }
      }

      return { found, missingLocalization };
    },
  };
}

function targetMainFieldsFor(
  registry: SchemaRegistry,
  externalRefs: ExternalRef[],
): Record<string, string> {
  const mainFields: Record<string, string> = {};
  for (const ref of externalRefs) {
    if (ref.kind !== 'relation' || ref.targetUid in mainFields) {
      continue;
    }
    const schema = registry.contentTypes[ref.targetUid];
    const mainField = schema ? resolveMainField(schema) : undefined;
    if (mainField) {
      mainFields[ref.targetUid] = mainField;
    }
  }
  return mainFields;
}

export async function resolveExternalReferences(
  strapi: StrapiV5Runtime,
  params: ResolveExternalReferencesParams,
): Promise<ResolveExternalReferencesResult> {
  const { targetModelUid, sourceLocale, targetLocale, targetStatus, externalRefs, userAbility } =
    params;
  const port = createV5ResolvePort(strapi, { userAbility });
  const result = await resolveReferences(
    {
      targetModelUid,
      sourceLocale,
      targetLocale,
      externalRefs,
      ...(targetStatus !== undefined ? { status: targetStatus } : {}),
    },
    port,
  );
  if (!result.ok) {
    return result;
  }
  return { ...result, targetMainFields: targetMainFieldsFor(port.registry, externalRefs) };
}
