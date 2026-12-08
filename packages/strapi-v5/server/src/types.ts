import type {
  AttributeSchema,
  ComponentSchema,
  ContentTypeSchema,
  DocumentStatus,
  ExternalRef,
  SchemaRegistry,
  SlotKind,
} from '@strapi-plugin-component-copier/core';

export interface StrapiPermissionChecker {
  can: {
    read: (entity?: unknown, field?: string) => boolean;
  };
  cannot: {
    read: (entity?: unknown, field?: string) => boolean;
  };
  sanitizedQuery: {
    read: (query: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  sanitizeOutput: (
    entity: Record<string, unknown>,
    options?: { action?: string },
  ) => Promise<Record<string, unknown>>;
}

export interface StrapiDbQuery {
  findMany: (params: Record<string, unknown>) => Promise<Record<string, unknown>[]>;
}

export interface StrapiV5DocumentService {
  findOne: (params: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  findFirst: (params: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  findMany?: (params: Record<string, unknown>) => Promise<Record<string, unknown>[]>;
}

export interface StrapiV5Runtime {
  contentTypes: Record<string, StrapiRawModel>;
  components: Record<string, StrapiRawModel>;
  getModel?: (uid: string) => StrapiRawModel | undefined;
  config: {
    get: <T = unknown>(key: string, defaultValue?: T) => T;
  };
  plugin: (name: string) => {
    service: (serviceName: string) => unknown;
  };
  db?: {
    query: (uid: string) => StrapiDbQuery;
  };
  documents: (uid: string) => StrapiV5DocumentService;
}

export interface StrapiRawModel {
  uid?: string;
  kind?: 'collectionType' | 'singleType';
  attributes?: Record<string, Record<string, unknown>>;
  mainField?: string;
  info?: {
    displayName?: string;
    singularName?: string;
    pluralName?: string;
  };
  options?: {
    draftAndPublish?: boolean;
  };
  pluginOptions?: {
    i18n?: {
      localized?: boolean;
    };
  };
}

export interface CopyEndpointBody {
  modelUid: string;
  documentId?: string;
  slotName: string;
  slotKind: SlotKind;
  index?: number;
  componentUid?: string;
  locale?: string | null;
  status?: DocumentStatus;
  sourceOrigin: string;
}

export interface ResolveEndpointBody {
  targetModelUid: string;
  componentUid?: string;
  sourceLocale: string | null;
  targetLocale: string | null;
  targetStatus?: DocumentStatus;
  externalRefs: ExternalRef[];
}

export interface KoaAdminContext {
  request: {
    body?: unknown;
  };
  state: {
    userAbility?: unknown;
  };
  status?: number;
  body?: unknown;
  badRequest: (message?: string) => void;
  forbidden: (message?: string) => void;
  notFound: (message?: string) => void;
}

export function normalizeRegistryFromStrapi(strapi: StrapiV5Runtime): SchemaRegistry {
  const contentTypes: Record<string, ContentTypeSchema> = {};
  for (const [uid, model] of Object.entries(strapi.contentTypes ?? {})) {
    if (!model || !model.attributes) {
      continue;
    }
    contentTypes[uid] = {
      uid: model.uid ?? uid,
      attributes: model.attributes as unknown as Record<string, AttributeSchema>,
      ...(model.mainField ? { mainField: model.mainField } : {}),
      ...(model.options ? { options: model.options } : {}),
      ...(model.pluginOptions ? { pluginOptions: model.pluginOptions } : {}),
    };
  }

  const components: Record<string, ComponentSchema> = {};
  for (const [uid, comp] of Object.entries(strapi.components ?? {})) {
    if (!comp || !comp.attributes) {
      continue;
    }
    components[uid] = {
      uid: comp.uid ?? uid,
      attributes: comp.attributes as unknown as Record<string, AttributeSchema>,
      ...(comp.info?.displayName ? { info: { displayName: comp.info.displayName } } : {}),
    };
  }

  return { contentTypes, components };
}
