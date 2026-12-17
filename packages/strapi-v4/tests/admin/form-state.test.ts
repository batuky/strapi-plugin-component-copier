import { describe, it, expect } from 'vitest';
import type { ExternalRef } from '@strapi-plugin-component-copier/core';
import { formatComponentForV4Form } from '../../admin/src/utils/form-state';
import { createV4SchemaFixtures } from '../fixtures/v4-runtime';

describe('formatComponentForV4Form (pure function)', () => {
  const registry = createV4SchemaFixtures();

  it('formats relations using mainFieldName from resolvedRefs without any layout metadata', () => {
    const resolvedRefs: ExternalRef[] = [
      {
        kind: 'relation',
        path: 'featuredBlogs',
        targetUid: 'api::blog.blog',
        relationType: 'oneToMany',
        isLocalizedTarget: true,
        mainFieldName: 'slug',
        items: [
          {
            id: 101,
            mainField: 'release-notes',
            publishedAt: '2026-01-01T00:00:00.000Z',
            locale: 'en',
          },
        ],
      },
    ];

    const formatted = formatComponentForV4Form({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'dynamiczone',
      data: {
        id: 99,
        heading: 'Hero',
        configJson: { columns: 2 },
        publishTime: '09:15',
        featuredBlogs: [],
      },
      resolvedRefs,
      currentSlotValue: [{ id: 4, __temp_key__: 1 }],
      initialSlotValue: [{ id: 12, __temp_key__: 5 }],
    });

    expect(formatted['id']).toBeUndefined();
    expect(formatted['__temp_key__']).toBe(13);
    expect(formatted['configJson']).toBe(JSON.stringify({ columns: 2 }, null, 2));
    expect(formatted['publishTime']).toBe('09:15:00');
    expect(formatted['featuredBlogs']).toEqual([
      {
        id: 101,
        slug: 'release-notes',
        mainField: 'release-notes',
        href: '/content-manager/collection-types/api::blog.blog/101',
        publicationState: 'published',
        publishedAt: '2026-01-01T00:00:00.000Z',
        locale: 'en',
        __temp_key__: 'a0',
      },
    ]);
  });

  it('still formats relation refs when mainFieldName is absent (older Clipboard Items)', () => {
    const formatted = formatComponentForV4Form({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'single',
      data: { heading: 'Legacy Hero', featuredBlogs: [] },
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'featuredBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [{ id: 102, mainField: 'Legacy Title', publishedAt: null }],
        },
      ],
      currentSlotValue: null,
    });

    expect(formatted['__temp_key__']).toBeUndefined();
    expect(formatted['featuredBlogs']).toEqual([
      {
        id: 102,
        mainField: 'Legacy Title',
        href: '/content-manager/collection-types/api::blog.blog/102',
        publicationState: 'draft',
        publishedAt: null,
        __temp_key__: 'a0',
      },
    ]);
  });

  it('pastes a resolved Relation Target with only identity fields using id as its fallback label', () => {
    const formatted = formatComponentForV4Form({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'single',
      data: { heading: 'Counter Hero', featuredBlogs: [] },
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'featuredBlogs',
          targetUid: 'api::counter.counter',
          relationType: 'manyToOne',
          isLocalizedTarget: false,
          items: [{ id: 7 }],
        },
      ],
      currentSlotValue: null,
    });

    expect(formatted['featuredBlogs']).toEqual([
      {
        id: 7,
        mainField: 7,
        href: '/content-manager/collection-types/api::counter.counter/7',
        publicationState: false,
        __temp_key__: 'a0',
      },
    ]);
  });
});
