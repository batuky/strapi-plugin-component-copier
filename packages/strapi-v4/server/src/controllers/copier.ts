import type { SlotKind } from '@strapi-plugin-component-copier/core';
import type { CopierService } from '../services/copier';
import type {
  CopyComponentRequestBody,
  StrapiV4Instance,
  StrapiV4KoaContext,
} from '../types';
import { createResolveControllerAction } from './resolve';

const VALID_SLOT_KINDS = new Set<SlotKind>(['single', 'repeatable', 'dynamiczone']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCopyRequestBody(
  raw: unknown,
): { ok: true; data: CopyComponentRequestBody } | { ok: false; message: string } {
  if (!isRecord(raw)) {
    return { ok: false, message: 'Request body must be a JSON object.' };
  }

  const modelUid = raw['modelUid'];
  const slotName = raw['slotName'];
  const slotKind = raw['slotKind'];
  const sourceOrigin = raw['sourceOrigin'];
  const entryId = raw['entryId'];
  const index = raw['index'];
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
      ...(locale !== undefined ? { locale } : {}),
      sourceOrigin,
    },
  };
}

export default ({ strapi }: { strapi: StrapiV4Instance }) => ({
  async copy(ctx: StrapiV4KoaContext): Promise<void> {
    const parsed = parseCopyRequestBody(ctx.request?.body);
    if (!parsed.ok) {
      ctx.badRequest(parsed.message);
      return;
    }

    const copierService = strapi
      .plugin('component-copier')
      .service<CopierService>('copier');

    const result = await copierService.copyComponent({
      ...parsed.data,
      userAbility: ctx.state?.userAbility,
    });

    if (!result.ok) {
      if (result.status === 403) {
        ctx.forbidden(result.message);
        return;
      }
      if (result.status === 404) {
        ctx.notFound(result.message);
        return;
      }
      ctx.badRequest(result.message);
      return;
    }

    ctx.body = {
      item: result.item,
      warnings: result.warnings,
    };
  },

  resolve: createResolveControllerAction(strapi),
});
