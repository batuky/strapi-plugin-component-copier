// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntlProvider } from 'react-intl';
import { ThemeProvider, lightTheme } from '@strapi/design-system';
import type { ClipboardItemV1, ExternalRef } from '@strapi-plugin-component-copier/core';
import { createV4SchemaFixtures } from '../fixtures/v4-runtime';

const mockEditViewState = {
  modifiedData: {} as Record<string, unknown>,
  initialData: {} as Record<string, unknown>,
  layout: {} as Record<string, unknown>,
  allLayoutData: { contentType: {}, components: {} } as {
    contentType: Record<string, unknown>;
    components: Record<string, Record<string, unknown>>;
  },
  slug: 'api::page.page',
  isCreatingEntry: false,
  isSingleType: false,
  onChange: vi.fn(),
};

const mockFetchClient = {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
};

const mockToggleNotification = vi.fn();

vi.mock('@strapi/helper-plugin', () => ({
  useCMEditViewDataManager: () => mockEditViewState,
  useFetchClient: () => mockFetchClient,
  useNotification: () => mockToggleNotification,
  useRBAC: () => ({
    allowedActions: { canCreate: true, canUpdate: true },
    isLoading: false,
  }),
}));

import adminPlugin from '../../admin/src/index';
import enMessages from '../../admin/src/translations/en.json';
import trMessages from '../../admin/src/translations/tr.json';

function prefixMessages(raw: Record<string, string>, pluginId = 'component-copier') {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    out[`${pluginId}.${key}`] = value;
  }
  return out;
}

function buildRichV4EditViewContext(options: {
  locale?: string | null;
  modifiedData?: Record<string, unknown>;
  initialData?: Record<string, unknown>;
} = {}) {
  const fixtures = createV4SchemaFixtures();
  const pageSchema = fixtures.contentTypes['api::page.page']!;

  // Enrich hero & feature-card fixtures with single/multiple media + all 4 relation cardinalities
  const richComponents: Record<string, Record<string, unknown>> = {
    ...(fixtures.components as unknown as Record<string, Record<string, unknown>>),
    'elements.feature-card': {
      uid: 'elements.feature-card',
      info: { displayName: 'Feature Card' },
      attributes: {
        title: { type: 'string' },
        bodyHtml: { type: 'richtext' },
        icon: { type: 'media', multiple: false },
        gallery: { type: 'media', multiple: true },
        privilege: {
          type: 'relation',
          relation: 'manyToOne',
          target: 'api::privilege.privilege',
        },
        tags: {
          type: 'relation',
          relation: 'manyToMany',
          target: 'api::tag.tag',
        },
      },
      metadatas: {
        privilege: { edit: { mainField: { name: 'label', schema: { type: 'string' } } } },
        tags: { edit: { mainField: { name: 'name', schema: { type: 'string' } } } },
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
        backgroundImage: { type: 'media', multiple: false },
        primaryPrivilege: {
          type: 'relation',
          relation: 'oneToOne',
          target: 'api::privilege.privilege',
        },
        featuredBlogs: {
          type: 'relation',
          relation: 'oneToMany',
          target: 'api::blog.blog',
        },
        cards: {
          type: 'component',
          component: 'elements.feature-card',
          repeatable: true,
        },
      },
      metadatas: {
        primaryPrivilege: { edit: { mainField: { name: 'label', schema: { type: 'string' } } } },
        featuredBlogs: { edit: { mainField: { name: 'title', schema: { type: 'string' } } } },
      },
    },
  };

  const layout = {
    uid: pageSchema.uid,
    attributes: pageSchema.attributes,
    options: pageSchema.options,
    pluginOptions: pageSchema.pluginOptions,
  };

  const defaultModified: Record<string, unknown> = {
    id: 50,
    ...(options.locale !== undefined ? { locale: options.locale } : { locale: 'en' }),
    shortName: 'Target Page',
    contentSections: [],
  };

  mockEditViewState.slug = 'api::page.page';
  mockEditViewState.layout = layout;
  mockEditViewState.allLayoutData = {
    contentType: layout,
    components: richComponents,
  };
  mockEditViewState.isCreatingEntry = false;
  mockEditViewState.isSingleType = false;
  mockEditViewState.modifiedData = options.modifiedData ?? defaultModified;
  mockEditViewState.initialData =
    options.initialData ?? structuredClone(mockEditViewState.modifiedData);
  mockEditViewState.onChange = vi.fn((event: { target: { name: string; value: unknown } }) => {
    mockEditViewState.modifiedData = {
      ...mockEditViewState.modifiedData,
      [event.target.name]: event.target.value,
    };
  });
}

function renderPanel(locale: 'en' | 'tr' = 'en') {
  const injections: Array<{
    view: string;
    block: string;
    config: { name: string; Component: React.ComponentType };
  }> = [];

  const fakeApp = {
    registerPlugin: vi.fn(),
    injectContentManagerComponent: vi.fn(
      (view: string, block: string, config: { name: string; Component: React.ComponentType }) => {
        injections.push({ view, block, config });
      },
    ),
  };

  adminPlugin.register(fakeApp as never);
  adminPlugin.bootstrap(fakeApp as never);

  const rightLinks = injections.find(
    (item) => item.view === 'editView' && item.block === 'right-links',
  );
  if (!rightLinks) {
    throw new Error('Expected component-copier right-links panel');
  }

  const Panel = rightLinks.config.Component;
  const messages = locale === 'tr' ? prefixMessages(trMessages) : prefixMessages(enMessages);

  return render(
    <ThemeProvider theme={lightTheme}>
      <IntlProvider locale={locale} messages={messages}>
        <Panel />
      </IntlProvider>
    </ThemeProvider>,
  );
}

describe('Strapi v4 Admin Seam 3 — External References, Locale Resolution & Origin Guard', () => {
  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it('calls POST /component-copier/resolve on same-origin paste and hydrates single/multiple Media Assets and all 4 Relation Target cardinalities into Strapi v4 modifiedData shapes', async () => {
    const user = userEvent.setup();
    buildRichV4EditViewContext({ locale: 'en' });

    const externalRefs: ExternalRef[] = [
      {
        kind: 'media',
        path: 'backgroundImage',
        multiple: false,
        ids: [10],
        metadata: [{ id: 10, name: 'hero.webp', url: '/uploads/hero.webp', mime: 'image/webp' }],
      },
      {
        kind: 'media',
        path: 'cards[0].icon',
        multiple: false,
        ids: [11],
        metadata: [{ id: 11, name: 'icon.svg', url: '/uploads/icon.svg', mime: 'image/svg+xml' }],
      },
      {
        kind: 'media',
        path: 'cards[0].gallery',
        multiple: true,
        ids: [12, 13],
        metadata: [
          { id: 12, name: 'gal-1.jpg', url: '/uploads/gal-1.jpg', mime: 'image/jpeg' },
          { id: 13, name: 'gal-2.jpg', url: '/uploads/gal-2.jpg', mime: 'image/jpeg' },
        ],
      },
      {
        kind: 'relation',
        path: 'primaryPrivilege',
        targetUid: 'api::privilege.privilege',
        relationType: 'oneToOne',
        isLocalizedTarget: false,
        mainFieldName: 'label',
        items: [{ id: 50, mainField: 'VIP', publishedAt: '2026-01-01T00:00:00.000Z' }],
      },
      {
        kind: 'relation',
        path: 'featuredBlogs',
        targetUid: 'api::blog.blog',
        relationType: 'oneToMany',
        isLocalizedTarget: true,
        mainFieldName: 'title',
        items: [
          { id: 101, mainField: 'Blog One', publishedAt: '2026-01-01T00:00:00.000Z', locale: 'en' },
          { id: 102, mainField: 'Blog Draft', publishedAt: null, locale: 'en' },
        ],
      },
      {
        kind: 'relation',
        path: 'cards[0].privilege',
        targetUid: 'api::privilege.privilege',
        relationType: 'manyToOne',
        isLocalizedTarget: false,
        mainFieldName: 'label',
        items: [{ id: 51, mainField: 'Draft Privilege', publishedAt: null }],
      },
      {
        kind: 'relation',
        path: 'cards[0].tags',
        targetUid: 'api::tag.tag',
        relationType: 'manyToMany',
        isLocalizedTarget: false,
        mainFieldName: 'name',
        items: [
          { id: 1, mainField: 'Fintech' },
          { id: 2, mainField: 'SaaS' },
        ],
      },
    ];

    const clip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-rich-refs',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Rich Hero Block',
      counts: { nested: 1, media: 4, relations: 6 },
      data: {
        heading: 'Rich Hero Block',
        richContent: '<p>Preserved HTML</p>',
        configJson: { v: 1 },
        publishTime: '10:30',
        backgroundImage: null,
        primaryPrivilege: null,
        featuredBlogs: [],
        cards: [
          {
            title: 'Card 1',
            bodyHtml: '<p>Nested body</p>',
            icon: null,
            gallery: [],
            privilege: null,
            tags: [],
          },
        ],
      },
      externalRefs,
    };

    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([clip]),
    );

    mockFetchClient.post.mockResolvedValueOnce({
      data: {
        resolvedRefs: externalRefs,
        warnings: [],
      },
    });

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Paste Component$/i }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });

    // Called POST /component-copier/resolve once (zero upload/save calls)
    expect(mockFetchClient.post).toHaveBeenCalledTimes(1);
    expect(mockFetchClient.post).toHaveBeenCalledWith('/component-copier/resolve', {
      targetModelUid: 'api::page.page',
      componentUid: 'sections.hero',
      sourceLocale: 'en',
      targetLocale: 'en',
      externalRefs,
    });
    expect(mockFetchClient.put).not.toHaveBeenCalled();

    const changeEvent = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    const pasted = changeEvent.target.value[0]!;

    // Single media = full media object
    expect(pasted['backgroundImage']).toEqual(
      expect.objectContaining({ id: 10, name: 'hero.webp', url: '/uploads/hero.webp' }),
    );

    // toOne (oneToOne) MUST be an Array of normalized v4 relation object (NEVER { connect, disconnect })
    const primaryPriv = pasted['primaryPrivilege'] as Array<Record<string, unknown>>;
    expect(Array.isArray(primaryPriv)).toBe(true);
    expect(primaryPriv).toHaveLength(1);
    expect(primaryPriv[0]).toEqual({
      id: 50,
      label: 'VIP',
      mainField: 'VIP',
      href: '/content-manager/collection-types/api::privilege.privilege/50',
      publicationState: 'published',
      publishedAt: '2026-01-01T00:00:00.000Z',
      __temp_key__: expect.any(String),
    });

    // toMany (oneToMany) MUST be an Array with strictly increasing fractional-index __temp_key__
    const featuredBlogs = pasted['featuredBlogs'] as Array<Record<string, unknown>>;
    expect(Array.isArray(featuredBlogs)).toBe(true);
    expect(featuredBlogs).toHaveLength(2);
    expect(featuredBlogs[0]).toEqual({
      id: 101,
      title: 'Blog One',
      mainField: 'Blog One',
      href: '/content-manager/collection-types/api::blog.blog/101',
      publicationState: 'published',
      publishedAt: '2026-01-01T00:00:00.000Z',
      locale: 'en',
      __temp_key__: expect.any(String),
    });
    expect(featuredBlogs[1]).toEqual({
      id: 102,
      title: 'Blog Draft',
      mainField: 'Blog Draft',
      href: '/content-manager/collection-types/api::blog.blog/102',
      publicationState: 'draft',
      publishedAt: null,
      locale: 'en',
      __temp_key__: expect.any(String),
    });
    expect((featuredBlogs[0]!['__temp_key__'] as string) < (featuredBlogs[1]!['__temp_key__'] as string)).toBe(true);

    // Deeply nested repeatable component's single media, multiple media, manyToOne, and manyToMany
    const cards = pasted['cards'] as Array<Record<string, unknown>>;
    expect(cards).toHaveLength(1);
    expect(cards[0]!['__temp_key__']).toBe(0);
    expect(cards[0]!['icon']).toEqual(
      expect.objectContaining({ id: 11, name: 'icon.svg', url: '/uploads/icon.svg' }),
    );
    expect(cards[0]!['gallery']).toEqual([
      expect.objectContaining({ id: 12, name: 'gal-1.jpg' }),
      expect.objectContaining({ id: 13, name: 'gal-2.jpg' }),
    ]);

    const cardPriv = cards[0]!['privilege'] as Array<Record<string, unknown>>;
    expect(Array.isArray(cardPriv)).toBe(true);
    expect(cardPriv[0]).toEqual({
      id: 51,
      label: 'Draft Privilege',
      mainField: 'Draft Privilege',
      href: '/content-manager/collection-types/api::privilege.privilege/51',
      publicationState: 'draft',
      publishedAt: null,
      __temp_key__: expect.any(String),
    });

    // draftAndPublish: false -> publicationState: false, no publishedAt
    const cardTags = cards[0]!['tags'] as Array<Record<string, unknown>>;
    expect(Array.isArray(cardTags)).toBe(true);
    expect(cardTags).toHaveLength(2);
    expect(cardTags[0]).toEqual({
      id: 1,
      name: 'Fintech',
      mainField: 'Fintech',
      href: '/content-manager/collection-types/api::tag.tag/1',
      publicationState: false,
      __temp_key__: expect.any(String),
    });
    expect(cardTags[1]).toEqual({
      id: 2,
      name: 'SaaS',
      mainField: 'SaaS',
      href: '/content-manager/collection-types/api::tag.tag/2',
      publicationState: false,
      __temp_key__: expect.any(String),
    });
    expect((cardTags[0]!['__temp_key__'] as string) < (cardTags[1]!['__temp_key__'] as string)).toBe(true);
  });

  it('handles same-origin cross-locale Locale Resolution and deleted references by stripping missing refs cleanly and reporting non-blocking warnings', async () => {
    const user = userEvent.setup();
    buildRichV4EditViewContext({ locale: 'en' });

    const externalRefs: ExternalRef[] = [
      {
        kind: 'media',
        path: 'backgroundImage',
        multiple: false,
        ids: [999],
        metadata: [{ id: 999, name: 'deleted.png', url: '/uploads/deleted.png' }],
      },
      {
        kind: 'relation',
        path: 'featuredBlogs',
        targetUid: 'api::blog.blog',
        relationType: 'oneToMany',
        isLocalizedTarget: true,
        items: [
          { id: 101, mainField: 'TR Blog 1', locale: 'tr' },
          { id: 102, mainField: 'TR Only Blog', locale: 'tr' },
        ],
      },
    ];

    const clip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-tr-to-en',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'tr',
      componentUid: 'sections.hero',
      previewLabel: 'Cross-Locale Hero',
      counts: { nested: 0, media: 1, relations: 2 },
      data: {
        heading: 'Cross-Locale Hero',
        backgroundImage: null,
        featuredBlogs: [],
      },
      externalRefs,
    };

    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([clip]),
    );

    mockFetchClient.post.mockResolvedValueOnce({
      data: {
        resolvedRefs: [
          {
            kind: 'relation',
            path: 'featuredBlogs',
            targetUid: 'api::blog.blog',
            relationType: 'oneToMany',
            isLocalizedTarget: true,
            mainFieldName: 'title',
            items: [
              {
                id: 201,
                mainField: 'EN Blog 1',
                publishedAt: '2026-02-01T00:00:00.000Z',
                locale: 'en',
              },
            ],
          },
        ],
        warnings: [
          {
            code: 'MISSING_MEDIA_ASSET',
            path: 'backgroundImage',
            count: 1,
            message: 'Skipped 1 missing or deleted Media Asset reference(s) at "backgroundImage".',
          },
          {
            code: 'MISSING_LOCALE_TARGET',
            path: 'featuredBlogs',
            count: 1,
            message:
              'Skipped 1 localized Relation Target(s) at "featuredBlogs" (api::blog.blog) with no "en" localization.',
          },
        ],
      },
    });

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Paste Component$/i }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });

    expect(mockFetchClient.post).toHaveBeenCalledWith('/component-copier/resolve', {
      targetModelUid: 'api::page.page',
      componentUid: 'sections.hero',
      sourceLocale: 'tr',
      targetLocale: 'en',
      externalRefs,
    });

    const changeEvent = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    const pasted = changeEvent.target.value[0]!;
    // Deleted media stripped cleanly to null
    expect(pasted['backgroundImage']).toBeNull();
    // Surviving resolved 'en' blog hydrated; missing 'en' localization omitted
    expect(pasted['featuredBlogs']).toEqual([
      {
        id: 201,
        title: 'EN Blog 1',
        mainField: 'EN Blog 1',
        href: '/content-manager/collection-types/api::blog.blog/201',
        publicationState: 'published',
        publishedAt: '2026-02-01T00:00:00.000Z',
        locale: 'en',
        __temp_key__: 'a0',
      },
    ]);

    // Non-blocking warning notification & persistent warning summary in panel
    expect(mockToggleNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'warning',
        message: expect.stringMatching(/2 warning/i),
      }),
    );

    const panel = screen.getByRole('region', { name: 'Component Copier' });
    const statusBanner = within(panel).getByRole('status');
    expect(statusBanner).toHaveTextContent(/backgroundImage/i);
    expect(statusBanner).toHaveTextContent(/featuredBlogs/i);
  });

  it('strips all External References on cross-origin paste (including subdomain differences), skips /resolve, preserves non-reference data, and shows cross-origin warning banners in en and tr', async () => {
    const user = userEvent.setup();
    buildRichV4EditViewContext({ locale: 'en' });

    // Subdomain / host mismatch (e.g. staging JSON imported into current origin)
    const crossOriginClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-cross-origin',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: 'https://staging.cms.example.com',
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Staging Hero',
      counts: { nested: 1, media: 3, relations: 3 },
      data: {
        heading: 'Staging Hero',
        richContent: '<p>Keep all rich text</p>',
        configJson: { layout: 'wide' },
        publishTime: '11:45',
        backgroundImage: null,
        primaryPrivilege: null,
        featuredBlogs: [],
        cards: [
          {
            title: 'Preserved Nested Card',
            bodyHtml: '<p>Card HTML stays intact</p>',
            icon: null,
            gallery: [],
            privilege: null,
            tags: [],
          },
        ],
      },
      externalRefs: [
        {
          kind: 'media',
          path: 'backgroundImage',
          multiple: false,
          ids: [10],
          metadata: [{ id: 10, name: 'staging-bg.webp', url: '/uploads/staging-bg.webp' }],
        },
        {
          kind: 'media',
          path: 'cards[0].gallery',
          multiple: true,
          ids: [12, 13],
          metadata: [
            { id: 12, name: 'g1.jpg', url: '/uploads/g1.jpg' },
            { id: 13, name: 'g2.jpg', url: '/uploads/g2.jpg' },
          ],
        },
        {
          kind: 'relation',
          path: 'primaryPrivilege',
          targetUid: 'api::privilege.privilege',
          relationType: 'oneToOne',
          isLocalizedTarget: false,
          items: [{ id: 50, mainField: 'Staging Privilege' }],
        },
        {
          kind: 'relation',
          path: 'featuredBlogs',
          targetUid: 'api::blog.blog',
          relationType: 'oneToMany',
          isLocalizedTarget: true,
          items: [
            { id: 101, mainField: 'Staging Blog 1', locale: 'en' },
            { id: 102, mainField: 'Staging Blog 2', locale: 'en' },
          ],
        },
      ],
    };

    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([crossOriginClip]),
    );

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = screen.getByRole('dialog');

    // Pre-paste Cross-Origin warning banner inside Paste modal
    const modalBanner = within(dialog).getByRole('status');
    expect(modalBanner).toHaveTextContent(/Cross-origin Clipboard Item detected/i);
    expect(modalBanner).toHaveTextContent(/https:\/\/staging\.cms\.example\.com/i);
    expect(modalBanner).toHaveTextContent(/3 Media Asset and 3 Relation Target/i);

    await user.click(within(dialog).getByRole('button', { name: /^Paste Component$/i }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });

    // Cross-origin paste MUST NOT call /component-copier/resolve!
    expect(mockFetchClient.post).not.toHaveBeenCalled();
    expect(mockFetchClient.put).not.toHaveBeenCalled();

    const changeEvent = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    const pasted = changeEvent.target.value[0]!;

    // All scalar, richtext, json, time, and nested component data preserved intact
    expect(pasted['heading']).toBe('Staging Hero');
    expect(pasted['richContent']).toBe('<p>Keep all rich text</p>');
    expect(pasted['configJson']).toBe(JSON.stringify({ layout: 'wide' }, null, 2));
    expect(pasted['publishTime']).toBe('11:45:00');

    // All External References stripped cleanly to safe v4 empty values
    expect(pasted['backgroundImage']).toBeNull();
    expect(pasted['primaryPrivilege']).toEqual([]);
    expect(pasted['featuredBlogs']).toEqual([]);

    const cards = pasted['cards'] as Array<Record<string, unknown>>;
    expect(cards).toHaveLength(1);
    expect(cards[0]!['title']).toBe('Preserved Nested Card');
    expect(cards[0]!['bodyHtml']).toBe('<p>Card HTML stays intact</p>');
    expect(cards[0]!['icon']).toBeNull();
    expect(cards[0]!['gallery']).toEqual([]);
    expect(cards[0]!['privilege']).toEqual([]);
    expect(cards[0]!['tags']).toEqual([]);

    // Post-paste warning notification & panel status banner
    expect(mockToggleNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'warning',
        message: expect.stringMatching(/Cross-origin paste detected/i),
      }),
    );

    const panel = screen.getByRole('region', { name: 'Component Copier' });
    const panelStatus = within(panel).getByRole('status');
    expect(panelStatus).toHaveTextContent(/3 Media Asset/i);
    expect(panelStatus).toHaveTextContent(/3 Relation Target/i);

    // Verify Turkish (tr) localization for cross-origin warning banner
    cleanup();
    buildRichV4EditViewContext({ locale: 'tr' });
    renderPanel('tr');
    await user.click(screen.getByRole('button', { name: /Yapıştır \/ Pano/i }));
    const trDialog = screen.getByRole('dialog');
    const trBanner = within(trDialog).getByRole('status');
    expect(trBanner).toHaveTextContent(/Farklı ortamdan pano öğesi algılandı/i);
    expect(trBanner).toHaveTextContent(/3 Medya Öğesi ve 3 İlişki Hedefi/i);
  });
});
