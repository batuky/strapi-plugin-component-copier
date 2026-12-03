import type {
  DocumentStatus,
  ExternalMediaRef,
  ExternalRef,
  ExternalRelationRef,
  RelationTargetRefItem,
  RelationType,
  SlotKind,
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
const VALID_RELATION_TYPES = new Set<RelationType>([
  'oneToOne',
  'oneToMany',
  'manyToOne',
  'manyToMany',
]);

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

function parseExternalRef(raw: unknown): ExternalRef | null {
  if (!isRecord(raw)) {
    return null;
  }

  const kind = raw['kind'];
  const path = raw['path'];
  if (typeof path !== 'string' || path.trim().length === 0) {
    return null;
  }

  if (kind === 'media') {
    const multiple = raw['multiple'];
    const ids = raw['ids'];
    if (typeof multiple !== 'boolean' || !Array.isArray(ids)) {
      return null;
    }
    const parsedIds: number[] = [];
    for (const id of ids) {
      if (typeof id !== 'number' || !Number.isFinite(id)) {
        return null;
      }
      parsedIds.push(id);
    }
    const metadata = Array.isArray(raw['metadata']) ? raw['metadata'] : [];
    const mediaRef: ExternalMediaRef = {
      kind: 'media',
      path,
      multiple,
      ids: parsedIds,
      metadata: metadata as ExternalMediaRef['metadata'],
    };
    return mediaRef;
  }

  if (kind === 'relation') {
    const targetUid = raw['targetUid'];
    const relationType = raw['relationType'];
    const isLocalizedTarget = raw['isLocalizedTarget'];
    const items = raw['items'];
    if (
      typeof targetUid !== 'string' ||
      targetUid.trim().length === 0 ||
      typeof relationType !== 'string' ||
      !VALID_RELATION_TYPES.has(relationType as RelationType) ||
      typeof isLocalizedTarget !== 'boolean' ||
      !Array.isArray(items)
    ) {
      return null;
    }
    const parsedItems: RelationTargetRefItem[] = [];
    for (const item of items) {
      if (!isRecord(item)) {
        return null;
      }
      const nextItem: RelationTargetRefItem = {};
      if (typeof item['id'] === 'number' && Number.isFinite(item['id'])) {
        nextItem.id = item['id'];
      }
      if (typeof item['documentId'] === 'string' && item['documentId'].length > 0) {
        nextItem.documentId = item['documentId'];
      }
      if (typeof item['mainField'] === 'string') {
        nextItem.mainField = item['mainField'];
      }
      if (typeof item['publishedAt'] === 'string' || item['publishedAt'] === null) {
        nextItem.publishedAt = item['publishedAt'];
      }
      if (typeof item['locale'] === 'string' || item['locale'] === null) {
        nextItem.locale = item['locale'];
      }
      parsedItems.push(nextItem);
    }
    const relRef: ExternalRelationRef = {
      kind: 'relation',
      path,
      targetUid,
      relationType: relationType as RelationType,
      isLocalizedTarget,
      items: parsedItems,
    };
    return relRef;
  }

  return null;
}

function parseResolveBody(
  raw: unknown,
): { ok: true; body: ResolveEndpointBody } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const targetModelUid = raw['targetModelUid'];
  if (typeof targetModelUid !== 'string' || targetModelUid.trim().length === 0) {
    return { ok: false, error: 'Field "targetModelUid" must be a non-empty string.' };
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

  const externalRefs: ExternalRef[] = [];
  for (let i = 0; i < rawRefs.length; i += 1) {
    const parsedRef = parseExternalRef(rawRefs[i]);
    if (!parsedRef) {
      return { ok: false, error: `Invalid External Reference at index ${i}.` };
    }
    externalRefs.push(parsedRef);
  }

  return {
    ok: true,
    body: {
      targetModelUid,
      sourceLocale: (sourceLocale as string | null | undefined) ?? null,
      targetLocale: (targetLocale as string | null | undefined) ?? null,
      ...(targetStatus !== undefined ? { targetStatus: targetStatus as DocumentStatus } : {}),
      externalRefs,
    },
  };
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

  async resolve(ctx: KoaAdminContext): Promise<void> {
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
      createPermissionChecker: (model: string) =>
        permissionCheckerService.create({
          userAbility: ctx.state.userAbility,
          model,
        }),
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
      resolvedRefs: result.resolvedRefs,
      warnings: result.warnings,
      targetMainFields: result.targetMainFields,
    };
  },
});

export default copierController;
