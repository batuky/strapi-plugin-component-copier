import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_HISTORY_ITEMS,
  buildSlotPopulate,
  isPlainObject,
  sanitizeComponentSnapshot,
  type ClipboardItemV1,
  type CopierWarning,
  type SlotKind,
} from '@strapi-plugin-component-copier/core';
import type { ComponentCopierPluginConfig } from '../config';
import { buildSchemaRegistryFromStrapi } from '../schema';
import {
  resolveExternalReferences,
  type ResolveServiceParams,
  type ResolveServiceResult,
} from './resolve';
import type {
  CopyComponentRequestBody,
  StrapiV4Instance,
  StrapiV4PermissionCheckerService,
} from '../types';

export type CopyServiceResult =
  | {
      ok: true;
      item: ClipboardItemV1;
      warnings: CopierWarning[];
      maxHistoryItems: number;
    }
  | {
      ok: false;
      status: 400 | 403 | 404;
      message: string;
    };

export interface CopyServiceParams extends CopyComponentRequestBody {
  userAbility: unknown;
}

export interface CopierService {
  getConfig: () => ComponentCopierPluginConfig;
  copyComponent: (params: CopyServiceParams) => Promise<CopyServiceResult>;
  resolveReferences: (params: ResolveServiceParams) => Promise<ResolveServiceResult>;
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

function matchesExpectedSlotKind(
  attr: { type: string; repeatable?: boolean },
  slotKind: SlotKind,
): boolean {
  if (slotKind === 'dynamiczone') {
    return attr.type === 'dynamiczone';
  }
  if (slotKind === 'repeatable') {
    return attr.type === 'component' && attr.repeatable === true;
  }
  return attr.type === 'component' && attr.repeatable !== true;
}

export default ({ strapi }: { strapi: StrapiV4Instance }): CopierService => ({
  getConfig(): ComponentCopierPluginConfig {
    return resolvePluginConfig(strapi);
  },

  async copyComponent(params: CopyServiceParams): Promise<CopyServiceResult> {
    const {
      modelUid,
      entryId,
      slotName,
      slotKind,
      index,
      componentUid: componentUidHint,
      locale,
      sourceOrigin,
      userAbility,
    } = params;

    if (!userAbility) {
      return { ok: false, status: 403, message: 'Admin authentication and permissions are required.' };
    }

    const modelDef = strapi.contentTypes[modelUid];
    if (!modelDef) {
      return { ok: false, status: 404, message: `Content type "${modelUid}" was not found.` };
    }

    const permissionCheckerService = strapi
      .plugin('content-manager')
      .service<StrapiV4PermissionCheckerService>('permission-checker');

    const permissionChecker = permissionCheckerService.create({
      userAbility,
      model: modelUid,
    });

    // 1. Model-level read RBAC check BEFORE any database query or slot disclosure
    if (permissionChecker.cannot.read()) {
      return {
        ok: false,
        status: 403,
        message: `You do not have permission to read "${modelUid}".`,
      };
    }

    // 2. Verify Component Slot exists and matches requested kind
    const slotAttr = modelDef.attributes?.[slotName];
    if (!slotAttr || !matchesExpectedSlotKind(slotAttr, slotKind)) {
      return {
        ok: false,
        status: 404,
        message: `Component Slot "${slotName}" (${slotKind}) was not found on "${modelUid}".`,
      };
    }

    const isSingleType = modelDef.kind === 'singleType';
    if (!isSingleType && (entryId === undefined || entryId === null || entryId === '')) {
      return {
        ok: false,
        status: 400,
        message: 'Field "entryId" is required for collection types.',
      };
    }

    if ((slotKind === 'dynamiczone' || slotKind === 'repeatable') && (typeof index !== 'number' || !Number.isInteger(index) || index < 0)) {
      return {
        ok: false,
        status: 404,
        message: `Component index "${String(index)}" is invalid for slot "${slotName}".`,
      };
    }

    // 3. Build targeted single-slot populate (ADR-0003) with strapiMajor: 4
    const registry = buildSchemaRegistryFromStrapi(strapi);
    const pluginConfig = resolvePluginConfig(strapi);
    const { maxDepth, maxHistoryItems } = pluginConfig;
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
      maxDepth,
      strapiMajor: 4,
      ...(validHint ? { targetComponentUids: [validHint] } : {}),
    });

    // Obtain row-level permission filters without passing server-built populate through
    // Strapi v4's query sanitizer (matching @strapi/plugin-content-manager's own controller,
    // and avoiding traverseQueryFields mutating nested media `fields` into sparse arrays).
    const permissionQuery = permissionChecker.sanitizedQuery?.read
      ? await permissionChecker.sanitizedQuery.read({})
      : {};

    const fetchEntity = async (
      slotPopulate: Record<string, unknown>,
    ): Promise<Record<string, unknown> | null> => {
      const sanitizedParams: Record<string, unknown> = {
        ...permissionQuery,
        populate: slotPopulate,
      };
      if (isSingleType) {
        const singleResult = await strapi.entityService.findMany(modelUid, {
          ...sanitizedParams,
          ...(locale ? { locale } : {}),
        });
        if (Array.isArray(singleResult)) {
          return singleResult[0] ?? null;
        }
        return isPlainObject(singleResult) ? singleResult : null;
      }
      return strapi.entityService.findOne(modelUid, entryId!, sanitizedParams);
    };

    // 4. Load Source Entry with targeted populate
    let entity = await fetchEntity(populate);

    if (!entity) {
      return {
        ok: false,
        status: 404,
        message: `Source Entry "${modelUid}" (${String(entryId ?? 'single')}) was not found.`,
      };
    }

    // If the client's DZ componentUid hint was stale (e.g. unsaved form reorder), re-fetch the persisted UID
    if (validHint && slotKind === 'dynamiczone' && index !== undefined) {
      const rawList = entity[slotName];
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
          maxDepth,
          strapiMajor: 4,
          targetComponentUids: [persistedUid],
        });
        entity = await fetchEntity(exactPopulate);
        if (!entity) {
          return {
            ok: false,
            status: 404,
            message: `Source Entry "${modelUid}" (${String(entryId ?? 'single')}) was not found.`,
          };
        }
      }
    }

    // 5. Row-level read RBAC check
    if (permissionChecker.cannot.read(entity)) {
      return {
        ok: false,
        status: 403,
        message: `You do not have permission to read this "${modelUid}" entry.`,
      };
    }

    // 6. Field-level output sanitization via Strapi permission-checker.
    // Note: Strapi v4 CASL rules store leaf paths for components (e.g. "metadata.metaTitle"),
    // not the bare component attribute name ("metadata"), so sanitizeOutput is the canonical
    // field-level RBAC check (matching @strapi/plugin-content-manager's own controller).
    const sanitizedEntity = await permissionChecker.sanitizeOutput(entity);

    const rawSlotValue = entity[slotName];
    const slotValue = sanitizedEntity[slotName];
    if (rawSlotValue !== null && rawSlotValue !== undefined && slotValue === undefined) {
      return {
        ok: false,
        status: 403,
        message: `You do not have permission to read Component Slot "${slotName}".`,
      };
    }

    // 7. Extract requested component item
    let rawComponent: Record<string, unknown> | null = null;
    let componentUid: string | null = null;

    if (slotKind === 'dynamiczone') {
      if (!Array.isArray(slotValue) || index === undefined || index < 0 || index >= slotValue.length) {
        return {
          ok: false,
          status: 404,
          message: `Dynamic Zone item #${String(index)} was not found in "${slotName}".`,
        };
      }
      const candidate = slotValue[index];
      if (!isPlainObject(candidate) || typeof candidate['__component'] !== 'string') {
        return {
          ok: false,
          status: 404,
          message: `Dynamic Zone item #${index} in "${slotName}" is missing a valid component UID.`,
        };
      }
      rawComponent = candidate;
      componentUid = candidate['__component'];
    } else if (slotKind === 'repeatable') {
      if (
        !Array.isArray(slotValue) ||
        index === undefined ||
        index < 0 ||
        index >= slotValue.length ||
        slotAttr.type !== 'component'
      ) {
        return {
          ok: false,
          status: 404,
          message: `Repeatable Component item #${String(index)} was not found in "${slotName}".`,
        };
      }
      const candidate = slotValue[index];
      if (!isPlainObject(candidate)) {
        return {
          ok: false,
          status: 404,
          message: `Repeatable Component item #${index} in "${slotName}" was not found.`,
        };
      }
      rawComponent = candidate;
      componentUid = slotAttr.component;
    } else {
      if (!isPlainObject(slotValue) || slotAttr.type !== 'component') {
        return {
          ok: false,
          status: 404,
          message: `Single Component "${slotName}" is empty on this Source Entry.`,
        };
      }
      rawComponent = slotValue;
      componentUid = slotAttr.component;
    }

    const entityLocale =
      typeof sanitizedEntity['locale'] === 'string'
        ? sanitizedEntity['locale']
        : typeof entity['locale'] === 'string'
          ? entity['locale']
          : (locale ?? null);

    // 8. Sanitize into versioned Clipboard Item v1
    const { item, warnings } = sanitizeComponentSnapshot({
      registry,
      componentUid,
      rawComponent,
      strapiMajor: 4,
      sourceOrigin,
      sourceModelUid: modelUid,
      sourceSlot: slotName,
      sourceSlotKind: slotKind,
      sourceLocale: entityLocale,
      maxDepth,
    });

    return {
      ok: true,
      item,
      warnings,
      maxHistoryItems,
    };
  },

  async resolveReferences(params: ResolveServiceParams): Promise<ResolveServiceResult> {
    return resolveExternalReferences(strapi, params);
  },
});
