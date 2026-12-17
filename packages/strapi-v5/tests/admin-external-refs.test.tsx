// @vitest-environment jsdom
import * as React from 'react';
import { DesignSystemProvider } from '@strapi/design-system';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntlProvider } from 'react-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLIPBOARD_STORAGE_KEY,
  type ClipboardItemV1,
  type ExternalRef,
} from '@strapi-plugin-component-copier/core';
import { SAMPLE_BLOCKS, V5_COMPONENTS, V5_CONTENT_TYPES } from './fixtures/strapi-v5-schema';

interface MockFormState {
  values: Record<string, unknown>;
  initialValues: Record<string, unknown>;
  modified: boolean;
  disabled: boolean;
  getValues: () => Record<string, unknown>;
  onChange: (path: string, value: unknown) => void;
  addFieldRow: (field: string, value: Record<string, unknown>, addAtIndex?: number) => void;
}

interface MockCMContext {
  model: string;
  slug: string;
  collectionType: string;
  id?: string;
  isCreatingEntry: boolean;
  isSingleType: boolean;
  hasDraftAndPublish: boolean;
  isLoading: boolean;
  contentType: Record<string, unknown>;
  components: Record<string, unknown>;
}

const mockPost = vi.fn();
const mockToggleNotification = vi.fn();

let currentFormState: MockFormState;
let currentCMContext: MockCMContext;
let formListeners = new Set<() => void>();

function notifyFormChange() {
  for (const listener of formListeners) {
    listener();
  }
}

vi.mock('@strapi/strapi/admin', () => ({
  useForm: (_consumerName: string, selector: (state: MockFormState) => unknown) => {
    const [, forceUpdate] = React.useReducer((c: number) => c + 1, 0);
    React.useEffect(() => {
      formListeners.add(forceUpdate);
      return () => {
        formListeners.delete(forceUpdate);
      };
    }, []);
    return selector(currentFormState);
  },
  unstable_useContentManagerContext: () => currentCMContext,
  useDocumentRBAC: (
    _consumerName: string,
    selector: (state: { canCreate: boolean; canUpdate: boolean; isLoading: boolean }) => unknown,
  ) => selector({ canCreate: true, canUpdate: true, isLoading: false }),
  useFetchClient: () => ({
    post: mockPost,
    get: vi.fn(),
    put: vi.fn(),
    del: vi.fn(),
  }),
  useNotification: () => ({
    toggleNotification: mockToggleNotification,
  }),
}));

import { ComponentCopierPanel } from '../admin/src/components/ComponentCopierPanel';
import { useComponentCopier } from '../admin/src/hooks/useComponentCopier';
import enTranslations from '../admin/src/translations/en.json';
import trTranslations from '../admin/src/translations/tr.json';

function prefixTranslations(dict: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(dict).map(([key, value]) => [`component-copier.${key}`, value]),
  );
}

function seedHistory(items: ClipboardItemV1[]) {
  window.localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(items));
}

function setupEditViewState(
  overrides: {
    model?: string;
    documentId?: string;
    locale?: string;
    hasDraftAndPublish?: boolean;
    values?: Record<string, unknown>;
  } = {},
) {
  const model = overrides.model ?? 'api::page.page';
  const locale = overrides.locale ?? 'en';
  const values: Record<string, unknown> = structuredClone(
    overrides.values ?? {
      title: 'Target Page',
      locale,
      metadata: null,
      highlights: [],
      secondaryHighlights: [],
      sections: [],
    },
  );

  const onChangeSpy = vi.fn((path: string, value: unknown) => {
    currentFormState.values = {
      ...currentFormState.values,
      [path]: value,
    };
    currentFormState.modified = true;
    notifyFormChange();
  });

  const addFieldRowSpy = vi.fn(
    (field: string, value: Record<string, unknown>, addAtIndex?: number) => {
      const existing = Array.isArray(currentFormState.values[field])
        ? [...(currentFormState.values[field] as Record<string, unknown>[])]
        : [];
      const insertAt =
        addAtIndex === undefined
          ? existing.length
          : Math.max(0, Math.min(addAtIndex, existing.length));
      existing.splice(insertAt, 0, value);
      currentFormState.values = {
        ...currentFormState.values,
        [field]: existing,
      };
      currentFormState.modified = true;
      notifyFormChange();
    },
  );

  currentFormState = {
    values,
    initialValues: structuredClone(values),
    modified: false,
    disabled: false,
    getValues: () => currentFormState.values,
    onChange: onChangeSpy,
    addFieldRow: addFieldRowSpy,
  };

  currentCMContext = {
    model,
    slug: model,
    collectionType: 'collection-types',
    id: overrides.documentId ?? 'page-target-1',
    isCreatingEntry: false,
    isSingleType: false,
    hasDraftAndPublish: overrides.hasDraftAndPublish ?? true,
    isLoading: false,
    contentType: V5_CONTENT_TYPES[model] as unknown as Record<string, unknown>,
    components: V5_COMPONENTS as unknown as Record<string, unknown>,
  };

  return { onChangeSpy, addFieldRowSpy };
}

function PanelHost(props: {
  activeTab?: 'draft' | 'published' | null;
  documentId?: string;
  model?: string;
  document?: Record<string, unknown>;
}) {
  const panel = ComponentCopierPanel({
    activeTab: props.activeTab ?? 'draft',
    collectionType: 'collection-types',
    documentId: props.documentId ?? 'page-target-1',
    model: props.model ?? 'api::page.page',
    document: props.document,
  });

  return (
    <section aria-label={panel.title}>
      <h2>{panel.title}</h2>
      {panel.content}
    </section>
  );
}

function renderPanel(
  options: {
    locale?: 'en' | 'tr';
    activeTab?: 'draft' | 'published' | null;
    documentId?: string;
    document?: Record<string, unknown>;
  } = {},
) {
  const uiLocale = options.locale ?? 'en';
  const messages = prefixTranslations(uiLocale === 'tr' ? trTranslations : enTranslations);

  return render(
    <IntlProvider locale={uiLocale} messages={messages}>
      <DesignSystemProvider>
        <PanelHost
          activeTab={options.activeTab}
          documentId={options.documentId}
          document={options.document}
        />
      </DesignSystemProvider>
    </IntlProvider>,
  );
}

function makeShowcaseClip(overrides: Partial<ClipboardItemV1> = {}): ClipboardItemV1 {
  const defaultExternalRefs: ExternalRef[] = [
    {
      kind: 'media',
      path: 'cover',
      multiple: false,
      ids: [101],
      metadata: [
        {
          id: 101,
          name: 'cover.webp',
          url: '/uploads/cover.webp',
          mime: 'image/webp',
          width: 1200,
          height: 630,
        },
      ],
    },
    {
      kind: 'media',
      path: 'gallery',
      multiple: true,
      ids: [102, 103],
      metadata: [
        { id: 102, name: 'g1.png', url: '/uploads/g1.png', mime: 'image/png' },
        { id: 103, name: 'g2.png', url: '/uploads/g2.png', mime: 'image/png' },
      ],
    },
    {
      kind: 'relation',
      path: 'leadArticle',
      targetUid: 'api::article.article',
      relationType: 'oneToOne',
      isLocalizedTarget: true,
      mainFieldName: 'title',
      items: [
        {
          id: 11,
          documentId: 'art-lead',
          mainField: 'Lead Article',
          publishedAt: '2026-11-01T10:00:00.000Z',
          locale: 'en',
        },
      ],
    },
    {
      kind: 'relation',
      path: 'featuredArticles',
      targetUid: 'api::article.article',
      relationType: 'oneToMany',
      isLocalizedTarget: true,
      mainFieldName: 'title',
      items: [
        {
          id: 12,
          documentId: 'art-1',
          mainField: 'Article One',
          publishedAt: null,
          locale: 'en',
        },
        {
          id: 13,
          documentId: 'art-2',
          mainField: 'Article Two',
          publishedAt: '2026-11-02T10:00:00.000Z',
          locale: 'en',
        },
      ],
    },
    {
      kind: 'relation',
      path: 'primaryCategory',
      targetUid: 'api::category.category',
      relationType: 'manyToOne',
      isLocalizedTarget: false,
      mainFieldName: 'name',
      items: [{ id: 21, documentId: 'cat-tech', mainField: 'Technology' }],
    },
    {
      kind: 'relation',
      path: 'categories',
      targetUid: 'api::category.category',
      relationType: 'manyToMany',
      isLocalizedTarget: false,
      mainFieldName: 'name',
      items: [
        { id: 21, documentId: 'cat-tech', mainField: 'Technology' },
        { id: 22, documentId: 'cat-cloud', mainField: 'Cloud' },
      ],
    },
    {
      kind: 'relation',
      path: 'items[0].primaryCategory',
      targetUid: 'api::category.category',
      relationType: 'manyToOne',
      isLocalizedTarget: false,
      mainFieldName: 'name',
      items: [{ id: 22, documentId: 'cat-cloud', mainField: 'Cloud' }],
    },
    {
      kind: 'media',
      path: 'items[0].nestedCard.icon',
      multiple: false,
      ids: [201],
      metadata: [{ id: 201, name: 'icon.svg', url: '/uploads/icon.svg', mime: 'image/svg+xml' }],
    },
    {
      kind: 'media',
      path: 'items[0].nestedCard.attachments',
      multiple: true,
      ids: [202, 203],
      metadata: [
        { id: 202, name: 'spec.pdf', url: '/uploads/spec.pdf', mime: 'application/pdf' },
        { id: 203, name: 'deck.pdf', url: '/uploads/deck.pdf', mime: 'application/pdf' },
      ],
    },
    {
      kind: 'relation',
      path: 'items[0].nestedCard.linkedArticle',
      targetUid: 'api::article.article',
      relationType: 'oneToOne',
      isLocalizedTarget: true,
      mainFieldName: 'title',
      items: [
        {
          id: 11,
          documentId: 'art-lead',
          mainField: 'Lead Article',
          publishedAt: '2026-11-01T10:00:00.000Z',
          locale: 'en',
        },
      ],
    },
    {
      kind: 'relation',
      path: 'items[0].nestedCard.relatedAuthors',
      targetUid: 'api::author.author',
      relationType: 'manyToMany',
      isLocalizedTarget: true,
      mainFieldName: 'fullName',
      items: [
        {
          id: 31,
          documentId: 'auth-ada',
          mainField: 'Ada Lovelace',
          publishedAt: '2026-10-01T00:00:00.000Z',
          locale: 'en',
        },
      ],
    },
  ];

  return {
    schemaVersion: 1,
    clipId: overrides.clipId ?? 'clip-showcase-1',
    copiedAt: overrides.copiedAt ?? '2026-12-03T10:00:00.000Z',
    strapiMajor: 5,
    sourceOrigin: overrides.sourceOrigin ?? window.location.origin,
    sourceModelUid: overrides.sourceModelUid ?? 'api::page.page',
    sourceSlot: overrides.sourceSlot ?? 'sections',
    sourceSlotKind: overrides.sourceSlotKind ?? 'dynamiczone',
    sourceLocale: overrides.sourceLocale !== undefined ? overrides.sourceLocale : 'en',
    sourceStatus: overrides.sourceStatus ?? 'draft',
    componentUid: 'sections.showcase',
    previewLabel: overrides.previewLabel ?? 'Product Showcase',
    counts: overrides.counts ?? { nested: 2, media: 6, relations: 9 },
    data: overrides.data ?? {
      title: 'Product Showcase',
      bodyBlocks: SAMPLE_BLOCKS,
      cover: null,
      gallery: [],
      leadArticle: null,
      featuredArticles: [],
      primaryCategory: null,
      categories: [],
      items: [
        {
          title: 'Nested Card Wrapper',
          primaryCategory: null,
          nestedCard: {
            caption: 'Deep Media Card',
            icon: null,
            attachments: [],
            linkedArticle: null,
            relatedAuthors: [],
          },
        },
      ],
    },
    externalRefs: overrides.externalRefs ?? defaultExternalRefs,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  mockPost.mockReset();
  mockToggleNotification.mockReset();
  formListeners = new Set();
});

afterEach(() => {
  cleanup();
});

describe('Strapi v5 admin Edit View — External References, Locale Resolution & Origin Guard (Seam 3)', () => {
  it('calls POST /component-copier/resolve on same-origin paste and maps Media Assets (numeric ids) and Relation Targets (all 4 cardinalities + deeply nested) into exact Strapi v5 form state', async () => {
    const user = userEvent.setup();
    const { addFieldRowSpy } = setupEditViewState({ locale: 'en' });
    const clip = makeShowcaseClip();
    seedHistory([clip]);

    mockPost.mockResolvedValueOnce({
      data: {
        resolvedRefs: clip.externalRefs,
        warnings: [],
      },
    });

    renderPanel({ activeTab: 'draft', documentId: 'page-target-1' });

    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    await user.click(screen.getByRole('button', { name: /Paste into Form/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(1);
    });

    // Exactly 1 batched POST /component-copier/resolve call with targetModelUid, locales, status, externalRefs
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith('/component-copier/resolve', {
      targetModelUid: 'api::page.page',
      componentUid: 'sections.showcase',
      sourceLocale: 'en',
      targetLocale: 'en',
      targetStatus: 'draft',
      externalRefs: clip.externalRefs,
    });

    const injected = addFieldRowSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(injected['__component']).toBe('sections.showcase');
    expect(injected['id']).toBeUndefined();
    expect(injected['documentId']).toBeUndefined();

    // 1. Single & multiple Media Assets use numeric upload file ids (never documentId)
    expect(injected['cover']).toMatchObject({
      id: 101,
      name: 'cover.webp',
      url: '/uploads/cover.webp',
    });
    expect((injected['cover'] as Record<string, unknown>)['documentId']).toBeUndefined();
    expect((injected['gallery'] as Array<Record<string, unknown>>).map((m) => m['id'])).toEqual([
      102, 103,
    ]);

    // 2. oneToOne localized relation -> { connect: [{ id, documentId, locale, status, [mainFieldName], label, href, apiData, __temp_key__ }], disconnect: [] }
    const leadArticle = injected['leadArticle'] as {
      connect: Array<Record<string, unknown>>;
      disconnect: unknown[];
    };
    expect(leadArticle.disconnect).toEqual([]);
    expect(leadArticle.connect).toHaveLength(1);
    expect(leadArticle.connect[0]).toEqual({
      id: 11,
      documentId: 'art-lead',
      locale: 'en',
      status: 'published',
      title: 'Lead Article',
      label: 'Lead Article',
      href: '../collection-types/api::article.article/art-lead?plugins[i18n][locale]=en',
      apiData: { id: 11, documentId: 'art-lead', locale: 'en' },
      __temp_key__: expect.any(String),
    });

    // 3. oneToMany localized relation -> 2 items with distinct ordered fractional keys
    const featuredArticles = injected['featuredArticles'] as {
      connect: Array<Record<string, unknown>>;
      disconnect: unknown[];
    };
    expect(featuredArticles.disconnect).toEqual([]);
    expect(featuredArticles.connect).toHaveLength(2);
    expect(featuredArticles.connect[0]).toMatchObject({
      id: 12,
      documentId: 'art-1',
      locale: 'en',
      status: 'draft',
      title: 'Article One',
      label: 'Article One',
      apiData: { id: 12, documentId: 'art-1', locale: 'en' },
    });
    expect(featuredArticles.connect[1]).toMatchObject({
      id: 13,
      documentId: 'art-2',
      locale: 'en',
      status: 'published',
      title: 'Article Two',
      label: 'Article Two',
      apiData: { id: 13, documentId: 'art-2', locale: 'en' },
    });
    expect(featuredArticles.connect[0]?.['__temp_key__']).not.toBe(
      featuredArticles.connect[1]?.['__temp_key__'],
    );

    // 4. manyToOne non-localized relation (Draft & Publish disabled) -> no locale query param in href, no status badge, name mainField
    const primaryCategory = injected['primaryCategory'] as {
      connect: Array<Record<string, unknown>>;
      disconnect: unknown[];
    };
    expect(primaryCategory.disconnect).toEqual([]);
    expect(primaryCategory.connect[0]).toEqual({
      id: 21,
      documentId: 'cat-tech',
      locale: null,
      name: 'Technology',
      label: 'Technology',
      href: '../collection-types/api::category.category/cat-tech',
      apiData: { id: 21, documentId: 'cat-tech', locale: null },
      __temp_key__: expect.any(String),
    });

    // 5. manyToMany non-localized relation
    const categories = injected['categories'] as {
      connect: Array<Record<string, unknown>>;
      disconnect: unknown[];
    };
    expect(categories.disconnect).toEqual([]);
    expect(categories.connect.map((c) => c['documentId'])).toEqual(['cat-tech', 'cat-cloud']);

    // 6. Deeply nested components (level 2 + level 3) carry both media numeric ids & { connect, disconnect } relations!
    const nestedItems = injected['items'] as Array<Record<string, unknown>>;
    expect(nestedItems).toHaveLength(1);
    expect(nestedItems[0]?.['primaryCategory']).toMatchObject({
      connect: [expect.objectContaining({ documentId: 'cat-cloud', name: 'Cloud' })],
      disconnect: [],
    });

    const nestedCard = nestedItems[0]?.['nestedCard'] as Record<string, unknown>;
    expect(nestedCard['icon']).toMatchObject({ id: 201, name: 'icon.svg' });
    expect((nestedCard['attachments'] as Array<Record<string, unknown>>).map((a) => a['id'])).toEqual([
      202, 203,
    ]);
    expect(nestedCard['linkedArticle']).toMatchObject({
      connect: [
        expect.objectContaining({
          id: 11,
          documentId: 'art-lead',
          title: 'Lead Article',
          apiData: { id: 11, documentId: 'art-lead', locale: 'en' },
        }),
      ],
      disconnect: [],
    });
    expect(nestedCard['relatedAuthors']).toMatchObject({
      connect: [
        expect.objectContaining({
          id: 31,
          documentId: 'auth-ada',
          fullName: 'Ada Lovelace',
          label: 'Ada Lovelace',
          apiData: { id: 31, documentId: 'auth-ada', locale: 'en' },
        }),
      ],
      disconnect: [],
    });
  });

  it('handles same-origin cross-locale (i18n) Locale Resolution, deleted Media Assets & Relation Targets, and surfaces non-blocking warnings without blocking Save', async () => {
    const user = userEvent.setup();
    const { addFieldRowSpy } = setupEditViewState({ locale: 'tr' });
    const clip = makeShowcaseClip({
      clipId: 'clip-en-to-tr',
      sourceLocale: 'en',
      sourceStatus: 'published',
    });
    seedHistory([clip]);

    mockPost.mockResolvedValueOnce({
      data: {
        resolvedRefs: [
          {
            kind: 'media',
            path: 'gallery',
            multiple: true,
            ids: [102],
            metadata: [{ id: 102, name: 'g1.png', url: '/uploads/g1.png', mime: 'image/png' }],
          },
          {
            kind: 'relation',
            path: 'featuredArticles',
            targetUid: 'api::article.article',
            relationType: 'oneToMany',
            isLocalizedTarget: true,
            mainFieldName: 'title',
            items: [
              {
                id: 512,
                documentId: 'art-1',
                mainField: 'Makale Bir',
                publishedAt: '2026-11-10T10:00:00.000Z',
                locale: 'tr',
              },
            ],
          },
          {
            kind: 'relation',
            path: 'primaryCategory',
            targetUid: 'api::category.category',
            relationType: 'manyToOne',
            isLocalizedTarget: false,
            mainFieldName: 'name',
            items: [{ id: 21, documentId: 'cat-tech', mainField: 'Technology' }],
          },
        ],
        warnings: [
          {
            code: 'MISSING_MEDIA_ASSET',
            message: 'Skipped 1 missing or deleted Media Asset reference(s) at "cover".',
            path: 'cover',
            count: 1,
          },
          {
            code: 'MISSING_LOCALE_TARGET',
            message:
              'Skipped 1 localized Relation Target(s) at "featuredArticles" (api::article.article) with no "tr" localization.',
            path: 'featuredArticles',
            count: 1,
          },
          {
            code: 'MISSING_RELATION_TARGET',
            message:
              'Skipped 1 deleted or unavailable Relation Target(s) at "leadArticle" (api::article.article).',
            path: 'leadArticle',
            count: 1,
          },
        ],
      },
    });

    renderPanel({ activeTab: 'draft', documentId: 'page-tr-1', document: { locale: 'tr' } });

    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));

    // Informative cross-locale notice visible in Paste modal before pasting
    expect(screen.getByText(/Cross-locale paste/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Paste into Form/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(1);
    });

    expect(mockPost).toHaveBeenCalledWith('/component-copier/resolve', {
      targetModelUid: 'api::page.page',
      componentUid: 'sections.showcase',
      sourceLocale: 'en',
      targetLocale: 'tr',
      targetStatus: 'draft',
      externalRefs: clip.externalRefs,
    });

    const injected = addFieldRowSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    // Deleted cover stripped cleanly to null; surviving gallery item preserved by numeric id
    expect(injected['cover']).toBeNull();
    expect((injected['gallery'] as Array<Record<string, unknown>>).map((m) => m['id'])).toEqual([
      102,
    ]);
    // Deleted leadArticle stripped cleanly to empty connect/disconnect
    expect(injected['leadArticle']).toEqual({ connect: [], disconnect: [] });
    // Localized featuredArticles resolved to targetLocale='tr'
    expect(injected['featuredArticles']).toEqual({
      connect: [
        {
          id: 512,
          documentId: 'art-1',
          locale: 'tr',
          status: 'published',
          title: 'Makale Bir',
          label: 'Makale Bir',
          href: '../collection-types/api::article.article/art-1?plugins[i18n][locale]=tr',
          apiData: { id: 512, documentId: 'art-1', locale: 'tr' },
          __temp_key__: expect.any(String),
        },
      ],
      disconnect: [],
    });
    // Non-localized primaryCategory preserved as-is
    expect(injected['primaryCategory']).toMatchObject({
      connect: [
        expect.objectContaining({
          id: 21,
          documentId: 'cat-tech',
          locale: null,
          name: 'Technology',
        }),
      ],
      disconnect: [],
    });

    // Non-blocking warnings reported in toast and sidebar panel
    expect(mockToggleNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'warning' }),
    );
    expect(screen.getByText(/Completed with warnings/i)).toBeInTheDocument();
    expect(screen.getByText(/no "tr" localization/i)).toBeInTheDocument();
    expect(screen.getByText(/missing or deleted Media Asset/i)).toBeInTheDocument();
    expect(screen.getByText(/deleted or unavailable Relation Target/i)).toBeInTheDocument();
  });

  it('strips all External References locally on cross-origin paste (different host or subdomain) with zero /resolve requests while preserving all nested non-reference data', async () => {
    const user = userEvent.setup();
    const { addFieldRowSpy } = setupEditViewState({ locale: 'en' });

    // Subdomain difference: staging.localhost vs localhost (window.location.origin is http://localhost:3000)
    const subdomainClip = makeShowcaseClip({
      clipId: 'clip-subdomain-diff',
      sourceOrigin: 'https://staging.cms.example.com',
      previewLabel: 'Staging Showcase',
    });
    seedHistory([subdomainClip]);

    renderPanel({ activeTab: 'draft', documentId: 'page-prod-1' });

    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    expect(screen.getByText(/Cross-origin Clipboard Item/i)).toBeInTheDocument();
    expect(screen.getByText(/https:\/\/staging\.cms\.example\.com/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Paste into Form/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(1);
    });

    // Origin Guard MUST NOT call server /resolve for cross-origin items!
    expect(mockPost).not.toHaveBeenCalled();

    const injected = addFieldRowSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    // All non-reference scalar, blocks, and nested component data preserved intact
    expect(injected['title']).toBe('Product Showcase');
    expect(injected['bodyBlocks']).toEqual(SAMPLE_BLOCKS);

    // All top-level External References stripped cleanly
    expect(injected['cover']).toBeNull();
    expect(injected['gallery']).toEqual([]);
    expect(injected['leadArticle']).toEqual({ connect: [], disconnect: [] });
    expect(injected['featuredArticles']).toEqual({ connect: [], disconnect: [] });
    expect(injected['primaryCategory']).toEqual({ connect: [], disconnect: [] });
    expect(injected['categories']).toEqual({ connect: [], disconnect: [] });

    // All deeply nested External References stripped cleanly while nested text stays intact
    const nestedItems = injected['items'] as Array<Record<string, unknown>>;
    expect(nestedItems[0]?.['title']).toBe('Nested Card Wrapper');
    expect(nestedItems[0]?.['primaryCategory']).toEqual({ connect: [], disconnect: [] });
    const nestedCard = nestedItems[0]?.['nestedCard'] as Record<string, unknown>;
    expect(nestedCard['caption']).toBe('Deep Media Card');
    expect(nestedCard['icon']).toBeNull();
    expect(nestedCard['attachments']).toEqual([]);
    expect(nestedCard['linkedArticle']).toEqual({ connect: [], disconnect: [] });
    expect(nestedCard['relatedAuthors']).toEqual({ connect: [], disconnect: [] });

    // Clear cross-origin warning shown in notification and sidebar
    expect(mockToggleNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'warning' }),
    );
    expect(screen.getByText(/Cross-origin paste detected/i)).toBeInTheDocument();

    // Explicitly verify subdomain difference on the same apex domain (staging.cms.example.com -> cms.example.com)
    cleanup();
    const { addFieldRowSpy: subdomainSpy } = setupEditViewState({ locale: 'en' });
    seedHistory([
      makeShowcaseClip({
        clipId: 'clip-apex-subdomain',
        sourceOrigin: 'https://staging.cms.example.com',
      }),
    ]);

    let hookRef!: ReturnType<typeof useComponentCopier>;
    function SubdomainHarness() {
      hookRef = useComponentCopier({
        panelProps: {
          activeTab: 'draft',
          collectionType: 'collection-types',
          documentId: 'page-prod-2',
          model: 'api::page.page',
        },
        currentOrigin: 'https://cms.example.com',
      });
      return null;
    }

    render(
      <IntlProvider locale="en" messages={prefixTranslations(enTranslations)}>
        <SubdomainHarness />
      </IntlProvider>,
    );

    expect(hookRef.isSelectedClipCrossOrigin).toBe(true);
    const outcome = await hookRef.paste({ clipId: 'clip-apex-subdomain' });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.payload.isCrossOrigin).toBe(true);
      expect(outcome.payload.resolvedRefs).toEqual([]);
      expect(outcome.payload.warnings.some((w) => w.code === 'CROSS_ORIGIN_REFS_STRIPPED')).toBe(
        true,
      );
    }
    expect(subdomainSpy).toHaveBeenCalledTimes(1);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('keeps en and tr translation dictionaries in full parity and renders Turkish cross-locale & cross-origin notices', async () => {
    expect(Object.keys(enTranslations).sort()).toEqual(Object.keys(trTranslations).sort());

    const user = userEvent.setup();
    setupEditViewState({ locale: 'tr' });
    seedHistory([
      makeShowcaseClip({
        clipId: 'clip-tr-cross-locale',
        sourceLocale: 'en',
        sourceOrigin: window.location.origin,
      }),
    ]);

    renderPanel({ locale: 'tr', documentId: 'page-tr-2', document: { locale: 'tr' } });
    await user.click(screen.getByRole('button', { name: /Yapıştır \/ Pano/i }));
    expect(screen.getByText(/Farklı dilde yapıştırma/i)).toBeInTheDocument();
  });

  it('forwards targetStatus: published to POST /component-copier/resolve when pasting on a content type without Draft & Publish', async () => {
    const user = userEvent.setup();
    const { addFieldRowSpy } = setupEditViewState({
      locale: 'en',
      hasDraftAndPublish: false,
    });
    const clip = makeShowcaseClip({
      clipId: 'clip-non-dp-published',
      sourceLocale: 'en',
      sourceStatus: 'published',
    });
    seedHistory([clip]);

    mockPost.mockResolvedValueOnce({
      data: {
        resolvedRefs: [],
        warnings: [],
      },
    });

    renderPanel({ activeTab: 'published', documentId: 'page-non-dp-1', document: { locale: 'en' } });

    await user.click(screen.getByRole('button', { name: /Paste Latest/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(1);
    });

    expect(mockPost).toHaveBeenCalledWith('/component-copier/resolve', {
      targetModelUid: 'api::page.page',
      componentUid: 'sections.showcase',
      sourceLocale: 'en',
      targetLocale: 'en',
      targetStatus: 'published',
      externalRefs: clip.externalRefs,
    });
  });
});
