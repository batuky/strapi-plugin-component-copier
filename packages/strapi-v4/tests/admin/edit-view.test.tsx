// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntlProvider } from 'react-intl';
import { ThemeProvider, lightTheme } from '@strapi/design-system';
import type { ClipboardItemV1 } from '@strapi-plugin-component-copier/core';
import { createV4SchemaFixtures } from '../fixtures/v4-runtime';

// Seam 3 boundary double for @strapi/helper-plugin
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
  createActionAllowedFields: undefined as string[] | undefined,
  updateActionAllowedFields: undefined as string[] | undefined,
  onChange: vi.fn(),
};

const mockFetchClient = {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
};

const mockToggleNotification = vi.fn();

const mockRBACState = {
  allowedActions: { canCreate: true, canUpdate: true },
  isLoading: false,
};

vi.mock('@strapi/helper-plugin', () => ({
  useCMEditViewDataManager: () => mockEditViewState,
  useFetchClient: () => mockFetchClient,
  useNotification: () => mockToggleNotification,
  useRBAC: () => mockRBACState,
}));

import adminPlugin from '../../admin/src/index';
import { useComponentCopier } from '../../admin/src/hooks/useComponentCopier';
import enMessages from '../../admin/src/translations/en.json';
import trMessages from '../../admin/src/translations/tr.json';

function prefixMessages(raw: Record<string, string>, pluginId = 'component-copier') {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    out[`${pluginId}.${key}`] = value;
  }
  return out;
}

function setupEditViewContext(options: {
  modelUid?: 'api::page.page' | 'api::landing.landing';
  isCreatingEntry?: boolean;
  isSingleType?: boolean;
  createActionAllowedFields?: string[];
  updateActionAllowedFields?: string[];
  canCreate?: boolean;
  canUpdate?: boolean;
  isLoadingRBAC?: boolean;
  modifiedData?: Record<string, unknown>;
  initialData?: Record<string, unknown>;
}) {
  const fixtures = createV4SchemaFixtures();
  const modelUid = options.modelUid ?? 'api::page.page';
  const ct = fixtures.contentTypes[modelUid]!;
  const layout = {
    uid: ct.uid,
    attributes: ct.attributes,
    options: ct.options,
    pluginOptions: ct.pluginOptions,
  };

  mockEditViewState.slug = modelUid;
  mockEditViewState.layout = layout;
  mockEditViewState.allLayoutData = {
    contentType: layout,
    components: fixtures.components as unknown as Record<string, Record<string, unknown>>,
  };
  mockEditViewState.isCreatingEntry = options.isCreatingEntry ?? false;
  mockEditViewState.isSingleType = options.isSingleType ?? false;
  mockEditViewState.createActionAllowedFields = options.createActionAllowedFields;
  mockEditViewState.updateActionAllowedFields = options.updateActionAllowedFields;
  mockRBACState.allowedActions = {
    canCreate: options.canCreate ?? true,
    canUpdate: options.canUpdate ?? true,
  };
  mockRBACState.isLoading = options.isLoadingRBAC ?? false;
  mockEditViewState.modifiedData = options.modifiedData ?? {};
  mockEditViewState.initialData = options.initialData ?? structuredClone(mockEditViewState.modifiedData);
  mockEditViewState.onChange = vi.fn((event: { target: { name: string; value: unknown } }) => {
    mockEditViewState.modifiedData = {
      ...mockEditViewState.modifiedData,
      [event.target.name]: event.target.value,
    };
  });
}

function getInjectedPanelComponent() {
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

  return { injections, fakeApp };
}

function renderPanel(locale: 'en' | 'tr' = 'en') {
  const { injections } = getInjectedPanelComponent();
  const rightLinks = injections.find(
    (item) => item.view === 'editView' && item.block === 'right-links',
  );
  if (!rightLinks) {
    throw new Error('Expected component-copier to inject into editView right-links');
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

describe('Strapi v4 Admin Seam 3 — Variant A Edit View & Form-State Injection', () => {
  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it('injects exclusively into official editView right-links zone, loads en/tr translations, and makes zero idle API calls on mount', async () => {
    const { injections } = getInjectedPanelComponent();
    expect(injections).toHaveLength(1);
    expect(injections[0]!.view).toBe('editView');
    expect(injections[0]!.block).toBe('right-links');
    expect(injections[0]!.config.name).toBe('component-copier');

    const trads = await adminPlugin.registerTrads({ locales: ['en', 'tr', 'fr'] });
    const enTrad = trads.find((t) => t.locale === 'en');
    const trTrad = trads.find((t) => t.locale === 'tr');
    const frTrad = trads.find((t) => t.locale === 'fr');
    expect(enTrad?.data['component-copier.panel.title']).toBe('Component Copier');
    expect(trTrad?.data['component-copier.panel.title']).toBe('Bileşen Kopyalayıcı');
    expect(frTrad?.data).toEqual({});

    setupEditViewContext({
      modifiedData: { id: 10, shortName: 'Home', contentSections: [] },
    });
    renderPanel('en');

    expect(screen.getByText('Component Copier')).toBeInTheDocument();
    expect(mockFetchClient.get).not.toHaveBeenCalled();
    expect(mockFetchClient.post).not.toHaveBeenCalled();
    expect(mockFetchClient.put).not.toHaveBeenCalled();
    expect(mockFetchClient.del).not.toHaveBeenCalled();

    // Verify Turkish UI rendering
    cleanup();
    renderPanel('tr');
    expect(screen.getByText('Bileşen Kopyalayıcı')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bileşen Kopyala/i })).toBeInTheDocument();
  });

  it('disables Copy with tooltip on isCreatingEntry while keeping Paste enabled, and shows dirty-form warning on saved dirty entries', async () => {
    const user = userEvent.setup();

    // 1. Newly created unsaved entry
    setupEditViewContext({
      isCreatingEntry: true,
      modifiedData: { shortName: 'Brand New', contentSections: [] },
      initialData: { shortName: '', contentSections: [] },
    });
    renderPanel('en');

    const copyButton = screen.getByRole('button', { name: /Copy Component/i });
    const pasteButton = screen.getByRole('button', { name: /Paste \/ Clipboard/i });
    expect(copyButton).toBeDisabled();
    expect(pasteButton).not.toBeDisabled();

    // Tooltip text explains saving first
    expect(
      screen.getByText(/Save this entry before copying components/i) ||
        copyButton.getAttribute('title'),
    ).toBeTruthy();

    // 2. Saved entry with unsaved form edits (dirty)
    cleanup();
    setupEditViewContext({
      isCreatingEntry: false,
      initialData: {
        id: 42,
        shortName: 'Saved Name',
        contentSections: [
          { id: 100, __temp_key__: 0, __component: 'sections.hero', heading: 'Saved Hero' },
        ],
      },
      modifiedData: {
        id: 42,
        shortName: 'Edited Unsaved Name',
        contentSections: [
          { id: 100, __temp_key__: 0, __component: 'sections.hero', heading: 'Edited Hero' },
        ],
      },
    });
    renderPanel('en');

    const dirtyCopyButton = screen.getByRole('button', { name: /Copy Component/i });
    expect(dirtyCopyButton).not.toBeDisabled();
    await user.click(dirtyCopyButton);

    const dialog = screen.getByRole('dialog');
    const warningStatus = within(dialog).getByRole('status');
    expect(warningStatus).toHaveTextContent(/unsaved changes/i);
    expect(warningStatus).toHaveTextContent(/last persisted database version/i);
  });

  it('supports searchable Copy modal listing Dynamic Zone blocks with index, UID, preview text, and counts, then calls POST /component-copier/copy', async () => {
    const user = userEvent.setup();

    setupEditViewContext({
      modifiedData: {
        id: 42,
        locale: 'tr',
        shortName: 'Landing',
        contentSections: [
          {
            id: 501,
            __temp_key__: 0,
            __component: 'sections.blog-slider',
            title: 'Latest Articles',
            selectedBlogs: [{ id: 11, title: 'Post 1' }, { id: 12, title: 'Post 2' }],
          },
          {
            id: 502,
            __temp_key__: 1,
            __component: 'sections.hero',
            heading: 'Spring Campaign Hero',
            primaryCta: { id: 601, label: 'Start Now', url: '/go' },
            backgroundImage: { id: 77, name: 'bg.png', url: '/bg.png' },
          },
        ],
      },
    });

    const serverCopiedItem: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-hero-42',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'tr',
      componentUid: 'sections.hero',
      previewLabel: 'Spring Campaign Hero',
      counts: { nested: 1, media: 1, relations: 0 },
      data: {
        heading: 'Spring Campaign Hero',
        richContent: '<p>CKEditor HTML</p>',
        configJson: { columns: 2, dark: true },
        publishTime: '09:30',
        primaryCta: { label: 'Start Now', url: '/go' },
        cards: [{ title: 'Nested Card', bodyHtml: '<p>Inner</p>' }],
        backgroundImage: null,
        featuredBlogs: [],
      },
      externalRefs: [],
    };

    mockFetchClient.post.mockResolvedValueOnce({
      data: { item: serverCopiedItem, warnings: [] },
    });

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Copy Component/i }));

    const dialog = screen.getByRole('dialog');
    // Both blocks listed with index, UID, preview label, and counts
    expect(within(dialog).getByText('#1')).toBeInTheDocument();
    expect(within(dialog).getByText('sections.blog-slider')).toBeInTheDocument();
    expect(within(dialog).getByText('Latest Articles')).toBeInTheDocument();
    expect(within(dialog).getByText('#2')).toBeInTheDocument();
    expect(within(dialog).getByText('sections.hero')).toBeInTheDocument();
    expect(within(dialog).getByText('Spring Campaign Hero')).toBeInTheDocument();

    // Filter via search input
    const searchInput = within(dialog).getByRole('textbox', { name: /Search components/i });
    await user.type(searchInput, 'Spring');

    expect(within(dialog).queryByText('Latest Articles')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Spring Campaign Hero')).toBeInTheDocument();

    // Click Copy on the filtered item
    await user.click(within(dialog).getByRole('button', { name: /^Copy$/i }));

    await waitFor(() => {
      expect(mockFetchClient.post).toHaveBeenCalledWith(
        '/component-copier/copy',
        expect.objectContaining({
          modelUid: 'api::page.page',
          entryId: 42,
          slotName: 'contentSections',
          slotKind: 'dynamiczone',
          index: 1,
          locale: 'tr',
          sourceOrigin: window.location.origin,
        }),
      );
    });

    expect(mockToggleNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success' }),
    );
  });

  it('pastes into Target Entry form state (bottom, top, after index) with fresh numeric __temp_key__ (> max across modifiedData & initialData), stringified json, padded time, stripped ids, and zero auto-save', async () => {
    const user = userEvent.setup();

    const clip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-hero-v4',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Hero With JSON & Time',
      counts: { nested: 2, media: 0, relations: 0 },
      data: {
        id: 9999, // defensive check: must be stripped even if present
        heading: 'Hero With JSON & Time',
        richContent: '<p>CKEditor content</p>',
        configJson: { theme: 'ocean', columns: 3 },
        publishTime: '08:15',
        primaryCta: {
          id: 8888,
          label: 'Learn More',
          url: '/docs',
        },
        cards: [
          { id: 7771, title: 'Card 1', bodyHtml: '<p>One</p>' },
          { id: 7772, title: 'Card 2', bodyHtml: '<p>Two</p>' },
        ],
        featuredBlogs: [],
      },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([clip]),
    );

    // initialData has a removed item with id: 15 (higher than modifiedData's max 4)
    setupEditViewContext({
      isCreatingEntry: true,
      initialData: {
        contentSections: [
          { id: 15, __temp_key__: 9, __component: 'sections.blog-slider', title: 'Deleted From Draft' },
        ],
      },
      modifiedData: {
        contentSections: [
          { id: 3, __temp_key__: 0, __component: 'sections.blog-slider', title: 'First Block' },
          { id: 4, __temp_key__: 1, __component: 'sections.blog-slider', title: 'Second Block' },
        ],
      },
    });

    renderPanel('en');

    // Open Paste modal and choose "After #1" placement
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = screen.getByRole('dialog');

    const placementAfterRadio = within(dialog).getByRole('radio', { name: /After item/i });
    await user.click(placementAfterRadio);

    const afterIndexSelect = within(dialog).getByLabelText(/Insert after/i);
    await user.selectOptions(afterIndexSelect, '0');

    await user.click(within(dialog).getByRole('button', { name: /^Paste Component$/i }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });

    // Zero save API calls
    expect(mockFetchClient.put).not.toHaveBeenCalled();
    expect(mockFetchClient.post).not.toHaveBeenCalled();

    const changeEvent = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>>; type: string };
    };
    expect(changeEvent.target.name).toBe('contentSections');
    expect(changeEvent.target.type).toBe('dynamiczone');
    expect(changeEvent.target.value).toHaveLength(3);

    // Inserted at index 1 (immediately after index 0)
    const inserted = changeEvent.target.value[1]!;
    expect(inserted['__component']).toBe('sections.hero');
    expect(inserted['id']).toBeUndefined();
    // Strictly > max(15, 9, 3, 4, 0, 1) = 15 -> 16!
    expect(inserted['__temp_key__']).toBe(16);
    expect(inserted['heading']).toBe('Hero With JSON & Time');
    expect(inserted['richContent']).toBe('<p>CKEditor content</p>');
    // Strapi v4 json MUST be a JSON-encoded string (cleanData runs JSON.parse!)
    expect(typeof inserted['configJson']).toBe('string');
    expect(JSON.parse(inserted['configJson'] as string)).toEqual({ theme: 'ocean', columns: 3 });
    // Strapi v4 time padded to HH:mm:ss
    expect(inserted['publishTime']).toBe('08:15:00');

    // Nested single component has id stripped
    const nestedCta = inserted['primaryCta'] as Record<string, unknown>;
    expect(nestedCta['id']).toBeUndefined();
    expect(nestedCta['label']).toBe('Learn More');

    // Nested repeatable component items have ids stripped and fresh numeric __temp_key__
    const nestedCards = inserted['cards'] as Array<Record<string, unknown>>;
    expect(nestedCards).toHaveLength(2);
    expect(nestedCards[0]!['id']).toBeUndefined();
    expect(nestedCards[0]!['__temp_key__']).toBe(0);
    expect(nestedCards[1]!['id']).toBeUndefined();
    expect(nestedCards[1]!['__temp_key__']).toBe(1);

    // Also test Top placement and monotonically increasing __temp_key__ (17)
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog2 = screen.getByRole('dialog');
    await user.click(within(dialog2).getByRole('radio', { name: /Top/i }));
    await user.click(within(dialog2).getByRole('button', { name: /^Paste Component$/i }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(2);
    });

    const changeEvent2 = mockEditViewState.onChange.mock.calls[1]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    expect(changeEvent2.target.value[0]!['__component']).toBe('sections.hero');
    expect(changeEvent2.target.value[0]!['__temp_key__']).toBe(17);
  });

  it('blocks incompatible Dynamic Zone targets in Paste modal with a clear reason', async () => {
    const user = userEvent.setup();

    const heroClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-incompat-hero',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Incompatible Hero',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { heading: 'Incompatible Hero' },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([heroClip]),
    );

    // api::landing.landing only allows sections.blog-slider (NOT sections.hero)
    setupEditViewContext({
      modelUid: 'api::landing.landing',
      modifiedData: { id: 5, title: 'Landing', sections: [] },
    });

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));

    const dialog = screen.getByRole('dialog');
    const alert = within(dialog).getByRole('alert');
    expect(alert).toHaveTextContent(/No compatible Component Slot/i);
    expect(alert).toHaveTextContent(/sections\.hero/i);
    expect(within(dialog).getByRole('button', { name: /^Paste Component$/i })).toBeDisabled();
    expect(mockEditViewState.onChange).not.toHaveBeenCalled();
  });

  it('disables Paste on read-only v4 forms (no update permission), allows create-only on new unsaved entries, keeps Copy/History/JSON export working, and guards programmatic paste', async () => {
    const user = userEvent.setup();

    const heroClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-v4-ro-1',
      copiedAt: '2026-12-17T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Locked Hero',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { heading: 'Locked Hero' },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([heroClip]),
    );

    // 1. Existing Target Entry where editor cannot update (updateActionAllowedFields = [])
    setupEditViewContext({
      isCreatingEntry: false,
      createActionAllowedFields: ['shortName', 'contentSections'],
      updateActionAllowedFields: [],
      modifiedData: {
        id: 10,
        shortName: 'Read-Only Page',
        contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Original' }],
      },
    });

    const view1 = renderPanel('en');
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Copy Component/i })).toBeEnabled();
    expect(screen.getByText(/do not have permission to edit/i)).toBeInTheDocument();

    // Clipboard History browsing & JSON export keep working while Paste Component is disabled
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog1 = screen.getByRole('dialog');
    expect(within(dialog1).getByText('Locked Hero')).toBeInTheDocument();
    expect(within(dialog1).getByRole('button', { name: /^Paste Component$/i })).toBeDisabled();

    await user.click(within(dialog1).getByRole('tab', { name: /JSON Exchange/i }));
    expect(
      (within(dialog1).getByLabelText(/Export Clipboard Item JSON/i) as HTMLTextAreaElement).value,
    ).toContain('clip-v4-ro-1');
    view1.unmount();

    // Turkish reason
    const view1Tr = renderPanel('tr');
    expect(screen.getByText(/düzenleme yetkiniz olmadığı için yapıştırma kullanılamaz/i)).toBeInTheDocument();
    view1Tr.unmount();

    // Programmatic pasteSelected() and pasteLatest() cannot mutate form state
    let hookRef!: ReturnType<typeof useComponentCopier>;
    function Probe() {
      hookRef = useComponentCopier();
      return null;
    }
    const probe = render(
      <IntlProvider locale="en" messages={prefixMessages(enMessages)}>
        <Probe />
      </IntlProvider>,
    );
    const res1 = await hookRef.pasteSelected({ slotName: 'contentSections' });
    const res2 = await hookRef.pasteLatest();
    expect(res1.ok).toBe(false);
    expect(res2.ok).toBe(false);
    expect(mockEditViewState.onChange).not.toHaveBeenCalled();
    probe.unmount();

    // 2. Create-only user on a new, unsaved entry CAN paste
    setupEditViewContext({
      isCreatingEntry: true,
      createActionAllowedFields: ['shortName', 'contentSections'],
      updateActionAllowedFields: [],
      modifiedData: { shortName: '', contentSections: [] },
    });

    const view2 = renderPanel('en');
    expect(screen.queryByText(/do not have permission to edit/i)).not.toBeInTheDocument();
    const pasteLatestBtn = screen.getByRole('button', { name: /Paste Latest/i });
    expect(pasteLatestBtn).toBeEnabled();

    await user.click(pasteLatestBtn);
    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });
    view2.unmount();

    // 3. New, unsaved entry with no create permission: Paste disabled
    setupEditViewContext({
      isCreatingEntry: true,
      createActionAllowedFields: [],
      updateActionAllowedFields: [],
      modifiedData: { shortName: '', contentSections: [] },
    });
    const view3 = renderPanel('en');
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    expect(screen.getByText(/do not have permission to edit/i)).toBeInTheDocument();
    view3.unmount();

    // 4. Existing Target Entry WITH update permission: Paste enabled, no read-only reason
    setupEditViewContext({
      isCreatingEntry: false,
      createActionAllowedFields: [],
      updateActionAllowedFields: ['shortName', 'contentSections'],
      modifiedData: { id: 10, shortName: 'Editable Page', contentSections: [] },
    });
    const view4 = renderPanel('en');
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeEnabled();
    expect(screen.queryByText(/do not have permission to edit/i)).not.toBeInTheDocument();
    view4.unmount();
  });

  it('refuses Paste on v4 when conditional RBAC denies update/create despite non-empty allowedFields, while permissions are loading, and on single types without update', async () => {
    const user = userEvent.setup();

    const heroClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-v4-cond-1',
      copiedAt: '2026-12-17T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Conditional Hero',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { heading: 'Conditional Hero' },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([heroClip]),
    );

    // 1. Conditional update permission (e.g. admin::is-creator) evaluated to false while updateActionAllowedFields is non-empty
    setupEditViewContext({
      isCreatingEntry: false,
      canUpdate: false,
      canCreate: true,
      updateActionAllowedFields: ['shortName', 'contentSections'],
      createActionAllowedFields: ['shortName', 'contentSections'],
      modifiedData: { id: 42, shortName: 'Other Author Page', contentSections: [] },
    });

    const viewCondUpdate = renderPanel('en');
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    expect(screen.getByText(/do not have permission to edit/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialogCond = screen.getByRole('dialog');
    expect(within(dialogCond).getByRole('button', { name: /^Paste Component$/i })).toBeDisabled();
    viewCondUpdate.unmount();

    // Hook paste functions also refuse when conditional update is false
    let hookRef!: ReturnType<typeof useComponentCopier>;
    function Probe() {
      hookRef = useComponentCopier();
      return null;
    }
    const probe = render(
      <IntlProvider locale="en" messages={prefixMessages(enMessages)}>
        <Probe />
      </IntlProvider>,
    );
    const res1 = await hookRef.pasteSelected({ slotName: 'contentSections' });
    const res2 = await hookRef.pasteLatest();
    expect(res1.ok).toBe(false);
    expect(res2.ok).toBe(false);
    expect(mockEditViewState.onChange).not.toHaveBeenCalled();
    probe.unmount();

    // 2. Conditional create permission evaluated to false on a new entry despite non-empty createActionAllowedFields
    setupEditViewContext({
      isCreatingEntry: true,
      canCreate: false,
      canUpdate: false,
      createActionAllowedFields: ['shortName', 'contentSections'],
      updateActionAllowedFields: [],
      modifiedData: { shortName: '', contentSections: [] },
    });
    const viewCondCreate = renderPanel('en');
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    expect(screen.getByText(/do not have permission to edit/i)).toBeInTheDocument();
    viewCondCreate.unmount();

    // 3. Permissions still loading blocks Paste even if allowedActions are truthy
    setupEditViewContext({
      isCreatingEntry: false,
      canUpdate: true,
      canCreate: true,
      isLoadingRBAC: true,
      updateActionAllowedFields: ['shortName', 'contentSections'],
      modifiedData: { id: 42, shortName: 'Loading Page', contentSections: [] },
    });
    const viewLoading = renderPanel('en');
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    viewLoading.unmount();

    // 4. Single type in Strapi v4: isCreatingEntry is always false (even before first save), so create-only role cannot save/paste
    setupEditViewContext({
      isSingleType: true,
      isCreatingEntry: false,
      canCreate: true,
      canUpdate: false,
      createActionAllowedFields: ['shortName', 'contentSections'],
      updateActionAllowedFields: [],
      modifiedData: { shortName: '', contentSections: [] },
    });
    const viewSingleCreateOnly = renderPanel('en');
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    viewSingleCreateOnly.unmount();

    // Single type with update permission CAN paste
    setupEditViewContext({
      isSingleType: true,
      isCreatingEntry: false,
      canCreate: false,
      canUpdate: true,
      createActionAllowedFields: [],
      updateActionAllowedFields: ['shortName', 'contentSections'],
      modifiedData: { shortName: '', contentSections: [] },
    });
    const viewSingleUpdate = renderPanel('en');
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeEnabled();
    viewSingleUpdate.unmount();
  });
});
