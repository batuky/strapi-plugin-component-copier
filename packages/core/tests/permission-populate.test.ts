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

  it('normalizes string, array, and object permissionQuery.populate shapes and merges with ownPopulate', () => {
    const fromString = mergePermissionQuery({
      permissionQuery: { populate: 'author.team' },
      ownPopulate: { metadata: true },
    });
    expect(fromString.populate).toEqual({
      author: { populate: { team: true } },
      metadata: true,
    });

    const fromArray = mergePermissionQuery({
      permissionQuery: { populate: ['createdBy', 'owner.department'] },
      ownPopulate: { metadata: true },
    });
    expect(fromArray.populate).toEqual({
      createdBy: true,
      owner: { populate: { department: true } },
      metadata: true,
    });

    const fromObject = mergePermissionQuery({
      permissionQuery: { populate: { createdBy: { fields: ['id'] }, author: { populate: 'team' } } },
      ownPopulate: { metadata: true },
    });
    expect(fromObject.populate).toEqual({
      createdBy: { fields: ['id'] },
      author: { populate: { team: true } },
      metadata: true,
    });
  });

  it('expands wildcard "*" permission populate using modelAttributes without narrowing ownPopulate, and strips permission-only relations', () => {
    const ownPopulate = {
      contentSections: {
        on: {
          'sections.hero': { populate: { primaryCta: true } },
          'sections.blog-slider': true,
        },
      },
    };
    const merged = mergePermissionQuery({
      permissionQuery: { populate: '*' },
      ownPopulate,
      modelAttributes: PAGE_ATTRIBUTES,
    });

    expect(merged.populate).toEqual({
      createdBy: true,
      updatedBy: true,
      parentPage: true,
      cover: true,
      metadata: true,
      contentSections: ownPopulate.contentSections,
    });

    const stripped = merged.stripPermissionOnlyData({
      id: 1,
      title: 'Home',
      createdBy: { id: 2 },
      parentPage: { id: 3 },
      cover: { id: 4 },
      metadata: { id: 5 },
      contentSections: [{ id: 10, __component: 'sections.hero', heading: 'Hi' }],
    });
    expect(stripped).toEqual({
      id: 1,
      title: 'Home',
      contentSections: [{ id: 10, __component: 'sections.hero', heading: 'Hi' }],
    });
  });

  it('merges overlapping keys without narrowing fields, nested populate, or Dynamic Zone on fragments, and strips only permission-only nested keys', () => {
    const merged = mergePermissionQuery({
      permissionQuery: {
        populate: {
          createdBy: true,
          author: true,
          reviewer: { fields: ['id'] },
          metadata: { populate: { owner: true } },
          contentSections: {
            on: {
              'sections.hero': { populate: { creator: true } },
            },
          },
        },
      },
      ownPopulate: {
        author: { fields: ['id'] },
        reviewer: { fields: ['id', 'name'] },
        metadata: { populate: { shareImage: { fields: ['id', 'url'] } } },
        contentSections: {
          on: {
            'sections.hero': { populate: { primaryCta: true } },
            'sections.blog-slider': true,
          },
        },
      },
    });

    expect(merged.populate).toEqual({
      createdBy: true,
      // `true` + `{ fields: ['id'] }` must not narrow `true` to only `['id']`
      author: true,
      // two explicit `fields` arrays take their union
      reviewer: { fields: ['id', 'name'] },
      // nested populates merge
      metadata: {
        populate: {
          owner: true,
          shareImage: { fields: ['id', 'url'] },
        },
      },
      // Dynamic Zone `on` fragments merge without dropping sibling UIDs
      contentSections: {
        on: {
          'sections.hero': {
            populate: {
              creator: true,
              primaryCta: true,
            },
          },
          'sections.blog-slider': true,
        },
      },
    });

    const stripped = merged.stripPermissionOnlyData({
      id: 1,
      createdBy: { id: 7 },
      author: { id: 2, email: 'a@b.com' },
      reviewer: { id: 3, name: 'Rev' },
      metadata: {
        metaTitle: 'SEO',
        owner: { id: 7 },
        shareImage: { id: 88, url: '/og.png' },
      },
      contentSections: [
        {
          id: 10,
          __component: 'sections.hero',
          heading: 'Hero',
          creator: { id: 7 },
          primaryCta: { id: 11, label: 'Go' },
        },
      ],
    });

    expect(stripped).toEqual({
      id: 1,
      author: { id: 2, email: 'a@b.com' },
      reviewer: { id: 3, name: 'Rev' },
      metadata: {
        metaTitle: 'SEO',
        shareImage: { id: 88, url: '/og.png' },
      },
      contentSections: [
        {
          id: 10,
          __component: 'sections.hero',
          heading: 'Hero',
          primaryCta: { id: 11, label: 'Go' },
        },
      ],
    });
  });

  it('supports empty ownPopulate (for Reference Resolution reuse): omits populate when none needed, preserves "*" when wildcard without schema, and strips permission-only fields', () => {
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

    const withWildcard = mergePermissionQuery({
      permissionQuery: { populate: '*' },
    });
    expect(withWildcard.populate).toBe('*');
    expect(withWildcard.query).toEqual({ populate: '*' });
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

  it('drops non-populate keys (such as count) from permission populate nodes during merge', () => {
    const merged = mergePermissionQuery({
      permissionQuery: {
        populate: {
          metadata: { count: true, populate: { owner: true } },
        },
      },
      ownPopulate: {
        metadata: { populate: { shareImage: true } },
      },
    });

    expect(merged.populate).toEqual({
      metadata: {
        populate: {
          owner: true,
          shareImage: true,
        },
      },
    });
  });
});
