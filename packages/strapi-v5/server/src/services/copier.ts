import {
  buildSlotPopulate,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_HISTORY_ITEMS,
  MEDIA_POPULATE_FIELDS,
  planExternalReferenceResolution,
  reconcileResolvedReferences,
  sanitizeComponentSnapshot,
  type ClipboardItemV1,
  type ContentTypeSchema,
  type CopierWarning,
  type DocumentStatus,
  type ExternalRef,
  type MediaAssetMetadata,
  type RelationTargetRefItem,
  type SlotKind,
} from '@strapi-plugin-component-copier/core';
import type { ComponentCopierPluginConfig } from '../config';
import {
  normalizeRegistryFromStrapi,
  type StrapiPermissionChecker,
  type StrapiV5Runtime,
} from '../types';

export interface CopyFromDocumentParams {
  modelUid: string;
  documentId?: string;
  slotName: string;
  slotKind: SlotKind;
  index?: number;
  locale?: string | null;
  status?: DocumentStatus;
  sourceOrigin: string;
  permissionChecker: StrapiPermissionChecker;
}

export type CopyFromDocumentResult =
  | { ok: true; item: ClipboardItemV1; warnings: CopierWarning[] }
  | { ok: false; status: 400 | 403 | 404; message: string };

export interface ResolveExternalReferencesParams {
  targetModelUid: string;
  sourceLocale: string | null;
  targetLocale: string | null;
  targetStatus?: DocumentStatus;
  externalRefs: ExternalRef[];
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
function toMediaAssetMetadata(raw: Record<string, unknown>): MediaAssetMetadata | null {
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
    meta.formats = isRecord(raw['formats']) ? { ...raw['formats'] } : null;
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

const copierService = ({ strapi }: { strapi: StrapiV5Runtime }) => ({
  getConfig(): ComponentCopierPluginConfig {
    const raw = strapi.config.get<Partial<ComponentCopierPluginConfig>>('plugin::component-copier', {});
    return {
      maxDepth:
        typeof raw?.maxDepth === 'number' && Number.isInteger(raw.maxDepth) && raw.maxDepth > 0
          ? raw.maxDepth
          : DEFAULT_MAX_DEPTH,
      maxHistoryItems:
        typeof raw?.maxHistoryItems === 'number' &&
        Number.isInteger(raw.maxHistoryItems) &&
        raw.maxHistoryItems > 0
          ? raw.maxHistoryItems
          : DEFAULT_MAX_HISTORY_ITEMS,
    };
  },

  async copyFromDocument(params: CopyFromDocumentParams): Promise<CopyFromDocumentResult> {
    const {
      modelUid,
      documentId,
      slotName,
      slotKind,
      index,
      locale,
      status,
      sourceOrigin,
      permissionChecker,
    } = params;

    const registry = normalizeRegistryFromStrapi(strapi);
    const modelSchema = registry.contentTypes[modelUid];
    if (!modelSchema) {
      return {
        ok: false,
        status: 404,
        message: `Content type "${modelUid}" was not found.`,
      };
    }

    const slotAttr = modelSchema.attributes[slotName];
    if (!slotAttr || (slotAttr.type !== 'component' && slotAttr.type !== 'dynamiczone')) {
      return {
        ok: false,
        status: 404,
        message: `Component Slot "${slotName}" does not exist on "${modelUid}".`,
      };
    }

    const expectedKind: SlotKind =
      slotAttr.type === 'dynamiczone'
        ? 'dynamiczone'
        : slotAttr.repeatable
          ? 'repeatable'
          : 'single';
    if (expectedKind !== slotKind) {
      return {
        ok: false,
        status: 400,
        message: `Component Slot "${slotName}" has kind "${expectedKind}", not "${slotKind}".`,
      };
    }

    if (slotKind !== 'single' && (typeof index !== 'number' || !Number.isInteger(index) || index < 0)) {
      return {
        ok: false,
        status: 400,
        message: `A non-negative integer "index" is required for ${slotKind} slot "${slotName}".`,
      };
    }

    const pluginConfig = this.getConfig();
    const { populate, warnings: populateWarnings } = buildSlotPopulate({
      registry,
      modelUid,
      slotName,
      maxDepth: pluginConfig.maxDepth,
      strapiMajor: 5,
    });

    const isLocalizedModel = modelSchema.pluginOptions?.i18n?.localized === true;
    const hasDraftAndPublish = modelSchema.options?.draftAndPublish !== false;
    const effectiveStatus: DocumentStatus | undefined = hasDraftAndPublish
      ? (status ?? 'draft')
      : undefined;

    const baseQuery: Record<string, unknown> = {
      populate,
      ...(isLocalizedModel && typeof locale === 'string' && locale.length > 0 ? { locale } : {}),
      ...(effectiveStatus !== undefined ? { status: effectiveStatus } : {}),
    };

    const sanitizedQuery = await permissionChecker.sanitizedQuery.read(baseQuery);
    const docsApi = strapi.documents(modelUid);

    const rawDoc =
      typeof documentId === 'string' && documentId.length > 0
        ? await docsApi.findOne({
            ...sanitizedQuery,
            documentId,
          })
        : await docsApi.findFirst(sanitizedQuery);

    if (!rawDoc) {
      return {
        ok: false,
        status: 404,
        message: `Source Entry was not found for "${modelUid}".`,
      };
    }

    if (permissionChecker.cannot.read(rawDoc)) {
      return {
        ok: false,
        status: 403,
        message: 'You do not have permission to read this Source Entry.',
      };
    }

    const safeDoc = await permissionChecker.sanitizeOutput(rawDoc);
    const slotData = safeDoc[slotName];

    let rawComponent: Record<string, unknown> | null = null;
    let componentUid: string | null = null;

    if (slotKind === 'single') {
      if (!isRecord(slotData)) {
        return {
          ok: false,
          status: 404,
          message: `Single Component slot "${slotName}" is empty on Source Entry.`,
        };
      }
      rawComponent = slotData;
      componentUid = slotAttr.type === 'component' ? slotAttr.component : null;
    } else {
      if (!Array.isArray(slotData) || index === undefined || index >= slotData.length) {
        return {
          ok: false,
          status: 404,
          message: `Component item at index ${String(index)} was not found in slot "${slotName}".`,
        };
      }
      const entry = slotData[index];
      if (!isRecord(entry)) {
        return {
          ok: false,
          status: 404,
          message: `Component item at index ${index} in slot "${slotName}" is invalid.`,
        };
      }
      rawComponent = entry;
      if (slotKind === 'dynamiczone') {
        componentUid = typeof entry['__component'] === 'string' ? entry['__component'] : null;
      } else {
        componentUid = slotAttr.type === 'component' ? slotAttr.component : null;
      }
    }

    if (!componentUid) {
      return {
        ok: false,
        status: 404,
        message: `Could not determine component UID for slot "${slotName}".`,
      };
    }

    const effectiveLocale =
      isLocalizedModel
        ? typeof safeDoc['locale'] === 'string'
          ? safeDoc['locale']
          : (locale ?? null)
        : null;

    const { item, warnings: sanitizeWarnings } = sanitizeComponentSnapshot({
      registry,
      componentUid,
      rawComponent,
      strapiMajor: 5,
      sourceOrigin,
      sourceModelUid: modelUid,
      sourceSlot: slotName,
      sourceSlotKind: slotKind,
      sourceLocale: effectiveLocale,
      ...(effectiveStatus !== undefined ? { sourceStatus: effectiveStatus } : {}),
      maxDepth: pluginConfig.maxDepth,
    });

    return {
      ok: true,
      item,
      warnings: [...populateWarnings, ...sanitizeWarnings],
    };
  },

  async resolveExternalReferences(
    params: ResolveExternalReferencesParams,
  ): Promise<ResolveExternalReferencesResult> {
    const {
      targetModelUid,
      sourceLocale,
      targetLocale,
      targetStatus,
      externalRefs,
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

    if (plan.mediaIds.length > 0 && strapi.db?.query) {
      const files = await strapi.db.query('plugin::upload.file').findMany({
        where: { id: { $in: plan.mediaIds } },
        select: [...MEDIA_POPULATE_FIELDS],
      });
      for (const file of files) {
        if (!isRecord(file)) {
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

      const mainFieldName = resolveTargetMainFieldName(targetSchema);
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
      const query = await relPermissionChecker.sanitizedQuery.read({
        filters,
        fields,
        ...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
        ...(effectiveStatus !== undefined ? { status: effectiveStatus } : {}),
      });

      const foundDocs = await docsApi.findMany(query);
      const targetMap: Record<string, RelationTargetRefItem> = {};

      for (const rawDoc of foundDocs) {
        if (!isRecord(rawDoc) || relPermissionChecker.cannot.read(rawDoc)) {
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
          const sourceCheckQuery = await relPermissionChecker.sanitizedQuery.read({
            filters: { documentId: { $in: unresolvedDocIds } },
            fields: ['id', 'documentId'],
            locale: sourceLocale,
          });
          const existingInSource = await docsApi.findMany(sourceCheckQuery);
          const missingKeys: string[] = [];
          for (const rawSourceDoc of existingInSource) {
            if (!isRecord(rawSourceDoc) || relPermissionChecker.cannot.read(rawSourceDoc)) {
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
  },
});

export default copierService;
