import type { AttributeSchema, ExternalRef, SlotKind } from '@strapi-plugin-component-copier/core';

export interface StrapiV4ModelDefinition {
  uid: string;
  kind?: 'collectionType' | 'singleType';
  attributes: Record<string, AttributeSchema>;
  options?: {
    draftAndPublish?: boolean;
  };
  pluginOptions?: {
    i18n?: {
      localized?: boolean;
    };
  };
  info?: {
    displayName?: string;
    singularName?: string;
    pluralName?: string;
  };
  mainField?: string;
}

export interface StrapiV4ComponentDefinition {
  uid: string;
  attributes: Record<string, AttributeSchema>;
  info?: {
    displayName?: string;
  };
}

export interface StrapiV4PermissionChecker {
  can: {
    read: (entity?: Record<string, unknown>, field?: string) => boolean;
  };
  cannot: {
    read: (entity?: Record<string, unknown>, field?: string) => boolean;
  };
  sanitizedQuery?: {
    read?: (query: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  sanitizeOutput: (
    entity: Record<string, unknown>,
    options?: { action?: string },
  ) => Promise<Record<string, unknown>>;
}

export interface StrapiV4PermissionCheckerService {
  create: (params: { userAbility: unknown; model: string }) => StrapiV4PermissionChecker;
}

export interface StrapiV4ComponentsService {
  findConfiguration: (
    component: StrapiV4ComponentDefinition,
  ) => Promise<Record<string, unknown> | null>;
}

export interface StrapiV4Instance {
  contentTypes: Record<string, StrapiV4ModelDefinition>;
  components: Record<string, StrapiV4ComponentDefinition>;
  config?: {
    get: <T = unknown>(key: string, defaultValue?: T) => T;
  };
  entityService: {
    findOne: (
      uid: string,
      id: string | number,
      params?: Record<string, unknown>,
    ) => Promise<Record<string, unknown> | null>;
    findMany: (
      uid: string,
      params?: Record<string, unknown>,
    ) => Promise<Record<string, unknown> | Array<Record<string, unknown>> | null>;
  };
  plugin: (name: string) => {
    service: <T = unknown>(serviceName: string) => T;
    config?: <T = unknown>(key?: string) => T;
  };
}

export interface StrapiV4KoaContext {
  request: {
    body?: unknown;
  };
  state?: {
    userAbility?: unknown;
  };
  body?: unknown;
  status?: number;
  badRequest: (message?: string, details?: unknown) => void;
  forbidden: (message?: string) => void;
  notFound: (message?: string) => void;
}

export interface CopyComponentRequestBody {
  modelUid: string;
  entryId?: string | number;
  slotName: string;
  slotKind: SlotKind;
  index?: number;
  componentUid?: string;
  locale?: string | null;
  sourceOrigin: string;
}

export interface ResolveReferencesRequestBody {
  targetModelUid: string;
  componentUid?: string;
  sourceLocale?: string | null;
  targetLocale?: string | null;
  externalRefs: ExternalRef[];
}
