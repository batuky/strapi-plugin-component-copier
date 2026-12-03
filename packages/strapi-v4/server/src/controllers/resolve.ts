import type {
  ExternalMediaRef,
  ExternalRef,
  ExternalRelationRef,
  RelationType,
} from '@strapi-plugin-component-copier/core';
import type { CopierService } from '../services/copier';
import type {
  ResolveReferencesRequestBody,
  StrapiV4Instance,
  StrapiV4KoaContext,
} from '../types';

const VALID_RELATION_TYPES = new Set<RelationType>([
  'oneToOne',
  'oneToMany',
  'manyToOne',
  'manyToMany',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidExternalRef(value: unknown): value is ExternalRef {
  if (!isRecord(value)) {
    return false;
  }
  const kind = value['kind'];
  const path = value['path'];
  if (typeof path !== 'string' || path.trim().length === 0) {
    return false;
  }

  if (kind === 'media') {
    const media = value as unknown as ExternalMediaRef;
    return (
      typeof media.multiple === 'boolean' &&
      Array.isArray(media.ids) &&
      media.ids.every((id) => typeof id === 'number' && Number.isFinite(id)) &&
      Array.isArray(media.metadata)
    );
  }

  if (kind === 'relation') {
    const rel = value as unknown as ExternalRelationRef;
    return (
      typeof rel.targetUid === 'string' &&
      rel.targetUid.trim().length > 0 &&
      typeof rel.relationType === 'string' &&
      VALID_RELATION_TYPES.has(rel.relationType) &&
      typeof rel.isLocalizedTarget === 'boolean' &&
      Array.isArray(rel.items)
    );
  }

  return false;
}

export function parseResolveRequestBody(
  raw: unknown,
): { ok: true; data: ResolveReferencesRequestBody } | { ok: false; message: string } {
  if (!isRecord(raw)) {
    return { ok: false, message: 'Request body must be a JSON object.' };
  }

  const targetModelUid = raw['targetModelUid'];
  const sourceLocale = raw['sourceLocale'];
  const targetLocale = raw['targetLocale'];
  const externalRefs = raw['externalRefs'];

  if (typeof targetModelUid !== 'string' || targetModelUid.trim().length === 0) {
    return { ok: false, message: 'Field "targetModelUid" must be a non-empty string.' };
  }
  if (sourceLocale !== undefined && sourceLocale !== null && typeof sourceLocale !== 'string') {
    return {
      ok: false,
      message: 'Field "sourceLocale" must be a string or null when provided.',
    };
  }
  if (targetLocale !== undefined && targetLocale !== null && typeof targetLocale !== 'string') {
    return {
      ok: false,
      message: 'Field "targetLocale" must be a string or null when provided.',
    };
  }
  if (!Array.isArray(externalRefs) || !externalRefs.every(isValidExternalRef)) {
    return {
      ok: false,
      message: 'Field "externalRefs" must be an array of valid External Reference entries.',
    };
  }

  return {
    ok: true,
    data: {
      targetModelUid,
      sourceLocale: sourceLocale ?? null,
      targetLocale: targetLocale ?? null,
      externalRefs,
    },
  };
}

export function createResolveControllerAction(strapi: StrapiV4Instance) {
  return async function resolve(ctx: StrapiV4KoaContext): Promise<void> {
    const parsed = parseResolveRequestBody(ctx.request?.body);
    if (!parsed.ok) {
      ctx.badRequest(parsed.message);
      return;
    }

    const copierService = strapi.plugin('component-copier').service<CopierService>('copier');
    const result = await copierService.resolveReferences({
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
      resolvedRefs: result.resolvedRefs,
      warnings: result.warnings,
    };
  };
}
