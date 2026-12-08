import {
  httpStatusForFailure,
  isPlainObject,
  validateExternalRef,
  type ExternalRef,
} from '@strapi-plugin-component-copier/core';
import type { CopierService } from '../services/copier';
import type {
  ResolveReferencesRequestBody,
  StrapiV4Instance,
  StrapiV4KoaContext,
  StrapiV4PermissionCheckerService,
} from '../types';

export function parseResolveRequestBody(
  raw: unknown,
): { ok: true; data: ResolveReferencesRequestBody } | { ok: false; message: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Request body must be a JSON object.' };
  }

  const targetModelUid = raw['targetModelUid'];
  const componentUid = raw['componentUid'];
  const sourceLocale = raw['sourceLocale'];
  const targetLocale = raw['targetLocale'];
  const externalRefs = raw['externalRefs'];

  if (typeof targetModelUid !== 'string' || targetModelUid.trim().length === 0) {
    return { ok: false, message: 'Field "targetModelUid" must be a non-empty string.' };
  }
  if (
    componentUid !== undefined &&
    (typeof componentUid !== 'string' || componentUid.trim().length === 0)
  ) {
    return { ok: false, message: 'Field "componentUid" must be a non-empty string when provided.' };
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
  if (!Array.isArray(externalRefs)) {
    return {
      ok: false,
      message: 'Field "externalRefs" must be an array of valid External Reference entries.',
    };
  }
  for (let i = 0; i < externalRefs.length; i += 1) {
    const err = validateExternalRef(externalRefs[i], i);
    if (err) {
      return { ok: false, message: err };
    }
  }

  return {
    ok: true,
    data: {
      targetModelUid,
      ...(componentUid !== undefined ? { componentUid } : {}),
      sourceLocale: sourceLocale ?? null,
      targetLocale: targetLocale ?? null,
      externalRefs: externalRefs as ExternalRef[],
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

    const userAbility = ctx.state?.userAbility;
    if (!userAbility) {
      ctx.forbidden('Admin authentication and permissions are required.');
      return;
    }

    // Target-model read RBAC stays in the controller, before any query.
    const { targetModelUid } = parsed.data;
    const targetModelChecker = strapi
      .plugin('content-manager')
      .service<StrapiV4PermissionCheckerService>('permission-checker')
      .create({ userAbility, model: targetModelUid });
    if (targetModelChecker.cannot.read()) {
      ctx.forbidden(`You do not have permission to read "${targetModelUid}".`);
      return;
    }

    const copierService = strapi.plugin('component-copier').service<CopierService>('copier');
    const result = await copierService.resolveReferences({ ...parsed.data, userAbility });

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
      resolvedRefs: result.resolvedRefs,
      warnings: result.warnings,
    };
  };
}
