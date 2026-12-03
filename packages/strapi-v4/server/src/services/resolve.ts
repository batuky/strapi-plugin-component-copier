import {
  planExternalReferenceResolution,
  reconcileResolvedReferences,
  type CopierWarning,
  type ExternalRef,
  type MediaAssetMetadata,
  type RelationTargetRefItem,
} from '@strapi-plugin-component-copier/core';
import type {
  ResolveReferencesRequestBody,
  StrapiV4Instance,
  StrapiV4ModelDefinition,
  StrapiV4PermissionCheckerService,
} from '../types';

export type ResolveServiceResult =
  | {
      ok: true;
      resolvedRefs: ExternalRef[];
      warnings: CopierWarning[];
    }
  | {
      ok: false;
      status: 400 | 403 | 404;
      message: string;
    };

export interface ResolveServiceParams extends ResolveReferencesRequestBody {
  userAbility: unknown;
}

const UPLOAD_FILE_UID = 'plugin::upload.file';

const V4_MEDIA_RESOLVE_FIELDS = [
  'id',
  'name',
  'alternativeText',
  'caption',
  'width',
  'height',
  'formats',
  'hash',
  'ext',
  'mime',
  'size',
  'url',
  'previewUrl',
  'provider',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canReadMediaAssets(
  permissionCheckerService: StrapiV4PermissionCheckerService,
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
    const uploadChecker = permissionCheckerService.create({
      userAbility,
      model: UPLOAD_FILE_UID,
    });
    return uploadChecker.can.read();
  } catch {
    return false;
  }
}

function resolveModelMainField(modelDef: StrapiV4ModelDefinition): string | undefined {
  if (modelDef.mainField) {
    return modelDef.mainField;
  }
  for (const [attrName, attr] of Object.entries(modelDef.attributes ?? {})) {
    if ((attr.type === 'string' || attr.type === 'uid') && !attr.private) {
      return attrName;
    }
  }
  return undefined;
}

function buildMinimalRelationFields(
  modelDef: StrapiV4ModelDefinition,
  mainFieldName: string | undefined,
  isLocalized: boolean,
): string[] {
  const fields: string[] = ['id'];
  if (mainFieldName && !fields.includes(mainFieldName)) {
    fields.push(mainFieldName);
  }
  if (modelDef.options?.draftAndPublish !== false) {
    fields.push('publishedAt');
  }
  if (isLocalized) {
    fields.push('locale');
  }
  return fields;
}

interface V4MediaAssetMetadata extends MediaAssetMetadata {
  hash?: string;
  ext?: string;
  size?: number;
  previewUrl?: string | null;
  provider?: string;
}

function toMediaAssetMetadata(raw: Record<string, unknown>): V4MediaAssetMetadata | null {
  const id = typeof raw['id'] === 'number' ? raw['id'] : Number(raw['id']);
  if (!Number.isFinite(id)) {
    return null;
  }

  const meta: V4MediaAssetMetadata = {
    id,
    name: typeof raw['name'] === 'string' ? raw['name'] : String(id),
    url: typeof raw['url'] === 'string' ? raw['url'] : '',
  };

  if (typeof raw['mime'] === 'string') {
    meta.mime = raw['mime'];
  }
  if (typeof raw['width'] === 'number' || raw['width'] === null) {
    meta.width = raw['width'];
  }
  if (typeof raw['height'] === 'number' || raw['height'] === null) {
    meta.height = raw['height'];
  }
  if (isRecord(raw['formats']) || raw['formats'] === null) {
    meta.formats = raw['formats'];
  }
  if (typeof raw['alternativeText'] === 'string' || raw['alternativeText'] === null) {
    meta.alternativeText = raw['alternativeText'];
  }
  if (typeof raw['caption'] === 'string' || raw['caption'] === null) {
    meta.caption = raw['caption'];
  }
  if (typeof raw['hash'] === 'string') {
    meta.hash = raw['hash'];
  }
  if (typeof raw['ext'] === 'string') {
    meta.ext = raw['ext'];
  }
  if (typeof raw['size'] === 'number') {
    meta.size = raw['size'];
  }
  if (typeof raw['previewUrl'] === 'string' || raw['previewUrl'] === null) {
    meta.previewUrl = raw['previewUrl'];
  }
  if (typeof raw['provider'] === 'string') {
    meta.provider = raw['provider'];
  }

  return meta;
}

function toRelationTargetRefItem(
  raw: Record<string, unknown>,
  mainFieldName: string | undefined,
  hasDraftAndPublish: boolean,
  isLocalized: boolean,
): RelationTargetRefItem | null {
  const id = typeof raw['id'] === 'number' ? raw['id'] : Number(raw['id']);
  if (!Number.isFinite(id)) {
    return null;
  }

  const item: RelationTargetRefItem = { id };

  const mainValue = mainFieldName ? raw[mainFieldName] : undefined;
  if (typeof mainValue === 'string' && mainValue.length > 0) {
    item.mainField = mainValue;
  }

  if (hasDraftAndPublish) {
    item.publishedAt = typeof raw['publishedAt'] === 'string' ? raw['publishedAt'] : null;
  }

  if (isLocalized && raw['locale'] !== undefined) {
    item.locale = typeof raw['locale'] === 'string' ? raw['locale'] : null;
  }

  return item;
}

function normalizeFindManyResult(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) {
    return raw.filter(isRecord);
  }
  if (isRecord(raw)) {
    return [raw];
  }
  return [];
}

export async function resolveExternalReferences(
  strapi: StrapiV4Instance,
  params: ResolveServiceParams,
): Promise<ResolveServiceResult> {
  const {
    targetModelUid,
    sourceLocale = null,
    targetLocale = null,
    externalRefs,
    userAbility,
  } = params;

  if (!userAbility) {
    return {
      ok: false,
      status: 403,
      message: 'Admin authentication and permissions are required.',
    };
  }

  const targetModelDef = strapi.contentTypes[targetModelUid];
  if (!targetModelDef) {
    return {
      ok: false,
      status: 404,
      message: `Content type "${targetModelUid}" was not found.`,
    };
  }

  const permissionCheckerService = strapi
    .plugin('content-manager')
    .service<StrapiV4PermissionCheckerService>('permission-checker');

  const targetModelChecker = permissionCheckerService.create({
    userAbility,
    model: targetModelUid,
  });

  if (targetModelChecker.cannot.read()) {
    return {
      ok: false,
      status: 403,
      message: `You do not have permission to read "${targetModelUid}".`,
    };
  }

  if (externalRefs.length === 0) {
    return {
      ok: true,
      resolvedRefs: [],
      warnings: [],
    };
  }

  const plan = planExternalReferenceResolution({
    externalRefs,
    sourceLocale,
    targetLocale,
  });

  const mediaById: Record<number, MediaAssetMetadata> = {};
  const relationsByTarget: Record<string, Record<string, RelationTargetRefItem>> = {};
  const missingLocalizationKeys: Record<string, Set<string>> = {};

  // 1. Batched minimal-field Media Asset lookup
  if (plan.mediaIds.length > 0 && canReadMediaAssets(permissionCheckerService, userAbility)) {
    const rawFiles = await strapi.entityService.findMany(UPLOAD_FILE_UID, {
      filters: { id: { $in: plan.mediaIds } },
      fields: [...V4_MEDIA_RESOLVE_FIELDS],
    });
    for (const file of normalizeFindManyResult(rawFiles)) {
      const meta = toMediaAssetMetadata(file);
      if (meta) {
        mediaById[meta.id] = meta;
      }
    }
  }

  // 2. Batched minimal-field Relation Target lookups (1 query per unique targetUid)
  for (const batch of plan.relationBatches) {
    if (batch.ids.length === 0) {
      continue;
    }

    const relModelDef = strapi.contentTypes[batch.targetUid];
    if (!relModelDef) {
      continue;
    }

    const relChecker = permissionCheckerService.create({
      userAbility,
      model: batch.targetUid,
    });
    if (relChecker.cannot.read()) {
      continue;
    }

    const isLocalized = relModelDef.pluginOptions?.i18n?.localized === true;
    const hasDraftAndPublish = relModelDef.options?.draftAndPublish !== false;
    const mainFieldName = resolveModelMainField(relModelDef);
    const fields = buildMinimalRelationFields(relModelDef, mainFieldName, isLocalized);
    const needsLocaleLookup =
      isLocalized && Boolean(targetLocale) && (batch.requiresLocaleResolution || sourceLocale !== targetLocale);

    const permissionQuery = relChecker.sanitizedQuery?.read
      ? await relChecker.sanitizedQuery.read({ filters: { id: { $in: batch.ids } } })
      : { filters: { id: { $in: batch.ids } } };

    const sanitizedQuery: Record<string, unknown> = {
      ...permissionQuery,
      fields,
      ...(isLocalized ? { locale: 'all' } : {}),
      ...(needsLocaleLookup ? { populate: { localizations: { fields } } } : {}),
    };

    const rawRows = await strapi.entityService.findMany(batch.targetUid, sanitizedQuery);
    const targetMap: Record<string, RelationTargetRefItem> = {};
    const missingLocaleSet = new Set<string>();
    relationsByTarget[batch.targetUid] = targetMap;
    missingLocalizationKeys[batch.targetUid] = missingLocaleSet;

    for (const row of normalizeFindManyResult(rawRows)) {
      if (relChecker.cannot.read(row)) {
        continue;
      }
      const sourceId = typeof row['id'] === 'number' ? row['id'] : Number(row['id']);
      if (!Number.isFinite(sourceId)) {
        continue;
      }

      if (needsLocaleLookup && targetLocale && row['locale'] !== targetLocale) {
        const localizations = Array.isArray(row['localizations'])
          ? row['localizations'].filter(isRecord)
          : [];
        const counterpart = localizations.find((loc) => loc['locale'] === targetLocale);
        if (counterpart && relChecker.can.read(counterpart)) {
          const sanitizedCounterpart = await relChecker.sanitizeOutput(counterpart);
          const item = toRelationTargetRefItem(
            sanitizedCounterpart,
            mainFieldName,
            hasDraftAndPublish,
            isLocalized,
          );
          if (item) {
            targetMap[String(sourceId)] = item;
            continue;
          }
        }
        missingLocaleSet.add(String(sourceId));
        continue;
      }

      const sanitizedRow = await relChecker.sanitizeOutput(row);
      const item = toRelationTargetRefItem(
        sanitizedRow,
        mainFieldName,
        hasDraftAndPublish,
        isLocalized,
      );
      if (item) {
        targetMap[String(sourceId)] = item;
      }
    }
  }

  const normalizedRefs: ExternalRef[] = externalRefs.map((ref) => {
    if (ref.kind !== 'relation') {
      return ref;
    }
    const relModelDef = strapi.contentTypes[ref.targetUid];
    if (!relModelDef) {
      return ref;
    }
    const isLocalizedTarget = relModelDef.pluginOptions?.i18n?.localized === true;
    return isLocalizedTarget === ref.isLocalizedTarget ? ref : { ...ref, isLocalizedTarget };
  });

  const reconciled = reconcileResolvedReferences({
    externalRefs: normalizedRefs,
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
  };
}
