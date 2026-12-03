import type { DocumentStatus, SlotKind } from '@strapi-plugin-component-copier/core';
import type copierServiceFactory from '../services/copier';
import type {
  CopyEndpointBody,
  KoaAdminContext,
  StrapiPermissionChecker,
  StrapiV5Runtime,
} from '../types';

const VALID_SLOT_KINDS = new Set<SlotKind>(['single', 'repeatable', 'dynamiczone']);
const VALID_STATUSES = new Set<DocumentStatus>(['draft', 'published']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCopyBody(raw: unknown): { ok: true; body: CopyEndpointBody } | { ok: false; error: string } {
  if (!isRecord(raw)) {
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

  const locale = raw['locale'];
  if (locale !== undefined && locale !== null && typeof locale !== 'string') {
    return { ok: false, error: 'Field "locale" must be a string or null.' };
  }

  const status = raw['status'];
  if (status !== undefined && (typeof status !== 'string' || !VALID_STATUSES.has(status as DocumentStatus))) {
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
      ...(locale !== undefined ? { locale: locale as string | null } : {}),
      ...(status !== undefined ? { status: status as DocumentStatus } : {}),
      sourceOrigin,
    },
  };
}

interface PermissionCheckerService {
  create: (params: { userAbility: unknown; model: string }) => StrapiPermissionChecker;
}

const copierController = ({ strapi }: { strapi: StrapiV5Runtime }) => ({
  async copy(ctx: KoaAdminContext): Promise<void> {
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

    if (permissionChecker.cannot.read()) {
      ctx.forbidden('You do not have permission to read this content type.');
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
      if (result.status === 403) {
        ctx.forbidden(result.message);
      } else if (result.status === 404) {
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
    };
  },
});

export default copierController;
