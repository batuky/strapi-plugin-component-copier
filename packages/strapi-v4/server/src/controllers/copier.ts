import {
  httpStatusForFailure,
  isPlainObject,
  type SlotKind,
} from '@strapi-plugin-component-copier/core';
import type { CopierService } from '../services/copier';
import type {
  CopyComponentRequestBody,
  StrapiV4Instance,
  StrapiV4KoaContext,
  StrapiV4PermissionCheckerService,
} from '../types';
import { createResolveControllerAction } from './resolve';

const VALID_SLOT_KINDS = new Set<SlotKind>(['single', 'repeatable', 'dynamiczone']);

function parseCopyRequestBody(
  raw: unknown,
): { ok: true; data: CopyComponentRequestBody } | { ok: false; message: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Request body must be a JSON object.' };
  }

  const modelUid = raw['modelUid'];
  const slotName = raw['slotName'];
  const slotKind = raw['slotKind'];
  const sourceOrigin = raw['sourceOrigin'];
  const entryId = raw['entryId'];
  const index = raw['index'];
  const componentUid = raw['componentUid'];
  const locale = raw['locale'];

  if (typeof modelUid !== 'string' || modelUid.trim().length === 0) {
    return { ok: false, message: 'Field "modelUid" must be a non-empty string.' };
  }
  if (typeof slotName !== 'string' || slotName.trim().length === 0) {
    return { ok: false, message: 'Field "slotName" must be a non-empty string.' };
  }
  if (typeof slotKind !== 'string' || !VALID_SLOT_KINDS.has(slotKind as SlotKind)) {
    return {
      ok: false,
      message: 'Field "slotKind" must be "single", "repeatable", or "dynamiczone".',
    };
  }
  if (typeof sourceOrigin !== 'string' || sourceOrigin.trim().length === 0) {
    return { ok: false, message: 'Field "sourceOrigin" must be a non-empty string.' };
  }
  if (
    entryId !== undefined &&
    entryId !== null &&
    typeof entryId !== 'number' &&
    typeof entryId !== 'string'
  ) {
    return { ok: false, message: 'Field "entryId" must be a number or string.' };
  }
  if (index !== undefined && typeof index !== 'number') {
    return { ok: false, message: 'Field "index" must be a number when provided.' };
  }
  if (componentUid !== undefined && typeof componentUid !== 'string') {
    return { ok: false, message: 'Field "componentUid" must be a string when provided.' };
  }
  if (locale !== undefined && locale !== null && typeof locale !== 'string') {
    return { ok: false, message: 'Field "locale" must be a string or null when provided.' };
  }

  return {
    ok: true,
    data: {
      modelUid,
      ...(entryId !== undefined && entryId !== null ? { entryId } : {}),
      slotName,
      slotKind: slotKind as SlotKind,
      ...(index !== undefined ? { index } : {}),
      ...(componentUid !== undefined ? { componentUid } : {}),
      ...(locale !== undefined ? { locale } : {}),
      sourceOrigin,
    },
  };
}

export default ({ strapi }: { strapi: StrapiV4Instance }) => ({
  async config(ctx: StrapiV4KoaContext): Promise<void> {
    if (!ctx.state?.userAbility) {
      ctx.forbidden('Admin authentication and permissions are required.');
      return;
    }

    const copierService = strapi
      .plugin('component-copier')
      .service<CopierService>('copier');
    const pluginConfig = copierService.getConfig();

    ctx.body = {
      maxHistoryItems: pluginConfig.maxHistoryItems,
    };
  },

  async copy(ctx: StrapiV4KoaContext): Promise<void> {
    const parsed = parseCopyRequestBody(ctx.request?.body);
    if (!parsed.ok) {
      ctx.badRequest(parsed.message);
      return;
    }

    const { modelUid, entryId } = parsed.data;
    const userAbility = ctx.state?.userAbility;
    if (!userAbility) {
      ctx.forbidden('Admin authentication and permissions are required.');
      return;
    }

    const permissionChecker = strapi
      .plugin('content-manager')
      .service<StrapiV4PermissionCheckerService>('permission-checker')
      .create({ userAbility, model: modelUid });

    // Model-level read RBAC before any query or Component Slot disclosure.
    if (permissionChecker.cannot.read()) {
      ctx.forbidden(`You do not have permission to read "${modelUid}".`);
      return;
    }

    const modelDef = strapi.contentTypes[modelUid];
    if (modelDef && modelDef.kind !== 'singleType' && (entryId === undefined || entryId === '')) {
      ctx.badRequest('Field "entryId" is required for collection types.');
      return;
    }

    const copierService = strapi
      .plugin('component-copier')
      .service<CopierService>('copier');

    const result = await copierService.copyComponent({ ...parsed.data, permissionChecker });

    if (!result.ok) {
      const status = httpStatusForFailure(result.reason);
      if (status === 403) {
        ctx.forbidden(result.message);
      } else if (status === 404) {
        ctx.notFound(result.message);
      } else {
        ctx.badRequest(result.message);
      }
      return;
    }

    ctx.body = {
      item: result.item,
      warnings: result.warnings,
      maxHistoryItems: result.maxHistoryItems,
    };
  },

  resolve: createResolveControllerAction(strapi),
});
