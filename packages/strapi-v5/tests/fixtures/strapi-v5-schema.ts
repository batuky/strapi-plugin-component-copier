import type { ComponentSchema, ContentTypeSchema } from '@strapi-plugin-component-copier/core';

export const V5_CONTENT_TYPES: Record<string, ContentTypeSchema> = {
  'api::page.page': {
    uid: 'api::page.page',
    mainField: 'title',
    options: { draftAndPublish: true },
    pluginOptions: { i18n: { localized: true } },
    attributes: {
      title: { type: 'string', required: true },
      slug: { type: 'uid' },
      metadata: {
        type: 'component',
        component: 'meta.seo',
        repeatable: false,
      },
      highlights: {
        type: 'component',
        component: 'elements.highlight',
        repeatable: true,
        max: 3,
      },
      secondaryHighlights: {
        type: 'component',
        component: 'elements.highlight',
        repeatable: true,
      },
      sections: {
        type: 'dynamiczone',
        components: ['sections.hero', 'sections.faq', 'sections.rich-article', 'sections.showcase'],
      },
    },
  },
  'api::homepage.homepage': {
    uid: 'api::homepage.homepage',
    mainField: 'siteTitle',
    options: { draftAndPublish: true },
    pluginOptions: { i18n: { localized: false } },
    attributes: {
      siteTitle: { type: 'string' },
      metadata: {
        type: 'component',
        component: 'meta.seo',
        repeatable: false,
      },
      sections: {
        type: 'dynamiczone',
        components: ['sections.hero'],
      },
    },
  },
  'api::article.article': {
    uid: 'api::article.article',
    mainField: 'title',
    options: { draftAndPublish: true },
    pluginOptions: { i18n: { localized: true } },
    attributes: {
      title: { type: 'string' },
      slug: { type: 'uid' },
    },
  },
  'api::category.category': {
    uid: 'api::category.category',
    mainField: 'name',
    options: { draftAndPublish: false },
    pluginOptions: { i18n: { localized: false } },
    attributes: {
      name: { type: 'string' },
      slug: { type: 'uid' },
    },
  },
  'api::author.author': {
    uid: 'api::author.author',
    mainField: 'fullName',
    options: { draftAndPublish: true },
    pluginOptions: { i18n: { localized: true } },
    attributes: {
      fullName: { type: 'string' },
      bio: { type: 'text' },
    },
  },
};

export const V5_COMPONENTS: Record<string, ComponentSchema> = {
  'meta.seo': {
    uid: 'meta.seo',
    info: { displayName: 'SEO Metadata' },
    attributes: {
      metaTitle: { type: 'string', required: true },
      metaDescription: { type: 'text' },
      noIndex: { type: 'boolean' },
      robotsConfig: { type: 'json' },
      shareImage: { type: 'media', multiple: false },
      internalNotes: { type: 'string', private: true },
    },
  },
  'elements.cta': {
    uid: 'elements.cta',
    info: { displayName: 'CTA Button' },
    attributes: {
      label: { type: 'string' },
      href: { type: 'string' },
      variant: { type: 'enumeration', enum: ['primary', 'secondary'] },
      secretToken: { type: 'password' },
    },
  },
  'elements.highlight': {
    uid: 'elements.highlight',
    info: { displayName: 'Highlight Card' },
    attributes: {
      title: { type: 'string' },
      description: { type: 'text' },
      order: { type: 'integer' },
      cta: {
        type: 'component',
        component: 'elements.cta',
        repeatable: false,
      },
    },
  },
  'sections.hero': {
    uid: 'sections.hero',
    info: { displayName: 'Hero Section' },
    attributes: {
      title: { type: 'string' },
      bodyBlocks: { type: 'blocks' },
      enabled: { type: 'boolean' },
      themeJson: { type: 'json' },
      apiKey: { type: 'password' },
      internalFlag: { type: 'string', private: true },
      primaryCta: {
        type: 'component',
        component: 'elements.cta',
        repeatable: false,
      },
      highlights: {
        type: 'component',
        component: 'elements.highlight',
        repeatable: true,
      },
      cover: { type: 'media', multiple: false },
      featuredArticles: {
        type: 'relation',
        relation: 'oneToMany',
        target: 'api::article.article',
      },
    },
  },
  'sections.faq': {
    uid: 'sections.faq',
    info: { displayName: 'FAQ Section' },
    attributes: {
      heading: { type: 'string' },
      items: {
        type: 'component',
        component: 'elements.highlight',
        repeatable: true,
      },
    },
  },
  'sections.rich-article': {
    uid: 'sections.rich-article',
    info: { displayName: 'Rich Article' },
    attributes: {
      title: { type: 'string' },
      content: { type: 'blocks' },
      publishedDate: { type: 'date' },
    },
  },
  'elements.card-media': {
    uid: 'elements.card-media',
    info: { displayName: 'Card Media' },
    attributes: {
      caption: { type: 'string' },
      icon: { type: 'media', multiple: false },
      attachments: { type: 'media', multiple: true },
      linkedArticle: {
        type: 'relation',
        relation: 'oneToOne',
        target: 'api::article.article',
      },
      relatedAuthors: {
        type: 'relation',
        relation: 'manyToMany',
        target: 'api::author.author',
      },
    },
  },
  'elements.showcase-item': {
    uid: 'elements.showcase-item',
    info: { displayName: 'Showcase Item' },
    attributes: {
      title: { type: 'string' },
      primaryCategory: {
        type: 'relation',
        relation: 'manyToOne',
        target: 'api::category.category',
      },
      nestedCard: {
        type: 'component',
        component: 'elements.card-media',
        repeatable: false,
      },
    },
  },
  'sections.showcase': {
    uid: 'sections.showcase',
    info: { displayName: 'Showcase Section' },
    attributes: {
      title: { type: 'string' },
      bodyBlocks: { type: 'blocks' },
      cover: { type: 'media', multiple: false },
      gallery: { type: 'media', multiple: true },
      leadArticle: {
        type: 'relation',
        relation: 'oneToOne',
        target: 'api::article.article',
      },
      featuredArticles: {
        type: 'relation',
        relation: 'oneToMany',
        target: 'api::article.article',
      },
      primaryCategory: {
        type: 'relation',
        relation: 'manyToOne',
        target: 'api::category.category',
      },
      categories: {
        type: 'relation',
        relation: 'manyToMany',
        target: 'api::category.category',
      },
      items: {
        type: 'component',
        component: 'elements.showcase-item',
        repeatable: true,
      },
    },
  },
};

export const SAMPLE_BLOCKS = [
  {
    type: 'paragraph',
    children: [{ type: 'text', text: 'Strapi v5 rich text block', bold: true }],
  },
];
