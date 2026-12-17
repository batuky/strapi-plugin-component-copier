import { describe, expect, it } from 'vitest';
import type { ExternalRef } from '@strapi-plugin-component-copier/core';
import { formatComponentForV5FormState } from '../admin/src/utils/formStateMapper';
import { normalizeRegistryFromStrapi } from '../server/src/types';
import { V5_COMPONENTS, V5_CONTENT_TYPES } from './fixtures/strapi-v5-schema';

describe('formatComponentForV5FormState (pure function)', () => {
  const registry = normalizeRegistryFromStrapi({
    contentTypes: V5_CONTENT_TYPES as never,
    components: V5_COMPONENTS as never,
    config: { get: () => undefined as never },
    plugin: () => ({ service: () => undefined }),
    documents: () => ({ findOne: async () => null, findFirst: async () => null }),
  });

  it('formats relation chips using mainFieldName from resolvedRefs without external state', () => {
    const resolvedRefs: ExternalRef[] = [
      {
        kind: 'relation',
        path: 'featuredArticles',
        targetUid: 'api::article.article',
        relationType: 'oneToMany',
        isLocalizedTarget: true,
        mainFieldName: 'slug',
        items: [
          {
            id: 10,
            documentId: 'art-1',
            mainField: 'release-notes',
            locale: 'en',
            publishedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
    ];

    const formatted = formatComponentForV5FormState({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'dynamiczone',
      data: { id: 99, heading: 'Hero', featuredArticles: [] },
      resolvedRefs,
      currentSlotValue: [{ __temp_key__: 'a0' }],
    });

    expect(formatted['id']).toBeUndefined();
    expect(typeof formatted['__temp_key__']).toBe('string');
    expect(formatted['__temp_key__']).not.toBe('a0');
    expect(formatted['featuredArticles']).toEqual({
      connect: [
        expect.objectContaining({
          id: 10,
          documentId: 'art-1',
          slug: 'release-notes',
          label: 'release-notes',
          status: 'published',
          locale: 'en',
        }),
      ],
      disconnect: [],
    });
  });

  it('pasting the same Clipboard Item twice with different resolved Main Fields formats each paste strictly from its own resolved data', () => {
    const sharedData = { heading: 'Shared Hero', featuredArticles: [] };

    const firstPaste = formatComponentForV5FormState({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'dynamiczone',
      data: sharedData,
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          mainFieldName: 'slug',
          items: [{ id: 10, documentId: 'art-1', mainField: 'release-notes', locale: 'en' }],
        },
      ],
      currentSlotValue: [],
    });

    const secondPaste = formatComponentForV5FormState({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'dynamiczone',
      data: sharedData,
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          mainFieldName: 'title',
          items: [{ id: 10, documentId: 'art-1', mainField: 'Release Notes', locale: 'en' }],
        },
      ],
      currentSlotValue: [],
    });

    const firstConnect = (firstPaste['featuredArticles'] as { connect: Record<string, unknown>[] })
      .connect[0]!;
    const secondConnect = (secondPaste['featuredArticles'] as { connect: Record<string, unknown>[] })
      .connect[0]!;

    expect(firstConnect['slug']).toBe('release-notes');
    expect(firstConnect['title']).toBeUndefined();
    expect(secondConnect['title']).toBe('Release Notes');
    expect(secondConnect['slug']).toBeUndefined();
  });

  it('pastes resolved Relation Targets with only identity fields using documentId then id as fallback labels', () => {
    const formatted = formatComponentForV5FormState({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'dynamiczone',
      data: { heading: 'Counter Hero', featuredArticles: [] },
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::counter.counter',
          relationType: 'oneToMany',
          isLocalizedTarget: false,
          items: [{ id: 7, documentId: 'cnt-7' }, { id: 8 }],
        },
      ],
      currentSlotValue: [],
    });

    expect(formatted['featuredArticles']).toEqual({
      connect: [
        expect.objectContaining({
          id: 7,
          documentId: 'cnt-7',
          label: 'cnt-7',
        }),
        expect.objectContaining({
          id: 8,
          label: '8',
        }),
      ],
      disconnect: [],
    });
  });

  it('uses resolved status (published, draft, modified) even when publishedAt is null on the Draft tab', () => {
    const formatted = formatComponentForV5FormState({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'dynamiczone',
      data: { heading: 'Hero', featuredArticles: [] },
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          mainFieldName: 'title',
          items: [
            { id: 1, documentId: 'art-pub', mainField: 'Published', locale: 'en', publishedAt: null, status: 'published' },
            { id: 2, documentId: 'art-draft', mainField: 'Draft', locale: 'en', publishedAt: null, status: 'draft' },
            { id: 3, documentId: 'art-mod', mainField: 'Modified', locale: 'en', publishedAt: null, status: 'modified' },
          ],
        },
      ],
      currentSlotValue: [],
    });

    const connect = (formatted['featuredArticles'] as { connect: Record<string, unknown>[] }).connect;
    expect(connect.map((c) => c['status'])).toEqual(['published', 'draft', 'modified']);
  });

  it('omits status when Draft & Publish is disabled on the target content type so Content Manager renders no badge', () => {
    const formatted = formatComponentForV5FormState({
      registry,
      componentUid: 'sections.showcase',
      slotKind: 'dynamiczone',
      data: { title: 'Showcase', categories: [] },
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'categories',
          targetUid: 'api::category.category',
          relationType: 'manyToMany',
          isLocalizedTarget: false,
          mainFieldName: 'name',
          items: [{ id: 21, documentId: 'cat-1', mainField: 'News' }],
        },
      ],
      currentSlotValue: [],
    });

    const connect = (formatted['categories'] as { connect: Record<string, unknown>[] }).connect;
    expect(connect).toHaveLength(1);
    expect(connect[0]).not.toHaveProperty('status');
    expect(connect[0]).toMatchObject({ id: 21, documentId: 'cat-1', label: 'News' });
  });

  it('works with a browser-shaped registry containing only the Target Entry content type', () => {
    const browserRegistry = {
      contentTypes: { 'api::page.page': registry.contentTypes['api::page.page']! },
      components: registry.components,
    };

    const formatted = formatComponentForV5FormState({
      registry: browserRegistry,
      componentUid: 'sections.showcase',
      slotKind: 'dynamiczone',
      data: { title: 'Showcase', featuredArticles: [], categories: [] },
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          mainFieldName: 'title',
          items: [
            { id: 1, documentId: 'art-pub', mainField: 'Published', locale: 'en', publishedAt: null, status: 'published' },
            { id: 2, documentId: 'art-mod', mainField: 'Modified', locale: 'en', publishedAt: null, status: 'modified' },
          ],
        },
        {
          kind: 'relation',
          path: 'categories',
          targetUid: 'api::category.category',
          relationType: 'manyToMany',
          isLocalizedTarget: false,
          mainFieldName: 'name',
          items: [{ id: 21, documentId: 'cat-1', mainField: 'News' }],
        },
      ],
      currentSlotValue: [],
    });

    const articles = (formatted['featuredArticles'] as { connect: Record<string, unknown>[] }).connect;
    const categories = (formatted['categories'] as { connect: Record<string, unknown>[] }).connect;
    expect(articles.map((c) => c['status'])).toEqual(['published', 'modified']);
    expect(categories[0]).not.toHaveProperty('status');
  });

  it('keeps pasting older Relation Target items that lack a status field', () => {
    const formatted = formatComponentForV5FormState({
      registry,
      componentUid: 'sections.hero',
      slotKind: 'dynamiczone',
      data: { heading: 'Legacy Hero', featuredArticles: [] },
      resolvedRefs: [
        {
          kind: 'relation',
          path: 'featuredArticles',
          targetUid: 'api::article.article',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          mainFieldName: 'title',
          items: [
            { id: 1, documentId: 'art-old-pub', mainField: 'Old Published', locale: 'en', publishedAt: '2026-01-01T00:00:00.000Z' },
            { id: 2, documentId: 'art-old-draft', mainField: 'Old Draft', locale: 'en', publishedAt: null },
            { id: 3, documentId: 'art-old-minimal', mainField: 'Old Minimal', locale: 'en' },
          ],
        },
      ],
      currentSlotValue: [],
    });

    const connect = (formatted['featuredArticles'] as { connect: Record<string, unknown>[] }).connect;
    expect(connect).toHaveLength(3);
    expect(connect[0]!['status']).toBe('published');
    expect(connect[1]!['status']).toBe('draft');
    expect(connect[2]).not.toHaveProperty('status');
  });
});
