// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntlProvider } from 'react-intl';
import { ThemeProvider, lightTheme } from '@strapi/design-system';
import type { ClipboardItemV1, ContentTypeSchema } from '@strapi-plugin-component-copier/core';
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

function setupEditViewContext(options: {
  modelUid?: 'api::page.page' | 'api::landing.landing';
  customContentType?: ContentTypeSchema;
  isCreatingEntry?: boolean;
  modifiedData?: Record<string, unknown>;
  initialData?: Record<string, unknown>;
}) {
  const fixtures = createV4SchemaFixtures();
  const ct =
    options.customContentType ?? fixtures.contentTypes[options.modelUid ?? 'api::page.page']!;
  const layout = {
    uid: ct.uid,
    attributes: ct.attributes,
    options: ct.options,
    pluginOptions: ct.pluginOptions,
  };

  mockEditViewState.slug = ct.uid;
  mockEditViewState.layout = layout;
  mockEditViewState.allLayoutData = {
    contentType: layout,
    components: fixtures.components as unknown as Record<string, Record<string, unknown>>,
  };
  mockEditViewState.isCreatingEntry = options.isCreatingEntry ?? false;
  mockEditViewState.isSingleType = false;
  mockEditViewState.modifiedData = options.modifiedData ?? {};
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

describe('Strapi v4 Admin Seam 3 — Single & Repeatable Slots, Clipboard History, JSON Exchange & Schema Drift', () => {
  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it('lists Single Component, Repeatable Component items, and Dynamic Zone blocks in Copy modal and copies Single & Repeatable slots via POST /component-copier/copy', async () => {
    const user = userEvent.setup();

    setupEditViewContext({
      modifiedData: {
        id: 42,
        locale: 'en',
        shortName: 'About Page',
        metadata: {
          id: 301,
          metaTitle: 'About Us SEO',
          metaDescription: 'Learn about our company.',
        },
        highlights: [
          { id: 401, __temp_key__: 0, label: 'Global Reach', metric: 40 },
          { id: 402, __temp_key__: 1, label: 'Happy Teams', metric: 12000 },
        ],
        contentSections: [
          { id: 501, __temp_key__: 0, __component: 'sections.hero', heading: 'About Hero' },
        ],
      },
    });

    const metadataClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-meta-1',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'metadata',
      sourceSlotKind: 'single',
      sourceLocale: 'en',
      componentUid: 'meta.metadata',
      previewLabel: 'About Us SEO',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { metaTitle: 'About Us SEO', metaDescription: 'Learn about our company.' },
      externalRefs: [],
    };

    const highlightClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-highlight-2',
      copiedAt: '2026-12-03T12:01:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'highlights',
      sourceSlotKind: 'repeatable',
      sourceLocale: 'en',
      componentUid: 'elements.highlight',
      previewLabel: 'Happy Teams',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { label: 'Happy Teams', metric: 12000 },
      externalRefs: [],
    };

    mockFetchClient.post
      .mockResolvedValueOnce({ data: { item: metadataClip, warnings: [] } })
      .mockResolvedValueOnce({ data: { item: highlightClip, warnings: [] } });

    renderPanel('en');

    // 1. Copy Single Component (metadata)
    await user.click(screen.getByRole('button', { name: /Copy Component/i }));
    const dialog1 = screen.getByRole('dialog');

    expect(within(dialog1).getByText('About Us SEO')).toBeInTheDocument();
    expect(within(dialog1).getByText('meta.metadata')).toBeInTheDocument();
    expect(within(dialog1).getByText('Global Reach')).toBeInTheDocument();
    expect(within(dialog1).getByText('Happy Teams')).toBeInTheDocument();
    expect(within(dialog1).getByText('About Hero')).toBeInTheDocument();

    // Filter to Single Component and copy
    const search1 = within(dialog1).getByRole('textbox', { name: /Search components/i });
    await user.type(search1, 'metadata');
    await user.click(within(dialog1).getByRole('button', { name: /^Copy$/i }));

    await waitFor(() => {
      expect(mockFetchClient.post).toHaveBeenNthCalledWith(
        1,
        '/component-copier/copy',
        expect.objectContaining({
          modelUid: 'api::page.page',
          entryId: 42,
          slotName: 'metadata',
          slotKind: 'single',
          locale: 'en',
          sourceOrigin: window.location.origin,
        }),
      );
    });
    // Single component copy must not send an index
    const firstCallPayload = mockFetchClient.post.mock.calls[0]![1] as Record<string, unknown>;
    expect(firstCallPayload['index']).toBeUndefined();

    // 2. Copy second item of Repeatable Component (highlights[1])
    await user.click(screen.getByRole('button', { name: /Copy Component/i }));
    const dialog2 = screen.getByRole('dialog');
    const search2 = within(dialog2).getByRole('textbox', { name: /Search components/i });
    await user.type(search2, 'Happy Teams');
    await user.click(within(dialog2).getByRole('button', { name: /^Copy$/i }));

    await waitFor(() => {
      expect(mockFetchClient.post).toHaveBeenNthCalledWith(
        2,
        '/component-copier/copy',
        expect.objectContaining({
          modelUid: 'api::page.page',
          entryId: 42,
          slotName: 'highlights',
          slotKind: 'repeatable',
          index: 1,
          locale: 'en',
          sourceOrigin: window.location.origin,
        }),
      );
    });
  });

  it('pastes into an empty Single Component directly, and requires explicit overwrite confirmation before replacing a populated Single Component', async () => {
    const user = userEvent.setup();

    const metaClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-meta-overwrite',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'metadata',
      sourceSlotKind: 'single',
      sourceLocale: 'en',
      componentUid: 'meta.metadata',
      previewLabel: 'New SEO Title',
      counts: { nested: 0, media: 0, relations: 0 },
      data: {
        id: 888, // must be stripped
        metaTitle: 'New SEO Title',
        metaDescription: 'Updated SEO description',
        shareImage: null,
      },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([metaClip]),
    );

    // 1. Empty Single Component slot -> paste works directly without overwrite confirmation
    setupEditViewContext({
      modifiedData: {
        id: 50,
        shortName: 'Fresh Page',
        metadata: null,
      },
    });

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const emptyDialog = screen.getByRole('dialog');
    expect(within(emptyDialog).queryByRole('checkbox', { name: /overwrite/i })).not.toBeInTheDocument();
    const emptyPasteBtn = within(emptyDialog).getByRole('button', { name: /^Paste Component$/i });
    expect(emptyPasteBtn).not.toBeDisabled();
    await user.click(emptyPasteBtn);

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });
    const emptyChange = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Record<string, unknown>; type: string };
    };
    expect(emptyChange.target.name).toBe('metadata');
    expect(emptyChange.target.type).toBe('component');
    expect(emptyChange.target.value).toEqual({
      metaTitle: 'New SEO Title',
      metaDescription: 'Updated SEO description',
      shareImage: null,
    });
    expect(emptyChange.target.value['id']).toBeUndefined();
    expect(emptyChange.target.value['__component']).toBeUndefined();
    expect(emptyChange.target.value['__temp_key__']).toBeUndefined();

    // 2. Populated Single Component slot -> requires explicit overwrite confirmation
    cleanup();
    setupEditViewContext({
      modifiedData: {
        id: 51,
        shortName: 'Populated Page',
        metadata: {
          id: 901,
          metaTitle: 'Existing SEO Title',
          metaDescription: 'Old description',
        },
      },
    });

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const popDialog = screen.getByRole('dialog');

    expect(within(popDialog).getByText(/already contains data/i)).toBeInTheDocument();
    const overwriteCheckbox = within(popDialog).getByRole('checkbox', { name: /overwrite/i });
    const popPasteBtn = within(popDialog).getByRole('button', { name: /^Paste Component$/i });

    expect(overwriteCheckbox).not.toBeChecked();
    expect(popPasteBtn).toBeDisabled();
    expect(mockEditViewState.onChange).not.toHaveBeenCalled();

    await user.click(overwriteCheckbox);
    expect(overwriteCheckbox).toBeChecked();
    expect(popPasteBtn).not.toBeDisabled();

    await user.click(popPasteBtn);

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });
    const popChange = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Record<string, unknown>; type: string };
    };
    expect(popChange.target.name).toBe('metadata');
    expect(popChange.target.type).toBe('component');
    expect(popChange.target.value).toEqual({
      metaTitle: 'New SEO Title',
      metaDescription: 'Updated SEO description',
      shareImage: null,
    });
    expect(mockFetchClient.put).not.toHaveBeenCalled();
  });

  it('supports Repeatable Component Paste Placement (after index, top), blocks when schema max limit is reached, and lets editor choose between multiple compatible slots', async () => {
    const user = userEvent.setup();

    const highlightClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-highlight-max',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'highlights',
      sourceSlotKind: 'repeatable',
      sourceLocale: 'en',
      componentUid: 'elements.highlight',
      previewLabel: 'Active Users',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { id: 999, label: 'Active Users', metric: 50000 },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([highlightClip]),
    );

    // 1. Repeatable Component with 1 item (max: 3) -> paste "after #1" then "top" -> reaches 3/3 -> blocked!
    setupEditViewContext({
      modifiedData: {
        id: 60,
        shortName: 'Stats Page',
        highlights: [{ id: 10, __temp_key__: 0, label: 'First Metric', metric: 100 }],
      },
    });

    const { rerender } = renderPanel('en');

    // Paste after item #1 (index 0 -> inserted at index 1)
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog1 = screen.getByRole('dialog');
    await user.click(within(dialog1).getByRole('radio', { name: /After item/i }));
    await user.selectOptions(within(dialog1).getByLabelText(/Insert after/i), '0');
    await user.click(within(dialog1).getByRole('button', { name: /^Paste Component$/i }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });
    const call1 = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>>; type: string };
    };
    expect(call1.target.name).toBe('highlights');
    expect(call1.target.type).toBe('component');
    expect(call1.target.value).toHaveLength(2);
    expect(call1.target.value[1]).toEqual({
      __temp_key__: 11,
      label: 'Active Users',
      metric: 50000,
    });
    expect(call1.target.value[1]!['__component']).toBeUndefined();

    // Re-render to reflect updated modifiedData in Edit View, then paste at Top (reaches 3/3)
    const PanelRef = () => {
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
      const Comp = injections[0]!.config.Component;
      return (
        <ThemeProvider theme={lightTheme}>
          <IntlProvider locale="en" messages={prefixMessages(enMessages)}>
            <Comp />
          </IntlProvider>
        </ThemeProvider>
      );
    };
    rerender(<PanelRef />);

    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog2 = screen.getByRole('dialog');
    await user.click(within(dialog2).getByRole('radio', { name: /Top/i }));
    await user.click(within(dialog2).getByRole('button', { name: /^Paste Component$/i }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(2);
    });
    const call2 = mockEditViewState.onChange.mock.calls[1]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    expect(call2.target.value).toHaveLength(3);
    expect(call2.target.value[0]).toEqual({
      __temp_key__: 12,
      label: 'Active Users',
      metric: 50000,
    });

    // Now highlights has 3 items (at schema max: 3) -> Paste MUST be blocked!
    rerender(<PanelRef />);
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialogMax = screen.getByRole('dialog');
    const maxAlert = within(dialogMax).getByRole('alert');
    expect(maxAlert).toHaveTextContent(/maximum limit of 3/i);
    expect(within(dialogMax).getByRole('button', { name: /^Paste Component$/i })).toBeDisabled();

    // 2. Multi-slot selection when Target Entry has 2 compatible slots
    cleanup();
    setupEditViewContext({
      customContentType: {
        uid: 'api::comparison.comparison',
        mainField: 'title',
        attributes: {
          title: { type: 'string' },
          primaryHighlights: {
            type: 'component',
            component: 'elements.highlight',
            repeatable: true,
            max: 3,
          },
          secondaryHighlights: {
            type: 'component',
            component: 'elements.highlight',
            repeatable: true,
            max: 5,
          },
        },
      },
      modifiedData: {
        id: 70,
        title: 'Comparison',
        primaryHighlights: [{ id: 1, __temp_key__: 0, label: 'Primary A', metric: 1 }],
        secondaryHighlights: [{ id: 2, __temp_key__: 0, label: 'Secondary A', metric: 2 }],
      },
    });

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const multiDialog = screen.getByRole('dialog');

    const slotSelect = within(multiDialog).getByLabelText(/Target Component Slot/i);
    const multiPasteBtn = within(multiDialog).getByRole('button', { name: /^Paste Component$/i });
    expect(multiPasteBtn).toBeDisabled();

    await user.selectOptions(slotSelect, 'secondaryHighlights');
    expect(multiPasteBtn).not.toBeDisabled();

    await user.click(multiPasteBtn);

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });
    const multiCall = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>>; type: string };
    };
    expect(multiCall.target.name).toBe('secondaryHighlights');
    expect(multiCall.target.type).toBe('component');
    expect(multiCall.target.value).toHaveLength(2);
    expect(multiCall.target.value[1]).toEqual({
      __temp_key__: 3,
      label: 'Active Users',
      metric: 50000,
    });
  });

  it('manages bounded 10-item Clipboard History with compatibility badges, sidebar Paste Latest shortcut, single-item delete, clear history, and cross-tab storage sync', async () => {
    const user = userEvent.setup();

    function makeClip(
      index: number,
      overrides: Partial<ClipboardItemV1> = {},
    ): ClipboardItemV1 {
      return {
        schemaVersion: 1,
        clipId: `clip-${index}`,
        copiedAt: `2026-12-03T12:${String(index).padStart(2, '0')}:00.000Z`,
        strapiMajor: 4,
        sourceOrigin: window.location.origin,
        sourceModelUid: 'api::page.page',
        sourceSlot: 'contentSections',
        sourceSlotKind: 'dynamiczone',
        sourceLocale: 'en',
        componentUid: 'sections.blog-slider',
        previewLabel: `Slider #${index}`,
        counts: { nested: 0, media: 0, relations: 0 },
        data: { title: `Slider #${index}`, selectedBlogs: [] },
        externalRefs: [],
        ...overrides,
      };
    }

    // Seed 11 items into localStorage -> store enforces bounded default maxHistoryItems = 10
    const elevenItems: ClipboardItemV1[] = [
      makeClip(1, {
        previewLabel: 'Latest Compatible Slider',
        data: { title: 'Latest Compatible Slider', selectedBlogs: [] },
      }),
      makeClip(2, {
        componentUid: 'sections.hero',
        previewLabel: 'Incompatible Hero For Landing',
        data: { heading: 'Incompatible Hero' },
      }),
      makeClip(3, {
        sourceSlot: 'highlights',
        sourceSlotKind: 'repeatable',
        componentUid: 'elements.highlight',
        previewLabel: 'Full Slot Highlight',
        data: { label: 'Full Slot Highlight', metric: 99 },
      }),
      makeClip(4, {
        previewLabel: 'Older Slider #4',
        data: { title: 'Older Slider #4', selectedBlogs: [] },
      }),
      makeClip(5),
      makeClip(6),
      makeClip(7),
      makeClip(8),
      makeClip(9),
      makeClip(10),
      makeClip(11, { previewLabel: 'Evicted 11th Item' }),
    ];
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify(elevenItems),
    );

    // Custom Target Entry where:
    // - sections.blog-slider -> compatible (Dynamic Zone `sections`)
    // - elements.highlight -> blocked at max limit (2/2)
    // - sections.hero -> incompatible (no slot accepts it)
    setupEditViewContext({
      customContentType: {
        uid: 'api::landing.landing',
        mainField: 'title',
        attributes: {
          title: { type: 'string' },
          sections: {
            type: 'dynamiczone',
            components: ['sections.blog-slider'],
          },
          highlights: {
            type: 'component',
            component: 'elements.highlight',
            repeatable: true,
            max: 2,
          },
        },
      },
      modifiedData: {
        id: 80,
        title: 'Landing Page',
        sections: [],
        highlights: [
          { id: 1, __temp_key__: 0, label: 'H1', metric: 1 },
          { id: 2, __temp_key__: 1, label: 'H2', metric: 2 },
        ],
      },
    });

    renderPanel('en');

    // Bounded to 10 items in sidebar badge
    expect(screen.getByText(/10 items in clipboard/i)).toBeInTheDocument();

    // 1. One-click "Paste Latest" from right sidebar card injects clip #1 directly
    const pasteLatestBtn = screen.getByRole('button', { name: /Paste Latest/i });
    expect(pasteLatestBtn).not.toBeDisabled();
    await user.click(pasteLatestBtn);

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });
    const latestEvent = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    expect(latestEvent.target.name).toBe('sections');
    expect(latestEvent.target.value[0]!['title']).toBe('Latest Compatible Slider');

    // 2. Open Paste modal -> verify bounded 10 items, compatibility badges, select another item, delete single item, clear all
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByText('Latest Compatible Slider')).toBeInTheDocument();
    expect(within(dialog).getByText('Incompatible Hero For Landing')).toBeInTheDocument();
    expect(within(dialog).getByText('Full Slot Highlight')).toBeInTheDocument();
    expect(within(dialog).queryByText('Evicted 11th Item')).not.toBeInTheDocument();

    // Per-item compatibility badges
    expect(within(dialog).getAllByText(/^Compatible$/i).length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getByText(/^Incompatible$/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/^Max limit reached$/i)).toBeInTheDocument();

    // Select clip #4 ("Older Slider #4") and paste it
    await user.click(within(dialog).getByText('Older Slider #4'));
    await user.click(within(dialog).getByRole('button', { name: /^Paste Component$/i }));
    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(2);
    });
    const secondEvent = mockEditViewState.onChange.mock.calls[1]![0] as {
      target: { value: Array<Record<string, unknown>> };
    };
    expect(secondEvent.target.value[secondEvent.target.value.length - 1]!['title']).toBe(
      'Older Slider #4',
    );

    // Re-open modal -> delete a single item ("Incompatible Hero For Landing")
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog2 = screen.getByRole('dialog');
    await user.click(
      within(dialog2).getByRole('button', { name: /Remove.*Incompatible Hero For Landing/i }),
    );
    expect(within(dialog2).queryByText('Incompatible Hero For Landing')).not.toBeInTheDocument();
    const persistedAfterDelete = JSON.parse(
      window.localStorage.getItem('strapi-plugin-component-copier:history:v1') ?? '[]',
    ) as ClipboardItemV1[];
    expect(persistedAfterDelete).toHaveLength(9);

    // Clear all history
    await user.click(within(dialog2).getByRole('button', { name: /Clear History/i }));
    expect(within(dialog2).getByText(/Clipboard History is empty/i)).toBeInTheDocument();
    expect(window.localStorage.getItem('strapi-plugin-component-copier:history:v1')).toBeNull();

    // 3. Cross-tab storage event syncs a newly copied item from another tab
    const syncedClip = makeClip(99, { previewLabel: 'Synced From Tab B' });
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([syncedClip]),
    );
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'strapi-plugin-component-copier:history:v1' }),
    );

    await waitFor(() => {
      expect(within(dialog2).getByText('Synced From Tab B')).toBeInTheDocument();
    });
  });

  it('exports any Clipboard Item as JSON, imports valid JSON into Clipboard History, and rejects malformed JSON without corrupting existing history', async () => {
    const user = userEvent.setup();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const existingClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-existing-1',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Existing Hero',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { heading: 'Existing Hero' },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([existingClip]),
    );

    setupEditViewContext({
      modifiedData: {
        id: 90,
        shortName: 'JSON Test Page',
        highlights: [],
        contentSections: [],
      },
    });

    renderPanel('en');
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = screen.getByRole('dialog');

    // Switch to JSON tab
    const jsonTab = within(dialog).getByRole('tab', { name: /JSON/i });
    await user.click(jsonTab);

    // 1. Export selected item JSON and copy to clipboard
    const exportArea = within(dialog).getByLabelText(/Export Clipboard Item JSON/i) as HTMLTextAreaElement;
    expect(JSON.parse(exportArea.value)).toEqual(existingClip);

    await user.click(within(dialog).getByRole('button', { name: /Copy JSON/i }));
    expect(writeTextMock).toHaveBeenCalledWith(JSON.stringify(existingClip, null, 2));

    // 2. Import malformed JSON -> displays friendly error, preserves existing history
    const importArea = within(dialog).getByLabelText(/Import Clipboard Item JSON/i);
    await user.click(importArea);
    await user.paste('{ not valid json');
    await user.click(within(dialog).getByRole('button', { name: /Import JSON/i }));

    const errorAlert = within(dialog).getByRole('alert');
    expect(errorAlert).toHaveTextContent(/Invalid JSON/i);
    const storedAfterMalformed = JSON.parse(
      window.localStorage.getItem('strapi-plugin-component-copier:history:v1') ?? '[]',
    ) as ClipboardItemV1[];
    expect(storedAfterMalformed).toHaveLength(1);
    expect(storedAfterMalformed[0]!.clipId).toBe('clip-existing-1');

    // 3. Import valid Clipboard Item JSON -> adds to history & selects it for pasting
    const importedClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-imported-highlight',
      copiedAt: '2026-12-03T12:15:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'highlights',
      sourceSlotKind: 'repeatable',
      sourceLocale: 'en',
      componentUid: 'elements.highlight',
      previewLabel: 'Imported Highlight',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { label: 'Imported Highlight', metric: 777 },
      externalRefs: [],
    };

    await user.clear(importArea);
    await user.click(importArea);
    await user.paste(JSON.stringify(importedClip, null, 2));
    await user.click(within(dialog).getByRole('button', { name: /Import JSON/i }));

    await waitFor(() => {
      const storedAfterImport = JSON.parse(
        window.localStorage.getItem('strapi-plugin-component-copier:history:v1') ?? '[]',
      ) as ClipboardItemV1[];
      expect(storedAfterImport).toHaveLength(2);
      expect(storedAfterImport[0]!.clipId).toBe('clip-imported-highlight');
    });

    // After successful import, user is back on Clipboard History tab with imported item ready to paste
    expect(within(dialog).getByText('Imported Highlight')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /^Paste Component$/i }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });
    const pasteCall = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    expect(pasteCall.target.name).toBe('highlights');
    expect(pasteCall.target.value[0]).toEqual({
      __temp_key__: 0,
      label: 'Imported Highlight',
      metric: 777,
    });
  });

  it('strips unknown and type-mismatched fields on Schema Drift, preserves valid fields, and displays a non-blocking warning report naming skipped fields', async () => {
    const user = userEvent.setup();

    const driftedClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-drifted-hero',
      copiedAt: '2026-12-03T12:20:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Drifted Hero',
      counts: { nested: 1, media: 0, relations: 0 },
      data: {
        heading: 'Drifted Hero',
        richContent: '<p>Valid body</p>',
        isFeatured: true,
        legacySubtitle: 'Removed in target schema',
        theme: 'neon',
        publishTime: 12345,
        primaryCta: {
          label: 'Get Started',
          url: '/start',
          deprecatedFlag: true,
        },
        featuredBlogs: [],
      },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([driftedClip]),
    );

    setupEditViewContext({
      modifiedData: {
        id: 95,
        shortName: 'Drift Target Page',
        contentSections: [],
      },
    });

    renderPanel('en');

    // Open Paste modal -> non-blocking Schema Drift preview names skipped fields while Paste remains enabled
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByText(/Schema Drift/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/legacySubtitle/)).toBeInTheDocument();
    expect(within(dialog).getByText(/theme/)).toBeInTheDocument();
    expect(within(dialog).getByText(/publishTime/)).toBeInTheDocument();
    expect(within(dialog).getByText(/primaryCta\.deprecatedFlag/)).toBeInTheDocument();

    const pasteBtn = within(dialog).getByRole('button', { name: /^Paste Component$/i });
    expect(pasteBtn).not.toBeDisabled();
    await user.click(pasteBtn);

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });

    // Valid fields preserved, drifted fields stripped
    const changeCall = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    expect(changeCall.target.name).toBe('contentSections');
    const inserted = changeCall.target.value[0]!;
    expect(inserted['__component']).toBe('sections.hero');
    expect(inserted['heading']).toBe('Drifted Hero');
    expect(inserted['richContent']).toBe('<p>Valid body</p>');
    expect(inserted['isFeatured']).toBe(true);
    expect(inserted['legacySubtitle']).toBeUndefined();
    expect(inserted['theme']).toBeUndefined();
    expect(inserted['publishTime']).toBeUndefined();
    expect(inserted['primaryCta']).toEqual({
      label: 'Get Started',
      url: '/start',
      nestedBadge: null,
    });
    expect((inserted['primaryCta'] as Record<string, unknown>)['deprecatedFlag']).toBeUndefined();

    // Non-blocking warning notification names skipped fields
    expect(mockToggleNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'warning',
        message: expect.stringMatching(/legacySubtitle/),
      }),
    );

    // Non-blocking warning report rendered in sidebar panel naming skipped fields and dismissible
    expect(screen.getByText(/legacySubtitle/)).toBeInTheDocument();
    expect(screen.getByText(/primaryCta\.deprecatedFlag/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Dismiss warnings/i }));
    expect(screen.queryByText(/legacySubtitle/)).not.toBeInTheDocument();
  });

  it('opens Paste modal for confirmation instead of silently overwriting when Paste Latest targets a populated Single Component, and renders Turkish translations', async () => {
    const user = userEvent.setup();

    const metaClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-meta-latest-tr',
      copiedAt: '2026-12-03T12:30:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'metadata',
      sourceSlotKind: 'single',
      sourceLocale: 'tr',
      componentUid: 'meta.metadata',
      previewLabel: 'Yeni SEO',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { metaTitle: 'Yeni SEO', metaDescription: 'Açıklama' },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([metaClip]),
    );

    setupEditViewContext({
      modifiedData: {
        id: 99,
        shortName: 'Anasayfa',
        metadata: { id: 5, metaTitle: 'Mevcut SEO', metaDescription: 'Eski' },
      },
    });

    renderPanel('tr');

    const pasteLatestTr = screen.getByRole('button', { name: /Son Kopyalananı Yapıştır/i });
    await user.click(pasteLatestTr);

    // Must NOT silently overwrite or show an error/warning notification; opens Paste modal with Turkish tabs and overwrite confirmation
    expect(mockEditViewState.onChange).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(mockToggleNotification).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('tab', { name: /Pano Geçmişi/i })).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: /JSON Aktarımı/i })).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: /üzerine yazmayı onayla/i })).toBeInTheDocument();
  });

  it('opens Paste modal without an error notification when Paste Latest requires choosing between multiple compatible Component Slots', async () => {
    const user = userEvent.setup();

    const highlightClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-highlight-latest',
      copiedAt: '2026-12-03T12:35:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::comparison.comparison',
      sourceSlot: 'primaryHighlights',
      sourceSlotKind: 'repeatable',
      sourceLocale: 'en',
      componentUid: 'elements.highlight',
      previewLabel: 'Latest Highlight',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { label: 'Latest Highlight', metric: 42 },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([highlightClip]),
    );

    setupEditViewContext({
      customContentType: {
        uid: 'api::comparison.comparison',
        mainField: 'title',
        attributes: {
          title: { type: 'string' },
          primaryHighlights: {
            type: 'component',
            component: 'elements.highlight',
            repeatable: true,
            max: 3,
          },
          secondaryHighlights: {
            type: 'component',
            component: 'elements.highlight',
            repeatable: true,
            max: 5,
          },
        },
      },
      modifiedData: {
        id: 71,
        title: 'Comparison',
        primaryHighlights: [],
        secondaryHighlights: [],
      },
    });

    renderPanel('en');

    await user.click(screen.getByRole('button', { name: /Paste Latest/i }));

    expect(mockEditViewState.onChange).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(mockToggleNotification).not.toHaveBeenCalled();
    expect(within(dialog).getByLabelText(/Target Component Slot/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^Paste Component$/i })).toBeDisabled();
  });

  it('makes zero HTTP calls on Edit View load, lazily loads GET /component-copier/config once on user interaction, enforces custom maxHistoryItems for JSON Import & Copy, and maintains Glossary-compliant en/tr translation parity', async () => {
    // 1. Glossary compliance & 100% en/tr key parity
    expect(Object.keys(trMessages).sort()).toEqual(Object.keys(enMessages).sort());
    const avoidedTerms = [
      /\bpayload\b/i,
      /\bcopied block\b/i,
      /\bsnippet\b/i,
      /\borigin page\b/i,
      /\bdestination page\b/i,
      /\bsource record\b/i,
      /\btarget record\b/i,
      /\bfield container\b/i,
      /\bcomponent field\b/i,
      /\bclipboard stack\b/i,
      /\bforeign key\b/i,
      /\bdrop target\b/i,
      /\binsert mode\b/i,
      /\bschema error\b/i,
      /\bversion mismatch\b/i,
    ];
    for (const [key, value] of Object.entries(enMessages)) {
      for (const pattern of avoidedTerms) {
        expect(value, `v4 en.json key "${key}" matched avoided Glossary term ${pattern}`).not.toMatch(
          pattern,
        );
      }
    }

    // 2. Zero idle calls on Edit View mount
    const user = userEvent.setup();
    mockFetchClient.get.mockResolvedValue({ data: { maxHistoryItems: 3 } });

    const seeded: ClipboardItemV1[] = [1, 2, 3, 4].map((idx) => ({
      schemaVersion: 1,
      clipId: `clip-seed-${idx}`,
      copiedAt: `2026-12-03T10:0${idx}:00.000Z`,
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: `Seeded Hero ${idx}`,
      counts: { nested: 0, media: 0, relations: 0 },
      data: { heading: `Seeded Hero ${idx}` },
      externalRefs: [],
    }));
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify(seeded),
    );

    setupEditViewContext({
      modifiedData: {
        id: 100,
        shortName: 'Config Page',
        contentSections: [{ id: 1, __component: 'sections.hero', heading: 'Live Hero' }],
      },
    });

    renderPanel('en');
    expect(mockFetchClient.get).not.toHaveBeenCalled();
    expect(mockFetchClient.post).not.toHaveBeenCalled();

    // 3. Opening Paste modal lazily fetches /component-copier/config once and trims history to 3
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    await waitFor(() => {
      expect(mockFetchClient.get).toHaveBeenCalledTimes(1);
      expect(mockFetchClient.get).toHaveBeenCalledWith('/component-copier/config');
    });

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText(/Clipboard History \(3 \/ 3\)/i)).toBeInTheDocument();
    });
    expect(within(dialog).queryByText('Seeded Hero 4')).not.toBeInTheDocument();

    // 4. JSON Import respects custom maxHistoryItems = 3 (evicts oldest FIFO)
    await user.click(within(dialog).getByRole('tab', { name: /JSON Exchange/i }));
    const importedClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-imported-5',
      copiedAt: '2026-12-03T11:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Imported Hero 5',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { heading: 'Imported Hero 5' },
      externalRefs: [],
    };
    const importTextarea = within(dialog).getByLabelText(/Import Clipboard Item JSON/i);
    await user.click(importTextarea);
    await user.paste(JSON.stringify(importedClip));
    await user.click(within(dialog).getByRole('button', { name: /Import JSON/i }));

    await waitFor(() => {
      expect(within(dialog).getByText(/Clipboard History \(3 \/ 3\)/i)).toBeInTheDocument();
    });
    const afterImport = JSON.parse(
      window.localStorage.getItem('strapi-plugin-component-copier:history:v1') ?? '[]',
    ) as ClipboardItemV1[];
    expect(afterImport.map((c) => c.clipId)).toEqual([
      'clip-imported-5',
      'clip-seed-1',
      'clip-seed-2',
    ]);

    // 5. Closing and opening Copy modal does NOT re-fetch /config (once per session) and Copy honors maxHistoryItems = 3
    await user.click(within(dialog).getByRole('button', { name: /^Close$/i }));
    mockFetchClient.post.mockResolvedValueOnce({
      data: {
        item: {
          ...importedClip,
          clipId: 'clip-copied-6',
          previewLabel: 'Copied Hero 6',
        },
        warnings: [],
        maxHistoryItems: 3,
      },
    });
    await user.click(screen.getByRole('button', { name: /Copy Component/i }));
    const copyDialog = await screen.findByRole('dialog');
    await user.click(within(copyDialog).getByRole('button', { name: /^Copy$/i }));

    await waitFor(() => {
      const afterCopy = JSON.parse(
        window.localStorage.getItem('strapi-plugin-component-copier:history:v1') ?? '[]',
      ) as ClipboardItemV1[];
      expect(afterCopy.map((c) => c.clipId)).toEqual([
        'clip-copied-6',
        'clip-imported-5',
        'clip-seed-1',
      ]);
    });
    expect(mockFetchClient.get).toHaveBeenCalledTimes(1);
  });
});
