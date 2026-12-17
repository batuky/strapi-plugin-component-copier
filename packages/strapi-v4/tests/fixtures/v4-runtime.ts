import type { SchemaRegistry } from '@strapi-plugin-component-copier/core';

export interface FakePermissionCheckerRules {
  canReadModel?: boolean | ((model: string) => boolean);
  canReadEntity?: (entity: Record<string, unknown>, model: string) => boolean;
  canReadField?: (entity: Record<string, unknown>, field: string, model: string) => boolean;
  sanitizedQueryRead?: (
    query: Record<string, unknown>,
    model: string,
  ) => Record<string, unknown>;
  sanitizeOutput?: (entity: Record<string, unknown>, model: string) => Record<string, unknown>;
}

export interface FakeFindOneCall {
  uid: string;
  id: string | number;
  params: Record<string, unknown>;
}

export interface FakeFindManyCall {
  uid: string;
  params: Record<string, unknown>;
}

export interface FakeStrapiV4RuntimeOptions {
  entries?: Record<string, Record<string | number, Record<string, unknown>>>;
  permissions?: FakePermissionCheckerRules;
  pluginConfig?: { maxDepth?: number; maxHistoryItems?: number };
  /** Content type UIDs registered as single types (all others are collection types). */
  singleTypes?: string[];
  /** Content Manager component configurations returned by `components.findConfiguration`. */
  componentConfigurations?: Record<string, Record<string, unknown>>;
}

export function createV4SchemaFixtures(): SchemaRegistry {
  return {
    contentTypes: {
      'api::page.page': {
        uid: 'api::page.page',
        mainField: 'shortName',
        options: { draftAndPublish: true },
        pluginOptions: { i18n: { localized: true } },
        attributes: {
          shortName: { type: 'string', required: true },
          slug: { type: 'uid' },
          parentPage: { type: 'relation', relation: 'manyToOne', target: 'api::page.page' },
          cover: { type: 'media', multiple: false },
          metadata: {
            type: 'component',
            component: 'meta.metadata',
            repeatable: false,
            required: true,
          },
          highlights: {
            type: 'component',
            component: 'elements.highlight',
            repeatable: true,
            max: 3,
          },
          contentSections: {
            type: 'dynamiczone',
            components: ['sections.hero', 'sections.blog-slider'],
          },
        },
      },
      'api::landing.landing': {
        uid: 'api::landing.landing',
        mainField: 'title',
        options: { draftAndPublish: true },
        pluginOptions: { i18n: { localized: false } },
        attributes: {
          title: { type: 'string', required: true },
          sections: {
            type: 'dynamiczone',
            components: ['sections.blog-slider'],
          },
        },
      },
      'api::blog.blog': {
        uid: 'api::blog.blog',
        mainField: 'title',
        options: { draftAndPublish: true },
        pluginOptions: { i18n: { localized: true } },
        attributes: {
          title: { type: 'string' },
          slug: { type: 'uid' },
          body: { type: 'richtext' },
        },
      },
      'api::tag.tag': {
        uid: 'api::tag.tag',
        mainField: 'name',
        options: { draftAndPublish: false },
        pluginOptions: { i18n: { localized: false } },
        attributes: {
          name: { type: 'string' },
          code: { type: 'string' },
        },
      },
      'api::privilege.privilege': {
        uid: 'api::privilege.privilege',
        mainField: 'label',
        options: { draftAndPublish: true },
        pluginOptions: { i18n: { localized: false } },
        attributes: {
          label: { type: 'string' },
        },
      },
    },
    components: {
      'meta.metadata': {
        uid: 'meta.metadata',
        info: { displayName: 'Metadata' },
        attributes: {
          metaTitle: { type: 'string', required: true },
          metaDescription: { type: 'text' },
          shareImage: { type: 'media', multiple: false },
        },
      },
      'elements.highlight': {
        uid: 'elements.highlight',
        info: { displayName: 'Highlight' },
        attributes: {
          label: { type: 'string' },
          metric: { type: 'integer' },
        },
      },
      'elements.cta': {
        uid: 'elements.cta',
        info: { displayName: 'CTA' },
        attributes: {
          label: { type: 'string' },
          url: { type: 'string' },
          internalToken: { type: 'password' },
          nestedBadge: {
            type: 'component',
            component: 'elements.badge',
            repeatable: false,
          },
        },
      },
      'elements.badge': {
        uid: 'elements.badge',
        info: { displayName: 'Badge' },
        attributes: {
          text: { type: 'string' },
          color: { type: 'enumeration', enum: ['primary', 'success', 'warning'] },
        },
      },
      'elements.feature-card': {
        uid: 'elements.feature-card',
        info: { displayName: 'Feature Card' },
        attributes: {
          title: { type: 'string' },
          bodyHtml: { type: 'richtext' },
          badge: {
            type: 'component',
            component: 'elements.badge',
            repeatable: false,
          },
          icon: { type: 'media', multiple: false },
          secretNote: { type: 'string', private: true },
        },
      },
      'sections.hero': {
        uid: 'sections.hero',
        info: { displayName: 'Hero Section' },
        attributes: {
          heading: { type: 'string', required: true },
          richContent: { type: 'richtext' },
          configJson: { type: 'json' },
          publishTime: { type: 'time' },
          theme: { type: 'enumeration', enum: ['light', 'dark'] },
          isFeatured: { type: 'boolean' },
          apiSecret: { type: 'password' },
          internalAdminNote: { type: 'text', private: true },
          primaryCta: {
            type: 'component',
            component: 'elements.cta',
            repeatable: false,
          },
          cards: {
            type: 'component',
            component: 'elements.feature-card',
            repeatable: true,
          },
          backgroundImage: { type: 'media', multiple: false },
          featuredBlogs: {
            type: 'relation',
            relation: 'oneToMany',
            target: 'api::blog.blog',
          },
        },
      },
      'sections.blog-slider': {
        uid: 'sections.blog-slider',
        info: { displayName: 'Blog Slider' },
        attributes: {
          title: { type: 'string' },
          selectedBlogs: {
            type: 'relation',
            relation: 'oneToMany',
            target: 'api::blog.blog',
          },
        },
      },
    },
  };
}

function requestsCreatedBy(populate: unknown): boolean {
  if (populate === '*' || populate === 'createdBy') {
    return true;
  }
  if (Array.isArray(populate)) {
    return populate.some((item) => item === '*' || item === 'createdBy');
  }
  if (typeof populate === 'object' && populate !== null) {
    const val = (populate as Record<string, unknown>)['createdBy'];
    return val !== undefined && val !== false && val !== null;
  }
  return false;
}

function extractIdInFilter(filters: Record<string, unknown> | undefined): Array<number | string> | null {
  if (!filters) {
    return null;
  }
  const direct = filters['id'] as { $in?: Array<number | string> } | undefined;
  if (direct && Array.isArray(direct.$in)) {
    return direct.$in;
  }
  if (Array.isArray(filters['$and'])) {
    for (const branch of filters['$and']) {
      if (typeof branch === 'object' && branch !== null) {
        const found = extractIdInFilter(branch as Record<string, unknown>);
        if (found) {
          return found;
        }
      }
    }
  }
  return null;
}

function projectFieldsAndRelations(
  raw: Record<string, unknown>,
  fields: unknown,
  populate: unknown,
): Record<string, unknown> {
  const clone = structuredClone(raw);
  const wantsCreatedBy = requestsCreatedBy(populate);

  if (Array.isArray(fields)) {
    const allowed = new Set<string>(fields.filter((f): f is string => typeof f === 'string'));
    const projected: Record<string, unknown> = {};
    for (const key of allowed) {
      if (key in clone) {
        projected[key] = clone[key];
      }
    }
    if ('createdBy' in clone && wantsCreatedBy) {
      projected['createdBy'] = clone['createdBy'];
    }
    if ('localizations' in clone) {
      const locPop =
        typeof populate === 'object' && populate !== null && !Array.isArray(populate)
          ? (populate as Record<string, unknown>)['localizations']
          : undefined;
      if (locPop && Array.isArray(clone['localizations'])) {
        const locFields =
          typeof locPop === 'object' && locPop !== null
            ? (locPop as Record<string, unknown>)['fields']
            : undefined;
        const locInnerPop =
          typeof locPop === 'object' && locPop !== null
            ? (locPop as Record<string, unknown>)['populate']
            : undefined;
        projected['localizations'] = clone['localizations'].map((loc) =>
          typeof loc === 'object' && loc !== null
            ? projectFieldsAndRelations(loc as Record<string, unknown>, locFields, locInnerPop)
            : loc,
        );
      }
    }
    return projected;
  }

  if ('createdBy' in clone && !wantsCreatedBy) {
    delete clone['createdBy'];
  }
  if (Array.isArray(clone['localizations'])) {
    const locPop =
      typeof populate === 'object' && populate !== null && !Array.isArray(populate)
        ? (populate as Record<string, unknown>)['localizations']
        : undefined;
    const locFields =
      typeof locPop === 'object' && locPop !== null
        ? (locPop as Record<string, unknown>)['fields']
        : undefined;
    const locInnerPop =
      typeof locPop === 'object' && locPop !== null
        ? (locPop as Record<string, unknown>)['populate']
        : undefined;
    clone['localizations'] = clone['localizations'].map((loc) =>
      typeof loc === 'object' && loc !== null
        ? projectFieldsAndRelations(loc as Record<string, unknown>, locFields, locInnerPop)
        : loc,
    );
  }
  return clone;
}

function projectEntryForPopulate(
  raw: Record<string, unknown>,
  params: Record<string, unknown>,
): Record<string, unknown> {
  return projectFieldsAndRelations(raw, params['fields'], params['populate']);
}

export function createFakeStrapiV4Runtime(options: FakeStrapiV4RuntimeOptions = {}) {
  const schema = createV4SchemaFixtures();
  const findOneCalls: FakeFindOneCall[] = [];
  const findManyCalls: FakeFindManyCall[] = [];
  const entries = options.entries ?? {};
  const perms = options.permissions ?? {};
  const configValues = {
    maxDepth: options.pluginConfig?.maxDepth ?? 10,
    maxHistoryItems: options.pluginConfig?.maxHistoryItems ?? 10,
  };

  const contentTypes: Record<string, Record<string, unknown>> = {};
  for (const [uid, ct] of Object.entries(schema.contentTypes)) {
    contentTypes[uid] = {
      uid: ct.uid,
      kind: options.singleTypes?.includes(uid) ? 'singleType' : 'collectionType',
      mainField: ct.mainField,
      attributes: ct.attributes,
      options: ct.options,
      pluginOptions: ct.pluginOptions,
      info: { displayName: uid },
    };
  }

  const components: Record<string, Record<string, unknown>> = {};
  for (const [uid, comp] of Object.entries(schema.components)) {
    components[uid] = {
      uid: comp.uid,
      attributes: comp.attributes,
      info: comp.info,
    };
  }

  const permissionCheckerService = {
    create({ userAbility, model }: { userAbility: unknown; model: string }) {
      const hasAbility = Boolean(userAbility);
      const canModel =
        hasAbility &&
        (typeof perms.canReadModel === 'function'
          ? perms.canReadModel(model)
          : (perms.canReadModel ?? true));

      const canRead = (entity?: Record<string, unknown>, field?: string): boolean => {
        if (!canModel) {
          return false;
        }
        if (entity && perms.canReadEntity && !perms.canReadEntity(entity, model)) {
          return false;
        }
        if (entity && field && perms.canReadField && !perms.canReadField(entity, field, model)) {
          return false;
        }
        return Boolean(model);
      };

      return {
        can: {
          read: canRead,
        },
        cannot: {
          read: (entity?: Record<string, unknown>, field?: string) => !canRead(entity, field),
        },
        sanitizedQuery: {
          read: async (query: Record<string, unknown>) =>
            perms.sanitizedQueryRead ? perms.sanitizedQueryRead(query, model) : query,
        },
        sanitizeOutput: async (entity: Record<string, unknown>) => {
          let result = entity;
          if (perms.canReadField) {
            const filtered: Record<string, unknown> = {};
            for (const [key, val] of Object.entries(result)) {
              if (perms.canReadField(entity, key, model)) {
                filtered[key] = val;
              }
            }
            result = filtered;
          }
          return perms.sanitizeOutput ? perms.sanitizeOutput(result, model) : result;
        },
      };
    },
  };

  let registeredServices: Record<string, unknown> = {};

  const strapi = {
    contentTypes,
    components,
    config: {
      get(key: string, defaultValue?: unknown) {
        if (key === 'plugin.component-copier') {
          return configValues;
        }
        if (key === 'plugin.component-copier.maxDepth') {
          return configValues.maxDepth;
        }
        if (key === 'plugin.component-copier.maxHistoryItems') {
          return configValues.maxHistoryItems;
        }
        return defaultValue;
      },
    },
    entityService: {
      async findOne(uid: string, id: string | number, params: Record<string, unknown> = {}) {
        findOneCalls.push({ uid, id, params });
        const raw = entries[uid]?.[id] ?? entries[uid]?.[String(id)] ?? null;
        if (!raw) {
          return null;
        }
        // ORM populate semantics (e.g. Dynamic Zone filtering by `on`) are modelled once, by
        // core's fake copy port; this fake only records the call shape and omits `createdBy`
        // unless it was requested in `populate` (matching real Strapi v4).
        return projectEntryForPopulate(raw, params);
      },
      async findMany(uid: string, params: Record<string, unknown> = {}) {
        findManyCalls.push({ uid, params });
        const filters = params['filters'] as Record<string, unknown> | undefined;
        const idIn = extractIdInFilter(filters);
        const modelEntries = entries[uid];

        if (idIn) {
          if (!modelEntries) {
            return [];
          }
          const wantedIds = new Set(idIn.map((id) => Number(id)));
          const modelDef = contentTypes[uid];
          const isLocalized =
            (modelDef?.['pluginOptions'] as { i18n?: { localized?: boolean } } | undefined)?.i18n
              ?.localized === true;
          const requestedLocale = params['locale'];

          const matched: Array<Record<string, unknown>> = [];
          for (const entry of Object.values(modelEntries)) {
            if (!wantedIds.has(Number(entry['id']))) {
              continue;
            }
            // Simulate Strapi v4 i18n entityService default locale filter when locale !== 'all'
            if (isLocalized && requestedLocale !== 'all') {
              const effectiveLocale = typeof requestedLocale === 'string' ? requestedLocale : 'en';
              if (entry['locale'] && entry['locale'] !== effectiveLocale) {
                continue;
              }
            }
            matched.push(projectEntryForPopulate(entry, params));
          }
          return matched;
        }

        // Single-type lookup path (legacy findMany without $in filter)
        findOneCalls.push({ uid, id: 'single', params });
        if (!modelEntries) {
          return null;
        }
        const first = Object.values(modelEntries)[0];
        return first ? projectEntryForPopulate(first, params) : null;
      },
    },
    plugin(name: string) {
      if (name === 'content-manager') {
        return {
          service(serviceName: string) {
            if (serviceName === 'permission-checker') {
              return permissionCheckerService;
            }
            if (serviceName === 'components') {
              return {
                async findConfiguration(component: { uid: string }) {
                  const cfg = options.componentConfigurations?.[component.uid];
                  return cfg ? structuredClone(cfg) : { uid: component.uid, metadatas: {} };
                },
              };
            }
            throw new Error(`Unknown content-manager service: ${serviceName}`);
          },
        };
      }
      if (name === 'component-copier') {
        return {
          config(key?: string) {
            if (!key) {
              return configValues;
            }
            return (configValues as Record<string, unknown>)[key];
          },
          service(serviceName: string) {
            return registeredServices[serviceName];
          },
        };
      }
      throw new Error(`Unknown plugin: ${name}`);
    },
    __setPluginServices(services: Record<string, unknown>) {
      registeredServices = services;
    },
  };

  return { strapi, findOneCalls, findManyCalls };
}

export interface FakeKoaContext {
  request: { body: unknown };
  state: { userAbility?: unknown };
  status: number;
  body: unknown;
  badRequest: (message?: string, details?: unknown) => void;
  forbidden: (message?: string) => void;
  notFound: (message?: string) => void;
}

export function createFakeKoaContext(
  body: unknown,
  options: { userAbility?: unknown } = { userAbility: { rules: [] } },
): FakeKoaContext {
  const ctx: FakeKoaContext = {
    request: { body },
    state: options.userAbility !== undefined ? { userAbility: options.userAbility } : {},
    status: 200,
    body: undefined,
    badRequest(message = 'Bad Request', details?: unknown) {
      ctx.status = 400;
      ctx.body = { error: { status: 400, name: 'ValidationError', message, details } };
    },
    forbidden(message = 'Forbidden') {
      ctx.status = 403;
      ctx.body = { error: { status: 403, name: 'ForbiddenError', message } };
    },
    notFound(message = 'Not Found') {
      ctx.status = 404;
      ctx.body = { error: { status: 404, name: 'NotFoundError', message } };
    },
  };
  return ctx;
}
