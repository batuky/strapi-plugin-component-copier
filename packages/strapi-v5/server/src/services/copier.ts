import {
  copySlotItem,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_HISTORY_ITEMS,
  mergePermissionQuery,
  type CopyPort,
  type DocumentStatus,
  type SlotCopyResult,
} from '@strapi-plugin-component-copier/core';
import type { ComponentCopierPluginConfig } from '../config';
import {
  normalizeRegistryFromStrapi,
  type CopyEndpointBody,
  type StrapiPermissionChecker,
  type StrapiV5Runtime,
} from '../types';
import { createV5MainFieldLookup } from './main-field';
import {
  resolveExternalReferences,
  type ResolveExternalReferencesParams,
  type ResolveExternalReferencesResult,
} from './resolve';

export type { ResolveExternalReferencesParams, ResolveExternalReferencesResult };

export interface CopyFromDocumentParams extends CopyEndpointBody {
  /** The editor's Content Manager permission checker for `modelUid`, already past model-level read RBAC. */
  permissionChecker: StrapiPermissionChecker;
}

export type CopyFromDocumentResult =
  | (Extract<SlotCopyResult, { ok: true }> & { maxHistoryItems: number })
  | Extract<SlotCopyResult, { ok: false }>;

interface V5CopyPortOptions {
  modelUid: string;
  documentId?: string;
  locale?: string | null;
  status?: DocumentStatus;
  permissionChecker: StrapiPermissionChecker;
}

/**
 * The Strapi v5 copy port: Document Service reads under the editor's Content Manager
 * permissions, scoped to the requested locale (localized models only) and draft/published
 * status (draft-and-publish models only, defaulting to draft).
 */
export function createV5CopyPort(
  strapi: StrapiV5Runtime,
  { modelUid, documentId, locale, status, permissionChecker }: V5CopyPortOptions,
): CopyPort {
  const registry = normalizeRegistryFromStrapi(strapi);
  const model = registry.contentTypes[modelUid];
  const isLocalized = model?.pluginOptions?.i18n?.localized === true;
  const sourceStatus: DocumentStatus | undefined =
    model && model.options?.draftAndPublish !== false ? (status ?? 'draft') : undefined;

  // Obtain the permission query BEFORE attaching server-built populate, so the query
  // sanitizer never sees (or rewrites) the populate tree.
  let permissionQuery: Promise<Record<string, unknown>> | undefined;
  let stripPermissionOnlyData = <T extends Record<string, unknown>>(entry: T): T => entry;
  const readPermissionQuery = () =>
    (permissionQuery ??= permissionChecker.sanitizedQuery.read({
      ...(isLocalized && typeof locale === 'string' && locale.length > 0 ? { locale } : {}),
      ...(sourceStatus !== undefined ? { status: sourceStatus } : {}),
    }));

  return {
    strapiMajor: 5,
    registry,
    async fetchSourceEntry(populate) {
      const merged = mergePermissionQuery({
        permissionQuery: await readPermissionQuery(),
        ownPopulate: populate,
        ...(model?.attributes ? { modelAttributes: model.attributes } : {}),
        registry,
      });
      stripPermissionOnlyData = merged.stripPermissionOnlyData;
      const query = merged.query;
      const docs = strapi.documents(modelUid);
      return typeof documentId === 'string' && documentId.length > 0
        ? docs.findOne({ ...query, documentId })
        : docs.findFirst(query);
    },
    canReadEntry: (entry) => !permissionChecker.cannot.read(entry),
    sanitizeOutput: async (entry) =>
      stripPermissionOnlyData(await permissionChecker.sanitizeOutput(entry)),
    mainFieldFor: createV5MainFieldLookup(strapi),
    ...(sourceStatus !== undefined ? { sourceStatus } : {}),
  };
}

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
    const { permissionChecker, documentId, status, ...request } = params;
    const { maxDepth, maxHistoryItems } = this.getConfig();
    const port = createV5CopyPort(strapi, {
      modelUid: request.modelUid,
      ...(documentId !== undefined ? { documentId } : {}),
      ...(request.locale !== undefined ? { locale: request.locale } : {}),
      ...(status !== undefined ? { status } : {}),
      permissionChecker,
    });
    const result = await copySlotItem(request, { maxDepth }, port);
    return result.ok ? { ...result, maxHistoryItems } : result;
  },

  async resolveExternalReferences(
    params: ResolveExternalReferencesParams,
  ): Promise<ResolveExternalReferencesResult> {
    return resolveExternalReferences(strapi, params);
  },
});

export default copierService;
