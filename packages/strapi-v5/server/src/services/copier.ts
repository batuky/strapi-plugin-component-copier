import {
  buildSlotPopulate,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_HISTORY_ITEMS,
  isPlainObject,
  sanitizeComponentSnapshot,
  type ClipboardItemV1,
  type CopierWarning,
  type DocumentStatus,
  type SlotKind,
} from '@strapi-plugin-component-copier/core';
import type { ComponentCopierPluginConfig } from '../config';
import {
  normalizeRegistryFromStrapi,
  type StrapiPermissionChecker,
  type StrapiV5Runtime,
} from '../types';
import {
  resolveExternalReferences,
  type ResolveExternalReferencesParams,
  type ResolveExternalReferencesResult,
} from './resolve';

export type { ResolveExternalReferencesParams, ResolveExternalReferencesResult };

export interface CopyFromDocumentParams {
  modelUid: string;
  documentId?: string;
  slotName: string;
  slotKind: SlotKind;
  index?: number;
  componentUid?: string;
  locale?: string | null;
  status?: DocumentStatus;
  sourceOrigin: string;
  permissionChecker: StrapiPermissionChecker;
}

export type CopyFromDocumentResult =
  | {
      ok: true;
      item: ClipboardItemV1;
      warnings: CopierWarning[];
      maxHistoryItems: number;
    }
  | { ok: false; status: 400 | 403 | 404; message: string };

const copierService = ({ strapi }: { strapi: StrapiV5Runtime }) => ({
  getConfig(): ComponentCopierPluginConfig {
    const raw = strapi.config.get<Partial<ComponentCopierPluginConfig>>(
      'plugin::component-copier',
      {},
    );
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
      componentUid: componentUidHint,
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

    if (
      slotKind !== 'single' &&
      (typeof index !== 'number' || !Number.isInteger(index) || index < 0)
    ) {
      return {
        ok: false,
        status: 400,
        message: `A non-negative integer "index" is required for ${slotKind} slot "${slotName}".`,
      };
    }

    const pluginConfig = this.getConfig();
    const validHint =
      slotKind === 'dynamiczone' &&
      slotAttr.type === 'dynamiczone' &&
      typeof componentUidHint === 'string' &&
      slotAttr.components.includes(componentUidHint)
        ? componentUidHint
        : undefined;

    const { populate } = buildSlotPopulate({
      registry,
      modelUid,
      slotName,
      maxDepth: pluginConfig.maxDepth,
      strapiMajor: 5,
      ...(validHint ? { targetComponentUids: [validHint] } : {}),
    });

    const isLocalizedModel = modelSchema.pluginOptions?.i18n?.localized === true;
    const hasDraftAndPublish = modelSchema.options?.draftAndPublish !== false;
    const effectiveStatus: DocumentStatus | undefined = hasDraftAndPublish
      ? (status ?? 'draft')
      : undefined;

    // Run permission query sanitization BEFORE attaching server-built populate
    const permissionQuery = await permissionChecker.sanitizedQuery.read({
      ...(isLocalizedModel && typeof locale === 'string' && locale.length > 0 ? { locale } : {}),
      ...(effectiveStatus !== undefined ? { status: effectiveStatus } : {}),
    });

    const docsApi = strapi.documents(modelUid);
    const fetchDocument = async (slotPopulate: Record<string, unknown>) => {
      const query: Record<string, unknown> = {
        ...permissionQuery,
        populate: slotPopulate,
      };
      return typeof documentId === 'string' && documentId.length > 0
        ? docsApi.findOne({ ...query, documentId })
        : docsApi.findFirst(query);
    };

    let rawDoc = await fetchDocument(populate);

    if (!rawDoc) {
      return {
        ok: false,
        status: 404,
        message: `Source Entry was not found for "${modelUid}".`,
      };
    }

    // If the client's DZ componentUid hint was stale (e.g. unsaved form reorder), re-fetch the persisted UID
    if (validHint && slotKind === 'dynamiczone' && index !== undefined) {
      const rawList = rawDoc[slotName];
      const rawEntry = Array.isArray(rawList) ? rawList[index] : undefined;
      const persistedUid =
        isPlainObject(rawEntry) && typeof rawEntry['__component'] === 'string'
          ? rawEntry['__component']
          : undefined;
      if (persistedUid && persistedUid !== validHint) {
        const { populate: exactPopulate } = buildSlotPopulate({
          registry,
          modelUid,
          slotName,
          maxDepth: pluginConfig.maxDepth,
          strapiMajor: 5,
          targetComponentUids: [persistedUid],
        });
        rawDoc = await fetchDocument(exactPopulate);
        if (!rawDoc) {
          return {
            ok: false,
            status: 404,
            message: `Source Entry was not found for "${modelUid}".`,
          };
        }
      }
    }

    if (permissionChecker.cannot.read(rawDoc)) {
      return {
        ok: false,
        status: 403,
        message: 'You do not have permission to read this Source Entry.',
      };
    }

    const safeDoc = await permissionChecker.sanitizeOutput(rawDoc);
    const rawSlotData = rawDoc[slotName];
    const slotData = safeDoc[slotName];

    if (rawSlotData !== null && rawSlotData !== undefined && slotData === undefined) {
      return {
        ok: false,
        status: 403,
        message: `You do not have permission to read Component Slot "${slotName}".`,
      };
    }

    let rawComponent: Record<string, unknown> | null = null;
    let componentUid: string | null = null;

    if (slotKind === 'single') {
      if (!isPlainObject(slotData)) {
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
      if (!isPlainObject(entry)) {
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

    const effectiveLocale = isLocalizedModel
      ? typeof safeDoc['locale'] === 'string'
        ? safeDoc['locale']
        : (locale ?? null)
      : null;

    const { item, warnings } = sanitizeComponentSnapshot({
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
      warnings,
      maxHistoryItems: pluginConfig.maxHistoryItems,
    };
  },

  async resolveExternalReferences(
    params: ResolveExternalReferencesParams,
  ): Promise<ResolveExternalReferencesResult> {
    return resolveExternalReferences(strapi, params);
  },
});

export default copierService;
