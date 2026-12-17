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
});
