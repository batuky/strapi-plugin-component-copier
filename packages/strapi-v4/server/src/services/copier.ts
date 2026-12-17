import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_HISTORY_ITEMS,
  copySlotItem,
  isPlainObject,
  mergePermissionQuery,
  type CopyPort,
  type SlotCopyResult,
} from '@strapi-plugin-component-copier/core';
import type { ComponentCopierPluginConfig } from '../config';
import { buildSchemaRegistryFromStrapi } from '../schema';
import { createV4MainFieldLookup } from './main-field';
import {
  resolveExternalReferences,
  type ResolveServiceParams,
  type ResolveServiceResult,
} from './resolve';
import type {
  CopyComponentRequestBody,
  StrapiV4Instance,
  StrapiV4PermissionChecker,
} from '../types';

export type CopyServiceResult =
  | (Extract<SlotCopyResult, { ok: true }> & { maxHistoryItems: number })
  | Extract<SlotCopyResult, { ok: false }>;

export interface CopyServiceParams extends CopyComponentRequestBody {
  /** The editor's Content Manager permission checker for `modelUid`, already past model-level read RBAC. */
  permissionChecker: StrapiV4PermissionChecker;
}

export interface CopierService {
  getConfig: () => ComponentCopierPluginConfig;
  copyComponent: (params: CopyServiceParams) => Promise<CopyServiceResult>;
  resolveReferences: (params: ResolveServiceParams) => Promise<ResolveServiceResult>;
}

interface V4CopyPortOptions {
  modelUid: string;
  entryId?: string | number;
  locale?: string | null;
  permissionChecker: StrapiV4PermissionChecker;
}

/** The Strapi v4 copy port: entityService reads under the editor's Content Manager permissions. */
export function createV4CopyPort(
  strapi: StrapiV4Instance,
  { modelUid, entryId, locale, permissionChecker }: V4CopyPortOptions,
): CopyPort {
  const registry = buildSchemaRegistryFromStrapi(strapi);
  const isSingleType = strapi.contentTypes[modelUid]?.kind === 'singleType';
  let permissionQuery: Promise<Record<string, unknown>> | undefined;
  let stripPermissionOnlyData = <T extends Record<string, unknown>>(entry: T): T => entry;

  // Obtain row-level permission filters without passing server-built populate through
  // Strapi v4's query sanitizer (matching @strapi/plugin-content-manager's own controller,
  // and avoiding traverseQueryFields mutating nested media `fields` into sparse arrays).
  const readPermissionQuery = () =>
    (permissionQuery ??= permissionChecker.sanitizedQuery?.read
      ? permissionChecker.sanitizedQuery.read({})
      : Promise.resolve({}));

  return {
    strapiMajor: 4,
    registry,
    async fetchSourceEntry(populate) {
      const merged = mergePermissionQuery({
        permissionQuery: await readPermissionQuery(),
        ownPopulate: populate,
        modelAttributes: registry.contentTypes[modelUid]?.attributes,
        registry,
      });
      stripPermissionOnlyData = merged.stripPermissionOnlyData;
      const params = merged.query;
      if (isSingleType) {
        const result = await strapi.entityService.findMany(modelUid, {
          ...params,
          ...(locale ? { locale } : {}),
        });
        if (Array.isArray(result)) {
          return result[0] ?? null;
        }
        return isPlainObject(result) ? result : null;
      }
      if (entryId === undefined) {
        return null;
      }
      return strapi.entityService.findOne(modelUid, entryId, params);
    },
    canReadEntry: (entry) => !permissionChecker.cannot.read(entry),
    // Strapi v4 CASL rules store leaf paths for components (e.g. "metadata.metaTitle"), not the
    // bare component attribute name, so sanitizeOutput (not cannot.read(entry, slot)) is the
    // canonical field-level check, matching @strapi/plugin-content-manager's own controller.
    sanitizeOutput: async (entry) =>
      stripPermissionOnlyData(await permissionChecker.sanitizeOutput(entry)),
    mainFieldFor: createV4MainFieldLookup(strapi),
  };
}

function readPositiveIntConfig(
  strapi: StrapiV4Instance,
  key: 'maxDepth' | 'maxHistoryItems',
  fallback: number,
): number {
  const fromPlugin = strapi.plugin('component-copier')?.config?.<number>(key);
  if (typeof fromPlugin === 'number' && Number.isInteger(fromPlugin) && fromPlugin >= 1) {
    return fromPlugin;
  }
  const fromConfig = strapi.config?.get<number>(`plugin.component-copier.${key}`);
  if (typeof fromConfig === 'number' && Number.isInteger(fromConfig) && fromConfig >= 1) {
    return fromConfig;
  }
  return fallback;
}

function resolvePluginConfig(strapi: StrapiV4Instance): ComponentCopierPluginConfig {
  return {
    maxDepth: readPositiveIntConfig(strapi, 'maxDepth', DEFAULT_MAX_DEPTH),
    maxHistoryItems: readPositiveIntConfig(strapi, 'maxHistoryItems', DEFAULT_MAX_HISTORY_ITEMS),
  };
}

export default ({ strapi }: { strapi: StrapiV4Instance }): CopierService => ({
  getConfig(): ComponentCopierPluginConfig {
    return resolvePluginConfig(strapi);
  },

  async copyComponent(params: CopyServiceParams): Promise<CopyServiceResult> {
    const { permissionChecker, entryId, ...request } = params;
    const { maxDepth, maxHistoryItems } = resolvePluginConfig(strapi);
    const port = createV4CopyPort(strapi, {
      modelUid: request.modelUid,
      ...(entryId !== undefined ? { entryId } : {}),
      ...(request.locale !== undefined ? { locale: request.locale } : {}),
      permissionChecker,
    });
    const result = await copySlotItem(request, { maxDepth }, port);
    return result.ok ? { ...result, maxHistoryItems } : result;
  },

  async resolveReferences(params: ResolveServiceParams): Promise<ResolveServiceResult> {
    return resolveExternalReferences(strapi, params);
  },
});
