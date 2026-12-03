import type { SchemaRegistry } from '../../src/index';

export function createPageSchemaRegistry(): SchemaRegistry {
  return {
    contentTypes: {
      'api::page.page': {
        uid: 'api::page.page',
        mainField: 'title',
        options: { draftAndPublish: true },
        pluginOptions: { i18n: { localized: true } },
        attributes: {
          title: { type: 'string', required: true },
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
            components: [
              'sections.hero',
              'sections.blog-slider',
              'sections.recursive-tree',
              'sections.cycle-root',
            ],
          },
        },
      },
      'api::landing.landing': {
        uid: 'api::landing.landing',
        mainField: 'title',
        options: { draftAndPublish: true },
        pluginOptions: { i18n: { localized: true } },
        attributes: {
          title: { type: 'string', required: true },
          seo: {
            type: 'component',
            component: 'meta.metadata',
            repeatable: false,
          },
          topBanner: {
            type: 'dynamiczone',
            components: ['sections.hero'],
            max: 2,
          },
          bodySections: {
            type: 'dynamiczone',
            components: ['sections.hero', 'sections.blog-slider'],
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
      'api::author.author': {
        uid: 'api::author.author',
        mainField: 'fullName',
        options: { draftAndPublish: false },
        pluginOptions: { i18n: { localized: false } },
        attributes: {
          fullName: { type: 'string' },
          bio: { type: 'text' },
        },
      },
      'api::category.category': {
        uid: 'api::category.category',
        mainField: 'name',
        options: { draftAndPublish: true },
        pluginOptions: { i18n: { localized: false } },
        attributes: {
          name: { type: 'string' },
        },
      },
      'api::tag.tag': {
        uid: 'api::tag.tag',
        mainField: 'slug',
        options: { draftAndPublish: false },
        pluginOptions: { i18n: { localized: false } },
        attributes: {
          slug: { type: 'uid' },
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
          structuredData: { type: 'json' },
          internalNotes: { type: 'text', private: true },
        },
      },
      'elements.highlight': {
        uid: 'elements.highlight',
        info: { displayName: 'Highlight' },
        attributes: {
          label: { type: 'string' },
          metric: { type: 'integer' },
          icon: { type: 'media', multiple: false },
        },
      },
      'sections.hero': {
        uid: 'sections.hero',
        info: { displayName: 'Hero Section' },
        attributes: {
          heading: { type: 'string' },
          bodyHtml: { type: 'richtext' },
          richBlocks: { type: 'blocks' },
          theme: { type: 'enumeration', enum: ['light', 'dark', 'brand'] },
          publishDate: { type: 'date' },
          publishTime: { type: 'time' },
          scheduledAt: { type: 'datetime' },
          extraConfig: { type: 'json' },
          accentColor: { type: 'customField', customField: 'plugin::color-picker.color' },
          isFeatured: { type: 'boolean' },
          priority: { type: 'integer' },
          apiSecret: { type: 'password' },
          internalAuditToken: { type: 'string', private: true },
          backgroundImage: { type: 'media', multiple: false },
          gallery: { type: 'media', multiple: true },
          featuredBlogs: { type: 'relation', relation: 'oneToMany', target: 'api::blog.blog' },
          category: { type: 'relation', relation: 'manyToOne', target: 'api::category.category' },
          leadAuthor: { type: 'relation', relation: 'oneToOne', target: 'api::author.author' },
          relatedTags: { type: 'relation', relation: 'manyToMany', target: 'api::tag.tag' },
          primaryCta: { type: 'component', component: 'elements.cta', repeatable: false },
          secondaryCta: { type: 'component', component: 'elements.cta', repeatable: false },
          cards: { type: 'component', component: 'elements.card', repeatable: true },
        },
      },
      'elements.cta': {
        uid: 'elements.cta',
        info: { displayName: 'CTA Button' },
        attributes: {
          text: { type: 'string' },
          url: { type: 'string' },
          icon: { type: 'media', multiple: false },
          secretKey: { type: 'password' },
        },
      },
      // Level 2 -> Level 3 -> Level 4 nesting chain
      'elements.card': {
        uid: 'elements.card',
        info: { displayName: 'Card' },
        attributes: {
          title: { type: 'string' },
          summary: { type: 'richtext' },
          thumbnail: { type: 'media', multiple: false },
          privateTrackingId: { type: 'string', private: true },
          badge: { type: 'component', component: 'elements.badge', repeatable: false },
        },
      },
      'elements.badge': {
        uid: 'elements.badge',
        info: { displayName: 'Badge' },
        attributes: {
          caption: { type: 'string' },
          badgeImage: { type: 'media', multiple: false },
          tags: { type: 'component', component: 'elements.tag-item', repeatable: true },
        },
      },
      'elements.tag-item': {
        uid: 'elements.tag-item',
        info: { displayName: 'Tag Item' },
        attributes: {
          name: { type: 'string' },
          linkedBlog: { type: 'relation', relation: 'oneToOne', target: 'api::blog.blog' },
          hiddenFlag: { type: 'boolean', private: true },
        },
      },
      'sections.blog-slider': {
        uid: 'sections.blog-slider',
        info: { displayName: 'Blog Slider' },
        attributes: {
          title: { type: 'string' },
          slides: { type: 'component', component: 'elements.slide', repeatable: true },
        },
      },
      'elements.slide': {
        uid: 'elements.slide',
        info: { displayName: 'Slide' },
        attributes: {
          overrideTitle: { type: 'string' },
          thumbnail: { type: 'media', multiple: false },
          blog: { type: 'relation', relation: 'manyToOne', target: 'api::blog.blog' },
        },
      },
      // Self-recursive cycle
      'sections.recursive-tree': {
        uid: 'sections.recursive-tree',
        info: { displayName: 'Recursive Tree' },
        attributes: {
          label: { type: 'string' },
          rootNode: { type: 'component', component: 'elements.tree-node', repeatable: false },
        },
      },
      'elements.tree-node': {
        uid: 'elements.tree-node',
        info: { displayName: 'Tree Node' },
        attributes: {
          title: { type: 'string' },
          children: { type: 'component', component: 'elements.tree-node', repeatable: true },
        },
      },
      // Mutual cycle A -> B -> A
      'sections.cycle-root': {
        uid: 'sections.cycle-root',
        info: { displayName: 'Cycle Root' },
        attributes: {
          nodeA: { type: 'component', component: 'elements.cycle-a', repeatable: false },
        },
      },
      'elements.cycle-a': {
        uid: 'elements.cycle-a',
        info: { displayName: 'Cycle A' },
        attributes: {
          name: { type: 'string' },
          nextB: { type: 'component', component: 'elements.cycle-b', repeatable: false },
        },
      },
      'elements.cycle-b': {
        uid: 'elements.cycle-b',
        info: { displayName: 'Cycle B' },
        attributes: {
          name: { type: 'string' },
          backA: { type: 'component', component: 'elements.cycle-a', repeatable: false },
        },
      },
    },
  };
}
