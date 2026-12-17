import {
  isPlainObject,
  mergePermissionQuery,
  resolveMainField,
  resolveReferences,
  toMediaAssetMetadata as toBaseMediaAssetMetadata,
  type MediaAssetMetadata,
  type ReferenceResolutionResult,
  type RelationTargetRefItem,
  type ResolvePort,
} from '@strapi-plugin-component-copier/core';
import { buildSchemaRegistryFromStrapi } from '../schema';
import { createV4MainFieldLookup } from './main-field';
import type {
  ResolveReferencesRequestBody,
  StrapiV4Instance,
  StrapiV4ModelDefinition,
  StrapiV4PermissionCheckerService,
} from '../types';

export type ResolveServiceResult = ReferenceResolutionResult;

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

function toV4MediaAssetMetadata(raw: Record<string, unknown>): V4MediaAssetMetadata | null {
  const base = toBaseMediaAssetMetadata(raw);
  if (!base) {
    return null;
  }

  const meta: V4MediaAssetMetadata = { ...base };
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
  } else if (typeof mainValue === 'number' && Number.isFinite(mainValue)) {
    item.mainField = String(mainValue);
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
    return raw.filter(isPlainObject);
  }
  if (isPlainObject(raw)) {
    return [raw];
  }
  return [];
}

export interface V4ResolvePortOptions {
  userAbility: unknown;
}

/**
 * The v4 resolve port: Media Asset lookup under Media Library RBAC, and Relation Target lookup by
 * id under the Content Manager permission query, row-level RBAC and output sanitization, with the
 * target-locale counterpart found through `localizations`.
 */
export function createV4ResolvePort(
  strapi: StrapiV4Instance,
  { userAbility }: V4ResolvePortOptions,
): ResolvePort {
  const permissionCheckerService = strapi
    .plugin('content-manager')
    .service<StrapiV4PermissionCheckerService>('permission-checker');
  const registry = buildSchemaRegistryFromStrapi(strapi);

  return {
    registry,
    mainFieldFor: createV4MainFieldLookup(strapi),

    async findMediaAssets(ids) {
      if (!canReadMediaAssets(permissionCheckerService, userAbility)) {
        return [];
      }
      const rawFiles = await strapi.entityService.findMany(UPLOAD_FILE_UID, {
        filters: { id: { $in: ids } },
        fields: [...V4_MEDIA_RESOLVE_FIELDS],
      });
      const assets: MediaAssetMetadata[] = [];
      for (const file of normalizeFindManyResult(rawFiles)) {
        const meta = toV4MediaAssetMetadata(file);
        if (meta) {
          assets.push(meta);
        }
      }
      return assets;
    },

    async findRelationTargets({ targetUid, mainFieldName: requestedMainField, ids, localized, targetLocale }) {
      const found: Record<string, RelationTargetRefItem> = {};
      const missingLocalization: string[] = [];
      const modelDef = strapi.contentTypes[targetUid];
      if (!modelDef || ids.length === 0) {
        return { found, missingLocalization };
      }

      const checker = permissionCheckerService.create({ userAbility, model: targetUid });
      if (checker.cannot.read()) {
        return { found, missingLocalization };
      }

      const hasDraftAndPublish = modelDef.options?.draftAndPublish !== false;
      const mainFieldName = requestedMainField ?? resolveMainField(modelDef);
      const fields = buildMinimalRelationFields(modelDef, mainFieldName, localized);

      // Only filters go through sanitizedQuery.read: the v4 query sanitizer corrupts
      // server-built fields and populate.
      const filters = { filters: { id: { $in: ids } } };
      const permissionQuery = checker.sanitizedQuery?.read
        ? await checker.sanitizedQuery.read(filters)
        : filters;

      const modelAttributes = registry.contentTypes[targetUid]?.attributes;
      const permOnly = mergePermissionQuery({
        permissionQuery,
        ownFields: fields,
        ...(modelAttributes ? { modelAttributes } : {}),
        registry,
      });
      const ownPopulate = targetLocale
        ? {
            localizations: {
              fields: permOnly.fields ?? fields,
              ...(permOnly.populate !== undefined ? { populate: permOnly.populate } : {}),
            },
          }
        : undefined;
      const merged = ownPopulate
        ? mergePermissionQuery({
            permissionQuery,
            ownPopulate,
            ownFields: fields,
            ...(modelAttributes ? { modelAttributes } : {}),
            registry,
          })
        : permOnly;

      const toItem = async (row: Record<string, unknown>) =>
        toRelationTargetRefItem(
          permOnly.stripPermissionOnlyData(await checker.sanitizeOutput(row)),
          mainFieldName,
          hasDraftAndPublish,
          localized,
        );

      const rawRows = await strapi.entityService.findMany(targetUid, {
        ...merged.query,
        ...(localized ? { locale: 'all' } : {}),
      });

      for (const row of normalizeFindManyResult(rawRows)) {
        if (checker.cannot.read(row)) {
          continue;
        }
        const sourceId = typeof row['id'] === 'number' ? row['id'] : Number(row['id']);
        if (!Number.isFinite(sourceId)) {
          continue;
        }
        const key = String(sourceId);

        if (targetLocale && row['locale'] !== targetLocale) {
          const localizations = Array.isArray(row['localizations'])
            ? row['localizations'].filter(isPlainObject)
            : [];
          const counterpart = localizations.find((loc) => loc['locale'] === targetLocale);
          const item =
            counterpart && checker.can.read(counterpart) ? await toItem(counterpart) : null;
          if (item) {
            found[key] = item;
          } else {
            missingLocalization.push(key);
          }
          continue;
        }

        const item = await toItem(row);
        if (item) {
          found[key] = item;
        }
      }

      return { found, missingLocalization };
    },
  };
}

export async function resolveExternalReferences(
  strapi: StrapiV4Instance,
  params: ResolveServiceParams,
): Promise<ResolveServiceResult> {
  const {
    targetModelUid,
    componentUid,
    sourceLocale = null,
    targetLocale = null,
    externalRefs,
    userAbility,
  } = params;
  return resolveReferences(
    {
      targetModelUid,
      ...(componentUid !== undefined ? { componentUid } : {}),
      sourceLocale,
      targetLocale,
      externalRefs,
    },
    createV4ResolvePort(strapi, { userAbility }),
  );
}
