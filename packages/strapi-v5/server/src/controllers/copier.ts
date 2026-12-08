import {
  httpStatusForFailure,
  isPlainObject,
  validateExternalRef,
  type DocumentStatus,
  type ExternalRef,
  type SlotKind,
} from '@strapi-plugin-component-copier/core';
import type copierServiceFactory from '../services/copier';
import type {
  CopyEndpointBody,
  KoaAdminContext,
  ResolveEndpointBody,
  StrapiPermissionChecker,
  StrapiV5Runtime,
} from '../types';

const VALID_SLOT_KINDS = new Set<SlotKind>(['single', 'repeatable', 'dynamiczone']);
const VALID_STATUSES = new Set<DocumentStatus>(['draft', 'published']);

function parseCopyBody(
  raw: unknown,
): { ok: true; body: CopyEndpointBody } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const modelUid = raw['modelUid'];
  if (typeof modelUid !== 'string' || modelUid.trim().length === 0) {
    return { ok: false, error: 'Field "modelUid" must be a non-empty string.' };
  }

  const slotName = raw['slotName'];
  if (typeof slotName !== 'string' || slotName.trim().length === 0) {
    return { ok: false, error: 'Field "slotName" must be a non-empty string.' };
  }

  const slotKind = raw['slotKind'];
  if (typeof slotKind !== 'string' || !VALID_SLOT_KINDS.has(slotKind as SlotKind)) {
    return {
      ok: false,
      error: 'Field "slotKind" must be "single", "repeatable", or "dynamiczone".',
    };
  }

  const sourceOrigin = raw['sourceOrigin'];
  if (typeof sourceOrigin !== 'string' || sourceOrigin.trim().length === 0) {
    return { ok: false, error: 'Field "sourceOrigin" must be a non-empty string.' };
  }

  const documentId = raw['documentId'];
  if (documentId !== undefined && typeof documentId !== 'string') {
    return { ok: false, error: 'Field "documentId" must be a string when provided.' };
  }

  const index = raw['index'];
  if (index !== undefined && (typeof index !== 'number' || !Number.isInteger(index) || index < 0)) {
    return { ok: false, error: 'Field "index" must be a non-negative integer.' };
  }

  const componentUid = raw['componentUid'];
  if (componentUid !== undefined && typeof componentUid !== 'string') {
    return { ok: false, error: 'Field "componentUid" must be a string when provided.' };
  }

  const locale = raw['locale'];
  if (locale !== undefined && locale !== null && typeof locale !== 'string') {
    return { ok: false, error: 'Field "locale" must be a string or null.' };
  }

  const status = raw['status'];
  if (
    status !== undefined &&
    (typeof status !== 'string' || !VALID_STATUSES.has(status as DocumentStatus))
  ) {
    return { ok: false, error: 'Field "status" must be "draft" or "published".' };
  }

  return {
    ok: true,
    body: {
      modelUid,
      ...(documentId !== undefined ? { documentId } : {}),
      slotName,
      slotKind: slotKind as SlotKind,
      ...(index !== undefined ? { index } : {}),
      ...(componentUid !== undefined ? { componentUid } : {}),
      ...(locale !== undefined ? { locale: locale as string | null } : {}),
      ...(status !== undefined ? { status: status as DocumentStatus } : {}),
      sourceOrigin,
    },
  };
}

interface PermissionCheckerService {
  create: (params: { userAbility: unknown; model: string }) => StrapiPermissionChecker;
}

function parseResolveBody(
  raw: unknown,
): { ok: true; body: ResolveEndpointBody } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const targetModelUid = raw['targetModelUid'];
  if (typeof targetModelUid !== 'string' || targetModelUid.trim().length === 0) {
    return { ok: false, error: 'Field "targetModelUid" must be a non-empty string.' };
  }

  const componentUid = raw['componentUid'];
  if (
    componentUid !== undefined &&
    (typeof componentUid !== 'string' || componentUid.trim().length === 0)
  ) {
    return { ok: false, error: 'Field "componentUid" must be a non-empty string when provided.' };
  }

  const sourceLocale = raw['sourceLocale'];
  if (sourceLocale !== undefined && sourceLocale !== null && typeof sourceLocale !== 'string') {
    return { ok: false, error: 'Field "sourceLocale" must be a string or null.' };
  }

  const targetLocale = raw['targetLocale'];
  if (targetLocale !== undefined && targetLocale !== null && typeof targetLocale !== 'string') {
    return { ok: false, error: 'Field "targetLocale" must be a string or null.' };
  }

  const targetStatus = raw['targetStatus'];
  if (
    targetStatus !== undefined &&
    (typeof targetStatus !== 'string' || !VALID_STATUSES.has(targetStatus as DocumentStatus))
  ) {
    return { ok: false, error: 'Field "targetStatus" must be "draft" or "published".' };
  }

  const rawRefs = raw['externalRefs'];
  if (!Array.isArray(rawRefs)) {
    return { ok: false, error: 'Field "externalRefs" must be an array.' };
  }

  for (let i = 0; i < rawRefs.length; i += 1) {
    const err = validateExternalRef(rawRefs[i], i);
    if (err) {
      return { ok: false, error: err };
    }
  }

  return {
    ok: true,
    body: {
      targetModelUid,
      ...(componentUid !== undefined ? { componentUid } : {}),
      sourceLocale: (sourceLocale as string | null | undefined) ?? null,
      targetLocale: (targetLocale as string | null | undefined) ?? null,
      ...(targetStatus !== undefined ? { targetStatus: targetStatus as DocumentStatus } : {}),
      externalRefs: rawRefs as ExternalRef[],
    },
  };
}

const copierController = ({ strapi }: { strapi: StrapiV5Runtime }) => ({
  async config(ctx: KoaAdminContext): Promise<void> {
    if (!ctx.state?.userAbility) {
      ctx.forbidden('Admin authentication and permissions are required.');
      return;
    }

    const copierService = strapi
      .plugin('component-copier')
      .service('copier') as ReturnType<typeof copierServiceFactory>;
    const pluginConfig = copierService.getConfig();

    ctx.status = 200;
    ctx.body = {
      maxHistoryItems: pluginConfig.maxHistoryItems,
    };
  },

  async copy(ctx: KoaAdminContext): Promise<void> {
    if (!ctx.state?.userAbility) {
      ctx.forbidden('Admin authentication and permissions are required.');
      return;
    }

    const parsed = parseCopyBody(ctx.request.body);
    if (!parsed.ok) {
      ctx.badRequest(parsed.error);
      return;
    }

    const { body } = parsed;
    const permissionCheckerService = strapi
      .plugin('content-manager')
      .service('permission-checker') as PermissionCheckerService;

    const permissionChecker = permissionCheckerService.create({
      userAbility: ctx.state.userAbility,
      model: body.modelUid,
    });

    // Model-level read RBAC before any query or Component Slot disclosure.
    if (permissionChecker.cannot.read()) {
      ctx.forbidden('You do not have permission to read this content type.');
      return;
    }

    const model = strapi.contentTypes[body.modelUid];
    if (model && model.kind !== 'singleType' && !body.documentId) {
      ctx.badRequest('Field "documentId" is required for collection types.');
      return;
    }

    const copierService = strapi
      .plugin('component-copier')
      .service('copier') as ReturnType<typeof copierServiceFactory>;

    const result = await copierService.copyFromDocument({
      ...body,
      permissionChecker,
    });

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

    ctx.status = 200;
    ctx.body = {
      item: result.item,
      warnings: result.warnings,
      maxHistoryItems: result.maxHistoryItems,
    };
  },

  async resolve(ctx: KoaAdminContext): Promise<void> {
    if (!ctx.state?.userAbility) {
      ctx.forbidden('Admin authentication and permissions are required.');
      return;
    }

    const parsed = parseResolveBody(ctx.request.body);
    if (!parsed.ok) {
      ctx.badRequest(parsed.error);
      return;
    }

    const { body } = parsed;
    const permissionCheckerService = strapi
      .plugin('content-manager')
      .service('permission-checker') as PermissionCheckerService;

    const targetPermissionChecker = permissionCheckerService.create({
      userAbility: ctx.state.userAbility,
      model: body.targetModelUid,
    });

    if (targetPermissionChecker.cannot.read()) {
      ctx.forbidden('You do not have permission to read this content type.');
      return;
    }

    const copierService = strapi
      .plugin('component-copier')
      .service('copier') as ReturnType<typeof copierServiceFactory>;

    const result = await copierService.resolveExternalReferences({
      ...body,
      userAbility: ctx.state.userAbility,
    });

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

    ctx.status = 200;
    ctx.body = {
      resolvedRefs: result.resolvedRefs,
      warnings: result.warnings,
    };
  },
});

export default copierController;
