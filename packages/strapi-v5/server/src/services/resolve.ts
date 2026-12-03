import {
  isPlainObject,
  MEDIA_POPULATE_FIELDS,
  planExternalReferenceResolution,
  reconcileResolvedReferences,
  resolveMainField,
  toMediaAssetMetadata,
  type CopierWarning,
  type DocumentStatus,
  type ExternalRef,
  type MediaAssetMetadata,
  type RelationTargetRefItem,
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
  createPermissionChecker: (model: string) => StrapiPermissionChecker;
}

export type ResolveExternalReferencesResult =
  | {
      ok: true;
      resolvedRefs: ExternalRef[];
      warnings: CopierWarning[];
      targetMainFields: Record<string, string>;
    }
  | { ok: false; status: 400 | 403 | 404; message: string };

const UPLOAD_FILE_UID = 'plugin::upload.file';

function canReadMediaAssets(
  createPermissionChecker: (model: string) => StrapiPermissionChecker,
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
    const uploadChecker = createPermissionChecker(UPLOAD_FILE_UID);
    return uploadChecker.can.read();
  } catch {
    return false;
  }
}

function buildMinimalRelationFields(
  mainFieldName: string | undefined,
  hasDraftAndPublish: boolean,
  isLocalizedModel: boolean,
): string[] {
  const fields: string[] = ['id', 'documentId'];
  if (mainFieldName && !fields.includes(mainFieldName)) {
    fields.push(mainFieldName);
  }
  if (hasDraftAndPublish) {
    fields.push('publishedAt');
  }
  if (isLocalizedModel) {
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

export async function resolveExternalReferences(
  strapi: StrapiV5Runtime,
  params: ResolveExternalReferencesParams,
): Promise<ResolveExternalReferencesResult> {
  const {
    targetModelUid,
    sourceLocale,
    targetLocale,
    targetStatus,
    externalRefs,
    userAbility,
    createPermissionChecker,
  } = params;
  const registry = normalizeRegistryFromStrapi(strapi);

  if (!registry.contentTypes[targetModelUid]) {
    return {
      ok: false,
      status: 404,
      message: `Content type "${targetModelUid}" was not found.`,
    };
  }

  if (externalRefs.length === 0) {
    return {
      ok: true,
      resolvedRefs: [],
      warnings: [],
      targetMainFields: {},
    };
  }

  const plan = planExternalReferenceResolution({
    externalRefs,
    sourceLocale,
    targetLocale,
    ...(targetStatus !== undefined ? { targetStatus } : {}),
  });

  const mediaById: Record<number, MediaAssetMetadata> = {};
  const relationsByTarget: Record<string, Record<string, RelationTargetRefItem>> = {};
  const missingLocalizationKeys: Record<string, string[]> = {};
  const targetMainFields: Record<string, string> = {};

  if (
    plan.mediaIds.length > 0 &&
    strapi.db?.query &&
    canReadMediaAssets(createPermissionChecker, userAbility)
  ) {
    const files = await strapi.db.query(UPLOAD_FILE_UID).findMany({
      where: { id: { $in: plan.mediaIds } },
      select: [...MEDIA_POPULATE_FIELDS],
    });
    for (const file of files) {
      if (!isPlainObject(file)) {
        continue;
      }
      const meta = toMediaAssetMetadata(file);
      if (meta) {
        mediaById[meta.id] = meta;
      }
    }
  }

  for (const batch of plan.relationBatches) {
    const targetSchema = registry.contentTypes[batch.targetUid];
    if (!targetSchema) {
      continue;
    }

    const mainFieldName = resolveMainField(targetSchema);
    if (mainFieldName) {
      targetMainFields[batch.targetUid] = mainFieldName;
    }

    const relPermissionChecker = createPermissionChecker(batch.targetUid);
    if (relPermissionChecker.cannot.read()) {
      continue;
    }

    const docsApi = strapi.documents(batch.targetUid);
    if (typeof docsApi.findMany !== 'function') {
      continue;
    }

    const isLocalizedModel = targetSchema.pluginOptions?.i18n?.localized === true;
    const hasDraftAndPublish = targetSchema.options?.draftAndPublish !== false;
    const effectiveStatus: DocumentStatus | undefined = hasDraftAndPublish
      ? (targetStatus ?? 'draft')
      : undefined;
    const effectiveLocale: string | undefined = isLocalizedModel
      ? (targetLocale ?? sourceLocale ?? undefined)
      : undefined;

    const useDocumentIds = batch.documentIds.length > 0;
    const filters: Record<string, unknown> = useDocumentIds
      ? { documentId: { $in: batch.documentIds } }
      : { id: { $in: batch.ids } };

    if (!useDocumentIds && batch.ids.length === 0) {
      continue;
    }

    const fields = buildMinimalRelationFields(mainFieldName, hasDraftAndPublish, isLocalizedModel);
    const permissionQuery = await relPermissionChecker.sanitizedQuery.read({
      filters,
      ...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
      ...(effectiveStatus !== undefined ? { status: effectiveStatus } : {}),
    });
    const query: Record<string, unknown> = {
      ...permissionQuery,
      fields,
    };

    const foundDocs = await docsApi.findMany(query);
    const targetMap: Record<string, RelationTargetRefItem> = {};

    for (const rawDoc of foundDocs) {
      if (!isPlainObject(rawDoc) || relPermissionChecker.cannot.read(rawDoc)) {
        continue;
      }
      const safeDoc = await relPermissionChecker.sanitizeOutput(rawDoc);
      const refItem = toRelationTargetRefItem(safeDoc, mainFieldName);
      if (!refItem) {
        continue;
      }
      if (useDocumentIds && refItem.documentId) {
        targetMap[refItem.documentId] = refItem;
      } else if (refItem.id !== undefined) {
        targetMap[String(refItem.id)] = refItem;
        if (refItem.documentId) {
          targetMap[refItem.documentId] = refItem;
        }
      }
    }

    relationsByTarget[batch.targetUid] = targetMap;

    const isCrossLocale =
      isLocalizedModel &&
      typeof sourceLocale === 'string' &&
      sourceLocale.length > 0 &&
      typeof targetLocale === 'string' &&
      targetLocale.length > 0 &&
      sourceLocale !== targetLocale;

    if (isCrossLocale && useDocumentIds) {
      const unresolvedDocIds = batch.documentIds.filter((docId) => !(docId in targetMap));
      if (unresolvedDocIds.length > 0) {
        const sourcePermQuery = await relPermissionChecker.sanitizedQuery.read({
          filters: { documentId: { $in: unresolvedDocIds } },
          locale: sourceLocale,
        });
        const sourceCheckQuery: Record<string, unknown> = {
          ...sourcePermQuery,
          fields: ['id', 'documentId'],
        };
        const existingInSource = await docsApi.findMany(sourceCheckQuery);
        const missingKeys: string[] = [];
        for (const rawSourceDoc of existingInSource) {
          if (!isPlainObject(rawSourceDoc) || relPermissionChecker.cannot.read(rawSourceDoc)) {
            continue;
          }
          const docId = rawSourceDoc['documentId'];
          if (typeof docId === 'string' && docId.length > 0 && !missingKeys.includes(docId)) {
            missingKeys.push(docId);
          }
        }
        if (missingKeys.length > 0) {
          missingLocalizationKeys[batch.targetUid] = missingKeys;
        }
      }
    }
  }

  const reconciled = reconcileResolvedReferences({
    externalRefs,
    resolution: {
      mediaById,
      relationsByTarget,
      missingLocalizationKeys,
    },
    sourceLocale,
    targetLocale,
  });

  return {
    ok: true,
    resolvedRefs: reconciled.resolvedRefs,
    warnings: reconciled.warnings,
    targetMainFields,
  };
}
