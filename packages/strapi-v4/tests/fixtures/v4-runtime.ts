import type { SchemaRegistry } from '@strapi-plugin-component-copier/core';

export interface FakePermissionCheckerRules {
  canReadModel?: boolean;
  canReadEntity?: (entity: Record<string, unknown>) => boolean;
  canReadField?: (entity: Record<string, unknown>, field: string) => boolean;
  sanitizeOutput?: (entity: Record<string, unknown>) => Record<string, unknown>;
}

export interface FakeFindOneCall {
  uid: string;
  id: string | number;
  params: Record<string, unknown>;
}

export interface FakeStrapiV4RuntimeOptions {
  entries?: Record<string, Record<string | number, Record<string, unknown>>>;
  permissions?: FakePermissionCheckerRules;
  pluginConfig?: { maxDepth?: number; maxHistoryItems?: number };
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

export function createFakeStrapiV4Runtime(options: FakeStrapiV4RuntimeOptions = {}) {
  const schema = createV4SchemaFixtures();
  const findOneCalls: FakeFindOneCall[] = [];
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
      kind: 'collectionType',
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
      const canModel = hasAbility && (perms.canReadModel ?? true);

      const canRead = (entity?: Record<string, unknown>, field?: string): boolean => {
        if (!canModel) {
          return false;
        }
        if (entity && perms.canReadEntity && !perms.canReadEntity(entity)) {
          return false;
        }
        if (entity && field && perms.canReadField && !perms.canReadField(entity, field)) {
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
          read: async (query: Record<string, unknown>) => query,
        },
        sanitizeOutput: async (entity: Record<string, unknown>) =>
          perms.sanitizeOutput ? perms.sanitizeOutput(entity) : entity,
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
        return entries[uid]?.[id] ?? entries[uid]?.[String(id)] ?? null;
      },
      async findMany(uid: string, params: Record<string, unknown> = {}) {
        findOneCalls.push({ uid, id: 'single', params });
        const modelEntries = entries[uid];
        if (!modelEntries) {
          return null;
        }
        return Object.values(modelEntries)[0] ?? null;
      },
    },
    plugin(name: string) {
      if (name === 'content-manager') {
        return {
          service(serviceName: string) {
            if (serviceName === 'permission-checker') {
              return permissionCheckerService;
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

  return { strapi, findOneCalls };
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
