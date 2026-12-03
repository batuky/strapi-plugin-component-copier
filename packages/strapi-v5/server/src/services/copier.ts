import {
  buildSlotPopulate,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_HISTORY_ITEMS,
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
});

export default copierService;
