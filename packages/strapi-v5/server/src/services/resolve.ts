import {
  isPlainObject,
  MEDIA_POPULATE_FIELDS,
  mergePermissionQuery,
  resolveMainField,
  resolveReferences,
  toMediaAssetMetadata,
  type DocumentStatus,
  type ExternalRef,
  type MediaAssetMetadata,
  type ReferenceResolutionResult,
  type RelationTargetRefItem,
  type RelationTargetStatus,
  type ResolvePort,
} from '@strapi-plugin-component-copier/core';
import {
  normalizeRegistryFromStrapi,
  type StrapiPermissionChecker,
  type StrapiV5Runtime,
} from '../types';
import { createV5MainFieldLookup } from './main-field';

export interface ResolveExternalReferencesParams {
  targetModelUid: string;
  componentUid?: string;
  sourceLocale: string | null;
  targetLocale: string | null;
  targetStatus?: DocumentStatus;
  externalRefs: ExternalRef[];
  userAbility: unknown;
}

export type ResolveExternalReferencesResult = ReferenceResolutionResult;

interface PermissionCheckerService {
  create: (params: { userAbility: unknown; model: string }) => StrapiPermissionChecker;
}

interface DocumentMetadataService {
  getManyAvailableStatus?: (
    uid: string,
    documents: Array<Record<string, unknown>>,
  ) => Promise<Record<string, unknown>[]>;
  getStatus?: (
    version: Record<string, unknown>,
    otherDocumentStatuses?: Array<Record<string, unknown>>,
  ) => unknown;
}

const UPLOAD_FILE_UID = 'plugin::upload.file';
const AVAILABLE_STATUS_SCALAR_FIELDS = [
  'id',
  'documentId',
  'locale',
  'updatedAt',
  'createdAt',
  'publishedAt',
] as const;

function isRelationTargetStatus(value: unknown): value is RelationTargetStatus {
  return value === 'draft' || value === 'published' || value === 'modified';
}

function getDocumentMetadataService(strapi: StrapiV5Runtime): DocumentMetadataService | null {
  try {
    const service = strapi.plugin('content-manager').service('document-metadata');
    return isPlainObject(service) ? (service as DocumentMetadataService) : null;
  } catch {
    return null;
  }
}

/**
 * Mirrors Strapi v5 Content Manager's `document-metadata.getStatus`:
 * compares the draft and published versions for the same documentId + locale.
 */
function computeDocumentStatus(
  version: Record<string, unknown>,
  otherDocumentStatuses?: Array<Record<string, unknown>>,
): RelationTargetStatus {
  let draftVersion: Record<string, unknown> | undefined;
  let publishedVersion: Record<string, unknown> | undefined;
  if (version['publishedAt']) {
    publishedVersion = version;
  } else {
    draftVersion = version;
  }

  const otherVersion = otherDocumentStatuses?.[0];
  if (otherVersion?.['publishedAt']) {
    publishedVersion = otherVersion;
  } else if (otherVersion) {
    draftVersion = otherVersion;
  }

  if (!draftVersion) {
    return 'published';
  }
  if (!publishedVersion) {
    return 'draft';
  }

  const draftUpdatedAt = draftVersion['updatedAt']
    ? new Date(String(draftVersion['updatedAt'])).getTime()
    : 0;
  const publishedUpdatedAt = publishedVersion['updatedAt']
    ? new Date(String(publishedVersion['updatedAt'])).getTime()
    : 0;
  return draftUpdatedAt > publishedUpdatedAt ? 'modified' : 'published';
}

async function fetchAvailableStatusesFallback(
  strapi: StrapiV5Runtime,
  uid: string,
  documents: Array<Record<string, unknown>>,
): Promise<Record<string, unknown>[]> {
  if (!documents.length || !strapi.db?.query) {
    return [];
  }
  const isPublishedInput = documents[0]!['publishedAt'] !== null;
  const locales = documents
    .map((d) => d['locale'])
    .filter((l): l is string => typeof l === 'string' && l.length > 0);
  const where: Record<string, unknown> = {
    documentId: {
      $in: documents
        .map((d) => d['documentId'])
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    },
    publishedAt: {
      $null: isPublishedInput,
    },
  };
  if (locales.length === documents.length) {
    where['locale'] = { $in: locales };
  } else if (locales.length > 0) {
    where['$or'] = [{ locale: { $in: locales } }, { locale: { $null: true } }];
  }
  return strapi.db.query(uid).findMany({
    where,
    select: [...AVAILABLE_STATUS_SCALAR_FIELDS],
  });
}

async function attachPublicationStatuses(
  strapi: StrapiV5Runtime,
  targetUid: string,
  surviving: Array<{ item: RelationTargetRefItem; version: Record<string, unknown> }>,
): Promise<void> {
  if (surviving.length === 0) {
    return;
  }

  const documentMetadata = getDocumentMetadataService(strapi);
  const docsWithDocumentId = surviving
    .map((entry) => entry.version)
    .filter(
      (version) => typeof version['documentId'] === 'string' && version['documentId'].length > 0,
    );

  const counterparts =
    docsWithDocumentId.length > 0
      ? typeof documentMetadata?.getManyAvailableStatus === 'function'
        ? await documentMetadata.getManyAvailableStatus(targetUid, docsWithDocumentId)
        : await fetchAvailableStatusesFallback(strapi, targetUid, docsWithDocumentId)
      : [];

  const byDocumentId = new Map<string, Array<Record<string, unknown>>>();
  for (const row of counterparts) {
    if (!isPlainObject(row) || typeof row['documentId'] !== 'string' || !row['documentId']) {
      continue;
    }
    const existing = byDocumentId.get(row['documentId']);
    if (existing) {
      existing.push(row);
    } else {
      byDocumentId.set(row['documentId'], [row]);
    }
  }

  for (const { item, version } of surviving) {
    const docId = typeof version['documentId'] === 'string' ? version['documentId'] : undefined;
    const candidates = docId ? (byDocumentId.get(docId) ?? []) : [];
    const docLocale = version['locale'];
    const availableStatuses =
      typeof docLocale === 'string' && docLocale.length > 0
        ? candidates.filter((candidate) => candidate['locale'] === docLocale)
        : candidates;

    const rawStatus =
      typeof documentMetadata?.getStatus === 'function'
        ? documentMetadata.getStatus(version, availableStatuses)
        : computeDocumentStatus(version, availableStatuses);
    if (isRelationTargetStatus(rawStatus)) {
      item.status = rawStatus;
    }
  }
}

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
    if (!fields.includes('publishedAt')) {
      fields.push('publishedAt');
    }
    if (!fields.includes('updatedAt')) {
      fields.push('updatedAt');
    }
  }
  if (isLocalized && !fields.includes('locale')) {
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
  } else if (typeof rawMain === 'number' && Number.isFinite(rawMain)) {
    item.mainField = String(rawMain);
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
    mainFieldFor: createV5MainFieldLookup(strapi),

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

    async findRelationTargets({
      targetUid,
      mainFieldName: requestedMainField,
      ids,
      documentIds,
      localized,
      sourceLocale,
      targetLocale,
      status,
    }) {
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

      const hasDraftAndPublish = targetSchema.options?.draftAndPublish === true;
      const lookupStatus = hasDraftAndPublish ? (status ?? 'draft') : undefined;
      // Without Locale Resolution, a target is looked up in the locale it was recorded in.
      const lookupLocale = localized ? (targetLocale ?? sourceLocale ?? undefined) : undefined;
      const mainFieldName = requestedMainField ?? resolveMainField(targetSchema);

      const permissionQuery = await checker.sanitizedQuery.read({
        filters: useDocumentIds ? { documentId: { $in: documentIds } } : { id: { $in: ids } },
        ...(lookupLocale !== undefined ? { locale: lookupLocale } : {}),
        ...(lookupStatus !== undefined ? { status: lookupStatus } : {}),
      });
      const merged = mergePermissionQuery({
        permissionQuery,
        ownFields: buildMinimalRelationFields(mainFieldName, hasDraftAndPublish, localized),
        modelAttributes: targetSchema.attributes,
        registry,
      });
      const rows = await docsApi.findMany(merged.query);

      const surviving: Array<{ item: RelationTargetRefItem; version: Record<string, unknown> }> = [];
      for (const row of rows) {
        if (!isPlainObject(row) || checker.cannot.read(row)) {
          continue;
        }
        const sanitized = merged.stripPermissionOnlyData(await checker.sanitizeOutput(row));
        const item = toRelationTargetRefItem(sanitized, mainFieldName);
        if (!item) {
          continue;
        }
        if (hasDraftAndPublish) {
          surviving.push({
            item,
            version: {
              documentId: row['documentId'],
              locale: row['locale'] ?? null,
              publishedAt: row['publishedAt'] ?? null,
              updatedAt: row['updatedAt'],
            },
          });
        }
        if (useDocumentIds && item.documentId) {
          found[item.documentId] = item;
        } else if (item.id !== undefined) {
          found[String(item.id)] = item;
        }
      }

      if (hasDraftAndPublish && surviving.length > 0) {
        await attachPublicationStatuses(strapi, targetUid, surviving);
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
      const mergedSource = mergePermissionQuery({
        permissionQuery: sourceQuery,
        ownFields: ['id', 'documentId'],
        modelAttributes: targetSchema.attributes,
        registry,
      });
      const sourceRows = await docsApi.findMany(mergedSource.query);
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

export async function resolveExternalReferences(
  strapi: StrapiV5Runtime,
  params: ResolveExternalReferencesParams,
): Promise<ResolveExternalReferencesResult> {
  const {
    targetModelUid,
    componentUid,
    sourceLocale,
    targetLocale,
    targetStatus,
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
      ...(targetStatus !== undefined ? { status: targetStatus } : {}),
    },
    createV5ResolvePort(strapi, { userAbility }),
  );
}
