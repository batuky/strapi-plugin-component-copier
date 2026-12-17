import { describe, expect, it } from 'vitest';
import { mergePermissionQuery, type AttributeSchema, type SchemaRegistry } from '../src/index';

const PAGE_ATTRIBUTES: Record<string, AttributeSchema> = {
  title: { type: 'string' },
  parentPage: { type: 'relation', relation: 'manyToOne', target: 'api::page.page' },
  cover: { type: 'media', multiple: false },
  metadata: { type: 'component', component: 'meta.metadata', repeatable: false },
  contentSections: { type: 'dynamiczone', components: ['sections.hero', 'sections.blog-slider'] },
};

describe('mergePermissionQuery', () => {
  it('derives populate from permission filters (such as createdBy) without populating scalar filters, merges with ownPopulate, and strips permission-only data', () => {
    const merged = mergePermissionQuery({
      permissionQuery: {
        locale: 'en',
        filters: {
          $and: [
            { createdBy: { id: { $eq: 7 } } },
            { status: { $eq: 'active' } },
          ],
        },
      },
      ownPopulate: {
        contentSections: { on: { 'sections.hero': { populate: { primaryCta: true } } } },
      },
    });

    expect(merged.query).toEqual({
      locale: 'en',
      filters: {
        $and: [
          { createdBy: { id: { $eq: 7 } } },
          { status: { $eq: 'active' } },
        ],
      },
      populate: {
        createdBy: true,
        contentSections: { on: { 'sections.hero': { populate: { primaryCta: true } } } },
      },
    });
    expect(merged.fields).toBeUndefined();

    const rawEntry = {
      id: 10,
      locale: 'en',
      createdBy: { id: 7, email: 'author@example.com' },
      contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Hello' }],
    };

    const stripped = merged.stripPermissionOnlyData(rawEntry);
    expect(stripped).toEqual({
      id: 10,
      locale: 'en',
      contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Hello' }],
    });
    expect(stripped).not.toHaveProperty('createdBy');
    expect(rawEntry.createdBy).toEqual({ id: 7, email: 'author@example.com' });
  });

  it('extracts nested relations from $or, $not, shorthand equality, and operator-only creator filters', () => {
    const merged = mergePermissionQuery({
      permissionQuery: {
        filters: {
          $or: [
            { createdBy: { id: 7 } },
            { author: { department: { id: { $eq: 5 } } } },
            { $not: { reviewer: { id: { $eq: 9 } } } },
            { updatedBy: { $notNull: true } },
          ],
        },
      },
      ownPopulate: { metadata: true },
    });

    expect(merged.populate).toEqual({
      createdBy: true,
      updatedBy: true,
      reviewer: true,
      author: { populate: { department: true } },
      metadata: true,
    });
  });

  it('merges overlapping filter-derived nested populates with ownPopulate and strips only permission-only nested keys (including inside arrays)', () => {
    const merged = mergePermissionQuery({
      permissionQuery: {
        filters: {
          $and: [
            { createdBy: { id: { $eq: 7 } } },
            { metadata: { owner: { id: { $eq: 7 } } } },
          ],
        },
      },
      ownPopulate: {
        metadata: { populate: { shareImage: { fields: ['id', 'url'] } } },
      },
    });

    expect(merged.populate).toEqual({
      createdBy: true,
      metadata: {
        populate: {
          owner: true,
          shareImage: { fields: ['id', 'url'] },
        },
      },
    });

    const stripped = merged.stripPermissionOnlyData({
      id: 1,
      createdBy: { id: 7 },
      metadata: [
        { metaTitle: 'SEO 1', owner: { id: 7 }, shareImage: { id: 88, url: '/og.png' } },
        { metaTitle: 'SEO 2', owner: { id: 7 }, shareImage: { id: 89, url: '/og2.png' } },
      ],
    });

    expect(stripped).toEqual({
      id: 1,
      metadata: [
        { metaTitle: 'SEO 1', shareImage: { id: 88, url: '/og.png' } },
        { metaTitle: 'SEO 2', shareImage: { id: 89, url: '/og2.png' } },
      ],
    });
  });

  it('supports empty ownPopulate (for Reference Resolution reuse): omits populate when none needed and strips permission-only fields', () => {
    const noPopulate = mergePermissionQuery({
      permissionQuery: { locale: 'en' },
    });
    expect(noPopulate.populate).toBeUndefined();
    expect(noPopulate.query).toEqual({ locale: 'en' });

    const withFilter = mergePermissionQuery({
      permissionQuery: { filters: { createdBy: { id: { $eq: 4 } } } },
    });
    expect(withFilter.populate).toEqual({ createdBy: true });
    expect(
      withFilter.stripPermissionOnlyData({
        id: 1,
        title: 'Blog Post',
        createdBy: { id: 4, email: 'author@example.com' },
      }),
    ).toEqual({ id: 1, title: 'Blog Post' });
  });

  it('unions root scalar condition fields into ownFields and strips permission-only scalars after RBAC', () => {
    const merged = mergePermissionQuery({
      permissionQuery: {
        filters: {
          $and: [
            { id: { $in: [1, 2] } },
            { visibility: { $eq: 'public' } },
            { createdBy: { id: { $eq: 7 } } },
          ],
        },
      },
      ownFields: ['id', 'name'],
    });

    expect(merged.fields).toEqual(['id', 'name', 'visibility']);
    expect(merged.populate).toEqual({ createdBy: true });
    expect(merged.query).toEqual({
      filters: {
        $and: [
          { id: { $in: [1, 2] } },
          { visibility: { $eq: 'public' } },
          { createdBy: { id: { $eq: 7 } } },
        ],
      },
      fields: ['id', 'name', 'visibility'],
      populate: { createdBy: true },
    });

    const stripped = merged.stripPermissionOnlyData({
      id: 1,
      name: 'Tag',
      visibility: 'public',
      createdBy: { id: 7 },
    });
    expect(stripped).toEqual({ id: 1, name: 'Tag' });
  });

  it('keeps ownFields unchanged when permission filters only mention fields already in ownFields', () => {
    const merged = mergePermissionQuery({
      permissionQuery: {
        filters: { id: { $in: [1, 2] } },
      },
      ownFields: ['id', 'title'],
    });

    expect(merged.fields).toEqual(['id', 'title']);
    expect(merged.populate).toBeUndefined();
    expect(merged.query).toEqual({
      filters: { id: { $in: [1, 2] } },
      fields: ['id', 'title'],
    });
  });

  it('populates operator-only relation filters below the top level using component and relation schemas from the registry', () => {
    const registry: SchemaRegistry = {
      contentTypes: {
        'api::page.page': {
          uid: 'api::page.page',
          attributes: {
            title: { type: 'string' },
            cat: { type: 'relation', relation: 'manyToOne', target: 'api::category.category' },
            meta: { type: 'component', component: 'meta.metadata', repeatable: false },
          },
        },
        'api::category.category': {
          uid: 'api::category.category',
          attributes: {
            name: { type: 'string' },
            owner: { type: 'relation', relation: 'manyToOne', target: 'api::user.user' },
          },
        },
      },
      components: {
        'meta.metadata': {
          uid: 'meta.metadata',
          attributes: {
            metaTitle: { type: 'string' },
            rel: { type: 'relation', relation: 'manyToOne', target: 'api::tag.tag' },
            shareImage: { type: 'media', multiple: false },
          },
        },
      },
    };

    const merged = mergePermissionQuery({
      permissionQuery: {
        filters: {
          $and: [
            { cat: { owner: { $notNull: true } } },
            { cat: { name: { $notNull: true } } },
            { meta: { rel: { $notNull: true } } },
            { meta: { shareImage: { $notNull: true } } },
            { meta: { metaTitle: { $notNull: true } } },
          ],
        },
      },
      modelAttributes: registry.contentTypes['api::page.page']!.attributes,
      registry,
    });

    expect(merged.populate).toEqual({
      cat: { populate: { owner: true } },
      meta: { populate: { rel: true, shareImage: true } },
    });
  });

  it('preserves ownPopulate fields when a filter-derived relation overlaps, adding only scalar fields referenced by the filter and stripping them afterwards', () => {
    const sameField = mergePermissionQuery({
      permissionQuery: {
        filters: { author: { id: { $eq: 5 } } },
      },
      ownPopulate: {
        author: { fields: ['id', 'name'] },
      },
    });
    expect(sameField.populate).toEqual({
      author: { fields: ['id', 'name'] },
    });

    const extraField = mergePermissionQuery({
      permissionQuery: {
        filters: { author: { department: { $eq: 'eng' } } },
      },
      ownPopulate: {
        author: { fields: ['id', 'name'] },
      },
    });
    expect(extraField.populate).toEqual({
      author: { fields: ['id', 'name', 'department'] },
    });
    expect(
      extraField.stripPermissionOnlyData({
        id: 1,
        author: { id: 2, name: 'Ada', department: 'eng' },
      }),
    ).toEqual({
      id: 1,
      author: { id: 2, name: 'Ada' },
    });

    const operatorOnly = mergePermissionQuery({
      permissionQuery: {
        filters: { parentPage: { $notNull: true } },
      },
      ownPopulate: {
        parentPage: { fields: ['id', 'title'] },
      },
      modelAttributes: PAGE_ATTRIBUTES,
    });
    expect(operatorOnly.populate).toEqual({
      parentPage: { fields: ['id', 'title'] },
    });
  });

  it('preserves a Dynamic Zone on fragment in ownPopulate when filter-derived requirements overlap the same slot', () => {
    const merged = mergePermissionQuery({
      permissionQuery: {
        filters: { contentSections: { $notNull: true } },
      },
      ownPopulate: {
        contentSections: {
          on: {
            'sections.hero': { populate: { primaryCta: true } },
          },
        },
      },
      modelAttributes: PAGE_ATTRIBUTES,
    });

    expect(merged.populate).toEqual({
      contentSections: {
        on: {
          'sections.hero': { populate: { primaryCta: true } },
        },
      },
    });
  });
});
