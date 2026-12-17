// @vitest-environment jsdom
import * as React from 'react';
import { DesignSystemProvider } from '@strapi/design-system';
import { cleanup, act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntlProvider } from 'react-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLIPBOARD_STORAGE_KEY,
  serializeClipboardItem,
  type ClipboardItemV1,
} from '@strapi-plugin-component-copier/core';
import { SAMPLE_BLOCKS, V5_COMPONENTS, V5_CONTENT_TYPES } from './fixtures/strapi-v5-schema';

// ---- Boundary mocks for @strapi/strapi/admin ----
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

interface MockRBACState {
  canCreate: boolean;
  canUpdate: boolean;
  canRead: boolean;
  canDelete: boolean;
  canPublish: boolean;
  isLoading: boolean;
}

const mockPost = vi.fn();
const mockGet = vi.fn();
const mockToggleNotification = vi.fn();
const mockUseFormSelectorResults: unknown[] = [];

let currentFormState: MockFormState;
let currentCMContext: MockCMContext;
let currentRBACState: MockRBACState;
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
    const selected = selector(currentFormState);
    mockUseFormSelectorResults.push(selected);
    return selected;
  },
  unstable_useContentManagerContext: () => currentCMContext,
  useDocumentRBAC: (_consumerName: string, selector: (state: MockRBACState) => unknown) =>
    selector(currentRBACState),
  useFetchClient: () => ({
    post: mockPost,
    get: mockGet,
    put: vi.fn(),
    del: vi.fn(),
  }),
  useNotification: () => ({
    toggleNotification: mockToggleNotification,
  }),
}));

import adminPlugin from '../admin/src';
import { ComponentCopierPanel } from '../admin/src/components/ComponentCopierPanel';
import { useComponentCopier } from '../admin/src/hooks/useComponentCopier';
import enTranslations from '../admin/src/translations/en.json';
import trTranslations from '../admin/src/translations/tr.json';

function prefixTranslations(dict: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(dict).map(([key, value]) => [`component-copier.${key}`, value]),
  );
}

function makeClip(overrides: Partial<ClipboardItemV1> = {}): ClipboardItemV1 {
  return {
    schemaVersion: 1,
    clipId: overrides.clipId ?? 'clip-hero-1',
    copiedAt: overrides.copiedAt ?? '2026-12-03T10:00:00.000Z',
    strapiMajor: 5,
    sourceOrigin: overrides.sourceOrigin ?? window.location.origin,
    sourceModelUid: overrides.sourceModelUid ?? 'api::page.page',
    sourceSlot: overrides.sourceSlot ?? 'sections',
    sourceSlotKind: overrides.sourceSlotKind ?? 'dynamiczone',
    sourceLocale: overrides.sourceLocale !== undefined ? overrides.sourceLocale : 'en',
    sourceStatus: overrides.sourceStatus ?? 'draft',
    componentUid: overrides.componentUid ?? 'sections.hero',
    previewLabel: overrides.previewLabel ?? 'Launch Hero',
    counts: overrides.counts ?? { nested: 2, media: 0, relations: 0 },
    data: overrides.data ?? {
      title: 'Launch Hero',
      bodyBlocks: SAMPLE_BLOCKS,
      enabled: true,
      themeJson: { accent: '#4945ff' },
      primaryCta: {
        label: 'Get Started',
        href: '/signup',
        variant: 'primary',
      },
      highlights: [
        {
          title: 'Fast',
          description: 'Instant copy',
          order: 1,
          cta: { label: 'Read', href: '/read', variant: 'secondary' },
        },
        {
          title: 'Safe',
          description: 'No DB id collisions',
          order: 2,
          cta: null,
        },
      ],
      cover: null,
      featuredArticles: [],
    },
    externalRefs: overrides.externalRefs ?? [],
  };
}

function seedHistory(items: ClipboardItemV1[]) {
  window.localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(items));
}

function setupEditViewState(
  overrides: {
    model?: string;
    documentId?: string;
    activeTab?: 'draft' | 'published' | null;
    isCreatingEntry?: boolean;
    isSingleType?: boolean;
    modified?: boolean;
    disabled?: boolean;
    canCreate?: boolean;
    canUpdate?: boolean;
    isLoadingRBAC?: boolean;
    hasDraftAndPublish?: boolean;
    values?: Record<string, unknown>;
    initialValues?: Record<string, unknown>;
    contentType?: Record<string, unknown>;
    components?: Record<string, unknown>;
  } = {},
) {
  const model = overrides.model ?? 'api::page.page';
  const values: Record<string, unknown> = structuredClone(
    overrides.values ?? {
      title: 'Landing Page',
      locale: 'en',
      metadata: null,
      highlights: [],
      secondaryHighlights: [],
      sections: [],
    },
  );
  const initialValues: Record<string, unknown> = structuredClone(
    overrides.initialValues ?? values,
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
    initialValues,
    modified: overrides.modified ?? false,
    disabled: overrides.disabled ?? overrides.activeTab === 'published',
    getValues: () => currentFormState.values,
    onChange: onChangeSpy,
    addFieldRow: addFieldRowSpy,
  };

  currentRBACState = {
    canCreate: overrides.canCreate ?? true,
    canUpdate: overrides.canUpdate ?? true,
    canRead: true,
    canDelete: true,
    canPublish: true,
    isLoading: overrides.isLoadingRBAC ?? false,
  };

  const contentType =
    overrides.contentType ?? (V5_CONTENT_TYPES[model] as unknown as Record<string, unknown>);

  currentCMContext = {
    model,
    slug: model,
    collectionType: overrides.isSingleType ? 'single-types' : 'collection-types',
    id: overrides.isCreatingEntry ? undefined : (overrides.documentId ?? 'page-doc-1'),
    isCreatingEntry: overrides.isCreatingEntry ?? false,
    isSingleType: overrides.isSingleType ?? false,
    hasDraftAndPublish: overrides.hasDraftAndPublish ?? true,
    isLoading: false,
    contentType,
    components: (overrides.components ?? V5_COMPONENTS) as Record<string, unknown>,
  };

  return { onChangeSpy, addFieldRowSpy };
}

function PanelHost(props: {
  activeTab?: 'draft' | 'published' | null;
  collectionType?: string;
  documentId?: string;
  model?: string;
  document?: Record<string, unknown>;
}) {
  const panel = ComponentCopierPanel({
    activeTab: props.activeTab ?? 'draft',
    collectionType: props.collectionType ?? 'collection-types',
    documentId: props.documentId,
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
    model?: string;
    document?: Record<string, unknown>;
  } = {},
) {
  const locale = options.locale ?? 'en';
  const messages = prefixTranslations(locale === 'tr' ? trTranslations : enTranslations);

  return render(
    <IntlProvider locale={locale} messages={messages}>
      <DesignSystemProvider>
        <PanelHost
          activeTab={options.activeTab}
          documentId={options.documentId}
          model={options.model}
          document={options.document}
        />
      </DesignSystemProvider>
    </IntlProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  mockPost.mockReset();
  mockGet.mockReset();
  mockToggleNotification.mockReset();
  mockUseFormSelectorResults.length = 0;
  formListeners = new Set();
});

afterEach(() => {
  cleanup();
});

describe('Strapi v5 admin Edit View — registration & Variant A side panel (Seam 3)', () => {
  it('registers plugin via official contentManager.apis.addEditViewSidePanel and loads en + tr translations', async () => {
    const registerPlugin = vi.fn();
    const addEditViewSidePanel = vi.fn();
    const fakeApp = {
      registerPlugin,
      getPlugin: (name: string) =>
        name === 'content-manager' ? { apis: { addEditViewSidePanel } } : undefined,
    };

    adminPlugin.register(fakeApp as never);
    expect(registerPlugin).toHaveBeenCalledWith(expect.objectContaining({ id: 'component-copier' }));

    adminPlugin.bootstrap(fakeApp as never);
    expect(addEditViewSidePanel).toHaveBeenCalledTimes(1);
    const registeredPanels = addEditViewSidePanel.mock.calls[0]?.[0];
    expect(Array.isArray(registeredPanels)).toBe(true);
    expect(registeredPanels).toHaveLength(1);
    expect(typeof registeredPanels[0]).toBe('function');

    const trads = await adminPlugin.registerTrads({ locales: ['en', 'tr', 'fr'] });
    expect(trads).toHaveLength(3);
    expect(trads.find((t) => t.locale === 'en')?.data['component-copier.panel.title']).toBe(
      'Component Copier',
    );
    expect(trads.find((t) => t.locale === 'tr')?.data['component-copier.panel.title']).toBe(
      'Bileşen Kopyalayıcı',
    );
    expect(trads.find((t) => t.locale === 'fr')?.data).toEqual({});
  });

  it('mounts Variant A panel with zero idle API requests, narrow useForm selectors, disables Copy on isCreatingEntry, and keeps Paste enabled', () => {
    setupEditViewState({ isCreatingEntry: true });

    renderPanel({ documentId: undefined });

    expect(screen.getByRole('heading', { name: /Component Copier/i })).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockGet).not.toHaveBeenCalled();

    // Narrow selectors: never subscribes directly to the full state.values object on idle sidebar render
    expect(mockUseFormSelectorResults).not.toContain(currentFormState.values);

    const copyBtn = screen.getByRole('button', { name: /Copy Component/i });
    const pasteBtn = screen.getByRole('button', { name: /Paste \/ Clipboard/i });
    expect(copyBtn).toBeDisabled();
    expect(pasteBtn).toBeEnabled();
  });

  it('renders localized Turkish UI when locale is tr', () => {
    setupEditViewState({ isCreatingEntry: false });
    renderPanel({ locale: 'tr', documentId: 'page-tr-1' });

    expect(screen.getByRole('heading', { name: /Bileşen Kopyalayıcı/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bileşen Kopyala/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Yapıştır \/ Pano/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Son Kopyalananı Yapıştır/i })).toBeDisabled();
  });

  it('opens Copy modal with dirty-form warning, filters slots, sends active published status to POST /component-copier/copy, and persists Clipboard History', async () => {
    const user = userEvent.setup();
    setupEditViewState({
      documentId: 'page-doc-pub',
      modified: true,
      values: {
        title: 'Landing Page',
        locale: 'en',
        metadata: { id: 1, metaTitle: 'Page SEO' },
        highlights: [{ id: 2, title: 'Highlight Alpha', order: 1 }],
        secondaryHighlights: [],
        sections: [
          {
            id: 3,
            __component: 'sections.hero',
            __temp_key__: 'a0',
            title: 'Hero Banner',
            highlights: [{ id: 4, title: 'Nested Highlight' }],
          },
          {
            id: 5,
            __component: 'sections.faq',
            __temp_key__: 'a1',
            heading: 'Common Questions',
          },
        ],
      },
    });

    const returnedClip = makeClip({
      clipId: 'clip-from-server',
      sourceStatus: 'published',
      previewLabel: 'Hero Banner',
    });
    mockPost.mockResolvedValueOnce({ data: { item: returnedClip, warnings: [] } });

    renderPanel({ activeTab: 'published', documentId: 'page-doc-pub' });

    await user.click(screen.getByRole('button', { name: /Copy Component/i }));

    // Dirty-form warning visible before copying persisted data
    expect(screen.getByText(/Unsaved edits detected/i)).toBeInTheDocument();

    // All populated slots listed (Single, Repeatable, Dynamic Zone)
    expect(screen.getByText('Page SEO')).toBeInTheDocument();
    expect(screen.getByText('Highlight Alpha')).toBeInTheDocument();
    expect(screen.getByText('Hero Banner')).toBeInTheDocument();
    expect(screen.getByText('Common Questions')).toBeInTheDocument();

    // Search filters list
    const searchInput = screen.getByPlaceholderText(/Search by component UID/i);
    await user.type(searchInput, 'sections.hero');
    expect(screen.getByText('Hero Banner')).toBeInTheDocument();
    expect(screen.queryByText('Common Questions')).not.toBeInTheDocument();

    // Trigger Copy
    await user.click(screen.getByRole('button', { name: /Copy sections #1 sections\.hero/i }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/component-copier/copy', {
        modelUid: 'api::page.page',
        documentId: 'page-doc-pub',
        slotName: 'sections',
        slotKind: 'dynamiczone',
        index: 0,
        componentUid: 'sections.hero',
        locale: 'en',
        status: 'published',
        sourceOrigin: window.location.origin,
      });
    });

    // Persisted in localStorage Clipboard History & notification sent with plain string
    const stored = JSON.parse(
      window.localStorage.getItem(CLIPBOARD_STORAGE_KEY) ?? '[]',
    ) as ClipboardItemV1[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.clipId).toBe('clip-from-server');
    expect(mockToggleNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'success',
        message: expect.stringContaining('sections.hero'),
      }),
    );
  });

  it('pastes into Dynamic Zone with Paste Placement (top, bottom, after index), stripped DB IDs, fresh fractional __temp_key__ keys, blocks, and nested components without auto-saving', async () => {
    const user = userEvent.setup();
    const { addFieldRowSpy } = setupEditViewState({
      isCreatingEntry: true, // Paste MUST work on new unsaved entries too!
      values: {
        title: 'New Entry',
        locale: 'en',
        metadata: null,
        highlights: [],
        secondaryHighlights: [],
        sections: [
          { __component: 'sections.faq', __temp_key__: 'a0', heading: 'First Block' },
          { __component: 'sections.faq', __temp_key__: 'a1', heading: 'Second Block' },
        ],
      },
    });

    const heroClip = makeClip({
      clipId: 'clip-dz-1',
      data: {
        id: 999, // even if an imported clip had stray DB id, mapper strips it
        documentId: 'stale-doc-id',
        title: 'Pasted Hero',
        bodyBlocks: SAMPLE_BLOCKS,
        enabled: null, // boolean null preserved
        themeJson: { mode: 'dark' },
        primaryCta: { id: 88, label: 'CTA', href: '/cta', variant: 'primary' },
        highlights: [
          { id: 101, title: 'Nested 1', order: 1, cta: { id: 201, label: 'L1', href: '/1', variant: 'primary' } },
          { id: 102, title: 'Nested 2', order: 2, cta: null },
        ],
        cover: null,
        featuredArticles: [],
      },
    });
    seedHistory([heroClip]);

    renderPanel({ documentId: undefined });

    // Paste Latest shortcut injects at bottom without server auto-save
    await user.click(screen.getByRole('button', { name: /Paste Latest/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(1);
    });

    const [slotName, insertedItem, insertedIndex] = addFieldRowSpy.mock.calls[0]!;
    expect(slotName).toBe('sections');
    expect(insertedIndex).toBe(2); // bottom
    expect(insertedItem['__component']).toBe('sections.hero');
    expect(insertedItem['id']).toBeUndefined();
    expect(insertedItem['documentId']).toBeUndefined();
    expect(typeof insertedItem['__temp_key__']).toBe('string');
    expect(insertedItem['__temp_key__']).not.toBe('a0');
    expect(insertedItem['__temp_key__']).not.toBe('a1');
    expect(insertedItem['bodyBlocks']).toEqual(SAMPLE_BLOCKS);
    expect(insertedItem['enabled']).toBeNull();
    expect(insertedItem['themeJson']).toEqual({ mode: 'dark' });
    expect(insertedItem['featuredArticles']).toEqual({ connect: [], disconnect: [] });

    const primaryCta = insertedItem['primaryCta'] as Record<string, unknown>;
    expect(primaryCta['id']).toBeUndefined();
    expect(primaryCta['label']).toBe('CTA');

    const nestedHighlights = insertedItem['highlights'] as Array<Record<string, unknown>>;
    expect(nestedHighlights).toHaveLength(2);
    expect(nestedHighlights[0]?.['id']).toBeUndefined();
    expect(typeof nestedHighlights[0]?.['__temp_key__']).toBe('string');
    expect(typeof nestedHighlights[1]?.['__temp_key__']).toBe('string');
    expect(nestedHighlights[0]?.['__temp_key__']).not.toBe(nestedHighlights[1]?.['__temp_key__']);
    expect((nestedHighlights[0]?.['cta'] as Record<string, unknown>)['id']).toBeUndefined();

    // Zero save/write requests sent to server
    expect(mockPost).not.toHaveBeenCalled();

    // Now test Paste modal placement: "top"
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const placementTrigger = screen.getByRole('combobox', { name: /Paste Placement/i });
    await user.click(placementTrigger);
    await user.click(screen.getByRole('option', { name: /At the top/i }));
    await user.click(screen.getByRole('button', { name: /Paste into Form/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(2);
    });
    expect(addFieldRowSpy.mock.calls[1]?.[2]).toBe(0); // inserted at top!

    // Now test Paste modal placement: "after" item index 1
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    await user.click(screen.getByRole('combobox', { name: /Paste Placement/i }));
    await user.click(screen.getByRole('option', { name: /After an existing item/i }));
    await user.click(screen.getByRole('combobox', { name: /Insert after item/i }));
    await user.click(screen.getByRole('option', { name: /#2 · First Block/i }));
    await user.click(screen.getByRole('button', { name: /Paste into Form/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(3);
    });
    expect(addFieldRowSpy.mock.calls[2]?.[2]).toBe(2); // inserted right after index 1 -> index 2!
  });

  it('requires explicit overwrite confirmation for populated Single Component slot and injects via onChange once confirmed', async () => {
    const user = userEvent.setup();
    const { onChangeSpy } = setupEditViewState({
      values: {
        title: 'Landing',
        locale: 'en',
        metadata: { id: 10, metaTitle: 'Existing SEO' },
        highlights: [],
        secondaryHighlights: [],
        sections: [],
      },
    });

    const seoClip = makeClip({
      clipId: 'clip-seo-1',
      sourceSlot: 'metadata',
      sourceSlotKind: 'single',
      componentUid: 'meta.seo',
      previewLabel: 'New SEO Title',
      data: {
        metaTitle: 'New SEO Title',
        metaDescription: 'Updated description',
        noIndex: false,
        robotsConfig: { index: true },
        shareImage: null,
      },
    });
    seedHistory([seoClip]);

    renderPanel({ documentId: 'page-doc-1' });

    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));

    // Paste button must be disabled until overwrite checkbox is checked
    const pasteActionBtn = screen.getByRole('button', { name: /Paste into Form/i });
    expect(pasteActionBtn).toBeDisabled();
    expect(screen.getByText(/already contains data/i)).toBeInTheDocument();

    const checkbox = screen.getByRole('checkbox', { name: /Confirm overwrite/i });
    await user.click(checkbox);
    expect(pasteActionBtn).toBeEnabled();

    await user.click(pasteActionBtn);

    await waitFor(() => {
      expect(onChangeSpy).toHaveBeenCalledWith('metadata', {
        metaTitle: 'New SEO Title',
        metaDescription: 'Updated description',
        noIndex: false,
        robotsConfig: { index: true },
        shareImage: null,
      });
    });
  });

  it('supports multi-slot selection for Repeatable Components and blocks slots that reached schema max limit', async () => {
    const user = userEvent.setup();
    const { addFieldRowSpy } = setupEditViewState({
      values: {
        title: 'Landing',
        locale: 'en',
        metadata: null,
        // highlights has max: 3 -> already at limit!
        highlights: [
          { __temp_key__: 'a0', title: 'H1' },
          { __temp_key__: 'a1', title: 'H2' },
          { __temp_key__: 'a2', title: 'H3' },
        ],
        // secondaryHighlights has no max -> compatible!
        secondaryHighlights: [{ __temp_key__: 'a0', title: 'S1' }],
        sections: [],
      },
    });

    const highlightClip = makeClip({
      clipId: 'clip-hl-1',
      sourceSlot: 'highlights',
      sourceSlotKind: 'repeatable',
      componentUid: 'elements.highlight',
      previewLabel: 'New Highlight',
      data: { title: 'New Highlight', description: 'Desc', order: 4, cta: null },
    });
    seedHistory([highlightClip]);

    renderPanel({ documentId: 'page-doc-1' });
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));

    // Only secondaryHighlights is usable so it auto-selects; highlights option is disabled (3/3)
    const slotTrigger = screen.getByRole('combobox', { name: /Target Component Slot/i });
    await user.click(slotTrigger);
    const highlightsOption = screen.getByRole('option', { name: /highlights \(repeatable · 3\/3\)/i });
    expect(highlightsOption).toHaveAttribute('data-disabled');
    const secondaryOption = screen.getByRole('option', { name: /secondaryHighlights/i });
    await user.click(secondaryOption);

    await user.click(screen.getByRole('button', { name: /Paste into Form/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(1);
    });
    expect(addFieldRowSpy.mock.calls[0]?.[0]).toBe('secondaryHighlights');
    expect(addFieldRowSpy.mock.calls[0]?.[1]).toMatchObject({
      title: 'New Highlight',
      description: 'Desc',
      order: 4,
    });
    expect(addFieldRowSpy.mock.calls[0]?.[1]?.['__component']).toBeUndefined();
  });

  it('handles JSON export & import, Clipboard History delete/clear, and surfaces Schema Drift non-blocking warnings', async () => {
    const user = userEvent.setup();
    const { addFieldRowSpy } = setupEditViewState();

    // Seed an item with Schema Drift (unknown field + wrong type on boolean)
    const driftedClip = makeClip({
      clipId: 'clip-drift-1',
      previewLabel: 'Drifted Hero',
      data: {
        title: 'Drifted Hero',
        legacyRemovedField: 'should-be-skipped',
        enabled: 'not-a-boolean',
        bodyBlocks: SAMPLE_BLOCKS,
      },
    });

    renderPanel({ documentId: 'page-doc-1' });
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));

    // Empty state shown initially
    expect(screen.getByText(/Clipboard History is empty/i)).toBeInTheDocument();

    // Switch to Import / Export JSON tab and import the drifted clip
    await user.click(screen.getByRole('tab', { name: /Import \/ Export JSON/i }));
    const importBox = screen.getByRole('textbox', { name: /Import Clipboard Item JSON/i });
    await user.click(importBox);
    await user.paste(serializeClipboardItem(driftedClip));
    await user.click(screen.getByRole('button', { name: /Import JSON/i }));

    // Back on Clipboard History tab with imported item selected
    expect(screen.getByText('Drifted Hero')).toBeInTheDocument();

    // Export JSON populates readonly export textarea
    await user.click(screen.getByRole('button', { name: /Export JSON/i }));
    const exportBox = screen.getByRole('textbox', { name: /Exported Clipboard Item JSON/i });
    expect((exportBox as HTMLTextAreaElement).value).toContain('clip-drift-1');

    // Switch back to Clipboard tab and paste — valid fields paste, drifted fields skipped with warning!
    await user.click(screen.getByRole('tab', { name: /Clipboard History/i }));
    await user.click(screen.getByRole('button', { name: /Paste into Form/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(1);
    });
    const injected = addFieldRowSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(injected['title']).toBe('Drifted Hero');
    expect(injected['bodyBlocks']).toEqual(SAMPLE_BLOCKS);
    expect(injected['legacyRemovedField']).toBeUndefined();
    expect(injected['enabled']).toBeUndefined();

    // Warning surfaced in notification and sidebar warning panel
    expect(mockToggleNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'warning' }),
    );
    expect(screen.getByText(/Completed with warnings/i)).toBeInTheDocument();
    expect(screen.getByText(/legacyRemovedField/i)).toBeInTheDocument();

    // Re-open modal and test Delete + Clear History
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const modal = screen.getByRole('dialog');
    await user.click(within(modal).getByRole('button', { name: /Delete Clipboard Item/i }));
    expect(screen.getByText(/Clipboard History is empty/i)).toBeInTheDocument();
  });

  it('enforces FIFO 10 Clipboard History eviction and Clear History, blocks incompatible Target Entries, and strips cross-origin External References', async () => {
    const user = userEvent.setup();

    // Seed 10 existing clips, then copy an 11th -> oldest evicted, length stays 10
    const existing10 = Array.from({ length: 10 }, (_, idx) =>
      makeClip({
        clipId: `clip-old-${idx + 1}`,
        previewLabel: `Old Clip ${idx + 1}`,
      }),
    );
    seedHistory(existing10);

    setupEditViewState({
      documentId: 'page-fifo',
      values: {
        title: 'FIFO Page',
        locale: 'en',
        metadata: null,
        highlights: [],
        secondaryHighlights: [],
        sections: [{ id: 1, __component: 'sections.hero', __temp_key__: 'a0', title: 'Brand New Hero' }],
      },
    });
    mockPost.mockResolvedValueOnce({
      data: {
        item: makeClip({ clipId: 'clip-11', previewLabel: 'Brand New Hero' }),
        warnings: [],
      },
    });

    renderPanel({ documentId: 'page-fifo' });
    await user.click(screen.getByRole('button', { name: /Copy Component/i }));
    await user.click(screen.getByRole('button', { name: /Copy sections #1 sections\.hero/i }));

    await waitFor(() => {
      const stored = JSON.parse(
        window.localStorage.getItem(CLIPBOARD_STORAGE_KEY) ?? '[]',
      ) as ClipboardItemV1[];
      expect(stored).toHaveLength(10);
      expect(stored[0]?.clipId).toBe('clip-11');
      expect(stored.some((c) => c.clipId === 'clip-old-10')).toBe(false);
    });

    // Clear History empties localStorage
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    await user.click(screen.getByRole('button', { name: /Clear History/i }));
    expect(screen.getByText(/Clipboard History is empty/i)).toBeInTheDocument();
    expect(window.localStorage.getItem(CLIPBOARD_STORAGE_KEY)).toBeNull();
    cleanup();

    // Incompatible Target Entry blocks Paste with clear message
    setupEditViewState({
      model: 'api::homepage.homepage',
      isSingleType: true,
      values: { siteTitle: 'Home', metadata: null, sections: [] },
    });
    seedHistory([
      makeClip({
        clipId: 'clip-faq-incompat',
        componentUid: 'sections.faq',
        previewLabel: 'Incompatible FAQ',
        data: { heading: 'FAQ', items: [] },
      }),
    ]);

    renderPanel({ model: 'api::homepage.homepage', documentId: 'home-1' });
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    expect(screen.getByText(/no Component Slot compatible with sections\.faq/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Paste into Form/i })).toBeDisabled();
    cleanup();

    // Cross-origin paste displays notice, strips External References, keeps scalars/blocks intact
    const { addFieldRowSpy } = setupEditViewState();
    seedHistory([
      makeClip({
        clipId: 'clip-cross-origin',
        sourceOrigin: 'https://staging.cms.example.com',
        previewLabel: 'Staging Hero',
        data: {
          title: 'Staging Hero',
          bodyBlocks: SAMPLE_BLOCKS,
          cover: null,
          featuredArticles: [],
        },
        externalRefs: [
          {
            kind: 'media',
            path: 'cover',
            multiple: false,
            ids: [77],
            metadata: [{ id: 77, name: 'hero.png', url: '/uploads/hero.png' }],
          },
          {
            kind: 'relation',
            path: 'featuredArticles',
            targetUid: 'api::article.article',
            relationType: 'oneToMany',
            isLocalizedTarget: true,
            items: [{ id: 5, documentId: 'art-5', mainField: 'Staging Article' }],
          },
        ],
      }),
    ]);

    renderPanel({ documentId: 'page-doc-1' });
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    expect(screen.getByText(/Cross-origin Clipboard Item/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Paste into Form/i }));

    await waitFor(() => {
      expect(addFieldRowSpy).toHaveBeenCalledTimes(1);
    });
    const injected = addFieldRowSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(injected['title']).toBe('Staging Hero');
    expect(injected['bodyBlocks']).toEqual(SAMPLE_BLOCKS);
    expect(injected['cover']).toBeNull();
    expect(injected['featuredArticles']).toEqual({ connect: [], disconnect: [] });
    expect(screen.getByText(/Cross-origin paste detected/i)).toBeInTheDocument();
  });

  it('keeps useComponentCopier completely decoupled from the Variant A modal shell', async () => {
    setupEditViewState({
      values: {
        title: 'Headless Test',
        locale: 'en',
        metadata: null,
        highlights: [],
        secondaryHighlights: [],
        sections: [],
      },
    });
    seedHistory([makeClip({ clipId: 'clip-headless-1', previewLabel: 'Headless Hero' })]);

    let latestHook!: ReturnType<typeof useComponentCopier>;
    function HeadlessDrawerShell() {
      const copier = useComponentCopier({
        panelProps: {
          activeTab: 'draft',
          collectionType: 'collection-types',
          documentId: 'page-headless',
          model: 'api::page.page',
        },
      });
      latestHook = copier;
      return (
        <aside data-testid="custom-drawer">
          <span>{copier.state.history.length}</span>
          <button type="button" onClick={() => void copier.pasteLatest()}>
            Drawer Paste
          </button>
        </aside>
      );
    }

    const user = userEvent.setup();
    render(
      <IntlProvider locale="en" messages={prefixTranslations(enTranslations)}>
        <HeadlessDrawerShell />
      </IntlProvider>,
    );

    expect(screen.getByTestId('custom-drawer')).toBeInTheDocument();
    expect(latestHook.state.history).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Drawer Paste' }));
    await waitFor(() => {
      expect(currentFormState.values['sections']).toHaveLength(1);
    });
  });

  it('opens Paste modal with latest clip selected and zero error notifications when Paste Latest requires overwrite confirmation or target Component Slot choice', async () => {
    const user = userEvent.setup();

    // 1. Overwrite confirmation required -> opens Paste modal with latest clip selected and no error notification
    const { onChangeSpy } = setupEditViewState({
      values: {
        title: 'Landing',
        locale: 'en',
        metadata: { id: 10, metaTitle: 'Existing SEO' },
        highlights: [],
        secondaryHighlights: [],
        sections: [],
      },
    });

    const latestSeoClip = makeClip({
      clipId: 'clip-seo-latest',
      copiedAt: '2026-12-03T12:10:00.000Z',
      sourceSlot: 'metadata',
      sourceSlotKind: 'single',
      componentUid: 'meta.seo',
      previewLabel: 'Latest SEO Title',
      data: { metaTitle: 'Latest SEO Title' },
    });
    const olderSeoClip = makeClip({
      ...latestSeoClip,
      clipId: 'clip-seo-older',
      copiedAt: '2026-12-03T11:00:00.000Z',
      previewLabel: 'Older SEO Title',
      data: { metaTitle: 'Older SEO Title' },
    });
    seedHistory([latestSeoClip, olderSeoClip]);

    renderPanel({ documentId: 'page-doc-1' });

    // Select the older clip in the modal, close it, then trigger Paste Latest
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const initialDialog = await screen.findByRole('dialog');
    await user.click(within(initialDialog).getByText('Older SEO Title'));
    await user.click(within(initialDialog).getByRole('button', { name: /^Close$/i }));

    await user.click(screen.getByRole('button', { name: /Paste Latest/i }));

    const overwriteDialog = await screen.findByRole('dialog');
    expect(onChangeSpy).not.toHaveBeenCalled();
    expect(mockToggleNotification).not.toHaveBeenCalled();
    expect(within(overwriteDialog).getByRole('checkbox', { name: /Confirm overwrite/i })).toBeInTheDocument();
    expect(within(overwriteDialog).getByRole('button', { name: /Paste into Form/i })).toBeDisabled();
    // Should open with the latest clip selected, not the previously selected older clip
    expect(
      within(overwriteDialog).getByRole('button', { name: /Latest SEO Title/i }),
    ).toHaveAttribute('aria-pressed', 'true');

    // 2. Multiple compatible Component Slots -> opens Paste modal with slot selector and no error notification
    cleanup();
    vi.clearAllMocks();
    const { addFieldRowSpy } = setupEditViewState({
      values: {
        title: 'Landing',
        locale: 'en',
        metadata: null,
        highlights: [],
        secondaryHighlights: [],
        sections: [],
      },
    });

    const highlightClip = makeClip({
      clipId: 'clip-highlight-latest',
      copiedAt: '2026-12-03T12:20:00.000Z',
      sourceSlot: 'highlights',
      sourceSlotKind: 'repeatable',
      componentUid: 'elements.highlight',
      previewLabel: 'Latest Highlight',
      data: { title: 'Latest Highlight', description: 'Desc', order: 1, cta: null },
    });
    seedHistory([highlightClip]);

    renderPanel({ documentId: 'page-doc-1' });
    await user.click(screen.getByRole('button', { name: /Paste Latest/i }));

    const slotDialog = await screen.findByRole('dialog');
    expect(addFieldRowSpy).not.toHaveBeenCalled();
    expect(mockToggleNotification).not.toHaveBeenCalled();
    expect(within(slotDialog).getByRole('combobox', { name: /Target Component Slot/i })).toBeInTheDocument();
    expect(within(slotDialog).getByRole('button', { name: /Paste into Form/i })).toBeDisabled();
  });

  it('makes zero HTTP calls on Edit View load, lazily loads GET /component-copier/config once on user interaction, enforces custom maxHistoryItems for JSON Import & Copy, and maintains Glossary-compliant en/tr translation parity', async () => {
    // 1. Glossary compliance & 100% en/tr key parity
    expect(Object.keys(trTranslations).sort()).toEqual(Object.keys(enTranslations).sort());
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
    for (const [key, value] of Object.entries(enTranslations)) {
      for (const pattern of avoidedTerms) {
        expect(value, `v5 en.json key "${key}" matched avoided Glossary term ${pattern}`).not.toMatch(
          pattern,
        );
      }
    }

    // 2. Zero idle calls on Edit View mount
    const user = userEvent.setup();
    mockGet.mockResolvedValue({ data: { maxHistoryItems: 3 } });

    setupEditViewState({
      documentId: 'page-cfg-v5',
      values: {
        title: 'Config Page',
        locale: 'en',
        sections: [{ __component: 'sections.hero', __temp_key__: 'a0', title: 'Live Hero' }],
      },
    });
    seedHistory([
      makeClip({ clipId: 'clip-v5-1', previewLabel: 'Hero 1' }),
      makeClip({ clipId: 'clip-v5-2', previewLabel: 'Hero 2' }),
      makeClip({ clipId: 'clip-v5-3', previewLabel: 'Hero 3' }),
      makeClip({ clipId: 'clip-v5-4', previewLabel: 'Hero 4' }),
    ]);

    renderPanel({ documentId: 'page-cfg-v5', activeTab: 'draft' });
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockPost).not.toHaveBeenCalled();

    // 3. Opening Paste modal lazily fetches /component-copier/config once and trims history to 3
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockGet).toHaveBeenCalledWith('/component-copier/config');
    });

    await waitFor(() => {
      const stored = JSON.parse(
        window.localStorage.getItem(CLIPBOARD_STORAGE_KEY) ?? '[]',
      ) as ClipboardItemV1[];
      expect(stored.map((c) => c.clipId)).toEqual(['clip-v5-1', 'clip-v5-2', 'clip-v5-3']);
    });

    // 4. JSON Import respects custom maxHistoryItems = 3 (evicts oldest FIFO)
    await user.click(screen.getByRole('tab', { name: /Import \/ Export JSON/i }));
    const importedClip = makeClip({ clipId: 'clip-v5-5', previewLabel: 'Imported 5' });
    const textarea = screen.getByLabelText(/Import Clipboard Item JSON/i);
    await user.click(textarea);
    await user.paste(serializeClipboardItem(importedClip));
    await user.click(screen.getByRole('button', { name: /Import JSON/i }));

    await waitFor(() => {
      const stored = JSON.parse(
        window.localStorage.getItem(CLIPBOARD_STORAGE_KEY) ?? '[]',
      ) as ClipboardItemV1[];
      expect(stored.map((c) => c.clipId)).toEqual(['clip-v5-5', 'clip-v5-1', 'clip-v5-2']);
    });

    // 5. Closing and opening Copy modal does NOT re-fetch /config (once per session) and Copy honors maxHistoryItems = 3
    await user.click(screen.getByRole('button', { name: /^Close$/i }));
    mockPost.mockResolvedValueOnce({
      data: {
        item: makeClip({ clipId: 'clip-v5-6', previewLabel: 'Copied 6' }),
        warnings: [],
        maxHistoryItems: 3,
      },
    });
    await user.click(screen.getByRole('button', { name: /Copy Component/i }));
    await user.click(screen.getByRole('button', { name: /Copy sections #1 sections\.hero/i }));

    await waitFor(() => {
      const stored = JSON.parse(
        window.localStorage.getItem(CLIPBOARD_STORAGE_KEY) ?? '[]',
      ) as ClipboardItemV1[];
      expect(stored.map((c) => c.clipId)).toEqual(['clip-v5-6', 'clip-v5-5', 'clip-v5-1']);
    });
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('reloads Clipboard History only on storage events for the clipboard key or a full storage clear', () => {
    setupEditViewState();
    seedHistory([makeClip({ clipId: 'clip-initial', previewLabel: 'Initial Hero' })]);

    renderPanel({ documentId: 'page-doc-1' });
    expect(screen.getByText(/1 item in clipboard/i)).toBeInTheDocument();

    // 1. Unrelated storage event must NOT reload Clipboard History from localStorage
    seedHistory([
      makeClip({ clipId: 'clip-initial', previewLabel: 'Initial Hero' }),
      makeClip({ clipId: 'clip-tab-b', previewLabel: 'Synced Hero' }),
    ]);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'STRAPI_THEME' }));
    });
    expect(screen.getByText(/1 item in clipboard/i)).toBeInTheDocument();

    // 2. Clipboard storage key event reloads Clipboard History
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: CLIPBOARD_STORAGE_KEY }));
    });
    expect(screen.getByText(/2 items in clipboard/i)).toBeInTheDocument();

    // 3. Full storage clear (key === null) reloads Clipboard History
    window.localStorage.clear();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    expect(screen.getByText(/Empty clipboard/i)).toBeInTheDocument();
  });

  it('disables Paste Latest and Paste modal action on the Published tab with en/tr reason, keeps Copy/History/JSON export working, and blocks programmatic paste', async () => {
    const user = userEvent.setup();
    const { onChangeSpy, addFieldRowSpy } = setupEditViewState({
      activeTab: 'published',
      disabled: true,
      values: {
        title: 'Published Page',
        locale: 'en',
        sections: [{ __component: 'sections.hero', __temp_key__: 'a0', title: 'Live Hero' }],
      },
    });
    seedHistory([makeClip({ clipId: 'clip-pub-1', previewLabel: 'Hero to Paste' })]);

    // 1. English UI on Published tab
    const { unmount } = renderPanel({
      locale: 'en',
      activeTab: 'published',
      documentId: 'page-doc-1',
    });

    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    expect(screen.getByText(/Published tab/i)).toBeInTheDocument();

    // Copy remains enabled and works
    const copyBtn = screen.getByRole('button', { name: /Copy Component/i });
    expect(copyBtn).toBeEnabled();

    // Clipboard History browsing & JSON export remain available, while Paste into Form is disabled
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Hero to Paste')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Paste into Form/i })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: /Export JSON/i }));
    expect(
      (within(dialog).getByLabelText(/Exported Clipboard Item JSON/i) as HTMLTextAreaElement).value,
    ).toContain('clip-pub-1');
    unmount();

    // 2. Turkish reason on Published tab
    const trView = renderPanel({
      locale: 'tr',
      activeTab: 'published',
      documentId: 'page-doc-1',
    });
    expect(screen.getByText(/Yayınlanan sekmesinde yapıştırma kullanılamaz/i)).toBeInTheDocument();
    trView.unmount();

    // 3. Programmatic paste() and pasteLatest() cannot mutate form state on Published tab
    let latestHook!: ReturnType<typeof useComponentCopier>;
    function HeadlessProbe() {
      latestHook = useComponentCopier({
        panelProps: {
          activeTab: 'published',
          collectionType: 'collection-types',
          documentId: 'page-doc-1',
          model: 'api::page.page',
        },
      });
      return null;
    }
    render(
      <IntlProvider locale="en" messages={prefixTranslations(enTranslations)}>
        <HeadlessProbe />
      </IntlProvider>,
    );

    const pasteRes = await act(async () => latestHook.paste({ slotName: 'sections' }));
    const pasteLatestRes = await act(async () => latestHook.pasteLatest());
    expect(pasteRes.ok).toBe(false);
    expect(pasteLatestRes.ok).toBe(false);
    expect(onChangeSpy).not.toHaveBeenCalled();
    expect(addFieldRowSpy).not.toHaveBeenCalled();
    expect(currentFormState.values['sections']).toHaveLength(1);
  });

  it('enforces Document RBAC (canUpdate / canCreate) for existing vs new unsaved entries and form-disabled state', async () => {
    const user = userEvent.setup();
    seedHistory([makeClip({ clipId: 'clip-rbac-1', previewLabel: 'RBAC Hero' })]);

    // 1. Existing Target Entry with canUpdate = false (even if canCreate = true): Paste disabled, Copy & History work
    const readOnlySpies = setupEditViewState({
      activeTab: 'draft',
      canCreate: true,
      canUpdate: false,
      values: {
        title: 'Locked Page',
        locale: 'en',
        sections: [{ __component: 'sections.hero', __temp_key__: 'a0', title: 'Existing' }],
      },
    });

    const view1 = renderPanel({ locale: 'en', activeTab: 'draft', documentId: 'page-doc-1' });
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Copy Component/i })).toBeEnabled();
    expect(screen.getByText(/do not have permission to edit/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog1 = await screen.findByRole('dialog');
    expect(within(dialog1).getByText('RBAC Hero')).toBeInTheDocument();
    expect(within(dialog1).getByRole('button', { name: /Paste into Form/i })).toBeDisabled();
    view1.unmount();

    // Turkish permission reason
    const view1Tr = renderPanel({ locale: 'tr', activeTab: 'draft', documentId: 'page-doc-1' });
    expect(screen.getByText(/düzenleme yetkiniz olmadığı için yapıştırma kullanılamaz/i)).toBeInTheDocument();
    view1Tr.unmount();

    // Programmatic paste blocked when canUpdate = false
    let hookRef!: ReturnType<typeof useComponentCopier>;
    function Probe({ documentId }: { documentId?: string }) {
      hookRef = useComponentCopier({
        panelProps: {
          activeTab: 'draft',
          collectionType: 'collection-types',
          documentId,
          model: 'api::page.page',
        },
      });
      return null;
    }
    const probe1 = render(
      <IntlProvider locale="en" messages={prefixTranslations(enTranslations)}>
        <Probe documentId="page-doc-1" />
      </IntlProvider>,
    );
    const blocked = await act(async () => hookRef.pasteLatest());
    expect(blocked.ok).toBe(false);
    expect(readOnlySpies.addFieldRowSpy).not.toHaveBeenCalled();
    probe1.unmount();

    // 2. New, unsaved entry with canCreate = true, canUpdate = false: Paste IS allowed
    // (Also covers real Strapi v5 where cmContext.isCreatingEntry is false when id is undefined)
    const createSpies = setupEditViewState({
      activeTab: 'draft',
      isCreatingEntry: false,
      canCreate: true,
      canUpdate: false,
      values: { title: '', locale: 'en', sections: [] },
    });
    currentCMContext.id = undefined;

    const view2 = renderPanel({ locale: 'en', activeTab: 'draft', documentId: undefined });
    expect(screen.queryByText(/do not have permission to edit/i)).not.toBeInTheDocument();
    const pasteLatestBtn = screen.getByRole('button', { name: /Paste Latest/i });
    expect(pasteLatestBtn).toBeEnabled();

    await user.click(pasteLatestBtn);
    await waitFor(() => {
      expect(createSpies.addFieldRowSpy).toHaveBeenCalledTimes(1);
    });
    view2.unmount();

    // 3. New, unsaved entry with canCreate = false, canUpdate = false: Paste disabled
    setupEditViewState({
      activeTab: 'draft',
      isCreatingEntry: true,
      canCreate: false,
      canUpdate: false,
      values: { title: '', locale: 'en', sections: [] },
    });
    const view3 = renderPanel({ locale: 'en', activeTab: 'draft', documentId: undefined });
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    expect(screen.getByText(/do not have permission to edit/i)).toBeInTheDocument();
    view3.unmount();

    // 4. Form disabled on Draft tab even with canUpdate = true: Paste disabled with read-only reason
    setupEditViewState({
      activeTab: 'draft',
      disabled: true,
      canCreate: true,
      canUpdate: true,
    });
    const view4 = renderPanel({ locale: 'en', activeTab: 'draft', documentId: 'page-doc-1' });
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    expect(screen.getByText(/while this form is read-only/i)).toBeInTheDocument();
    view4.unmount();

    // 5. Permissions still loading blocks Paste even if canUpdate/canCreate are true
    setupEditViewState({
      activeTab: 'draft',
      canCreate: true,
      canUpdate: true,
      isLoadingRBAC: true,
    });
    const viewLoading = renderPanel({ locale: 'en', activeTab: 'draft', documentId: 'page-doc-1' });
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    viewLoading.unmount();

    // 6. Single type: not-yet-created checks canCreate; existing (document.documentId set) checks canUpdate
    setupEditViewState({
      activeTab: 'draft',
      isSingleType: true,
      canCreate: true,
      canUpdate: false,
      values: { title: '', locale: 'en', sections: [] },
    });
    currentCMContext.id = undefined;
    const viewSingleNew = renderPanel({
      locale: 'en',
      activeTab: 'draft',
      documentId: undefined,
      document: undefined,
    });
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeEnabled();
    viewSingleNew.unmount();

    const viewSingleExisting = renderPanel({
      locale: 'en',
      activeTab: 'draft',
      documentId: undefined,
      document: { documentId: 'single-doc-1', locale: 'en' },
    });
    expect(screen.getByRole('button', { name: /Paste Latest/i })).toBeDisabled();
    viewSingleExisting.unmount();
  });

  it('shows compatibility badges for every Clipboard History item and a non-blocking pre-paste Schema Drift notice that updates on clip and slot selection', async () => {
    const user = userEvent.setup();

    const driftedHero = makeClip({
      clipId: 'clip-drifted-hero',
      componentUid: 'sections.hero',
      previewLabel: 'Drifted Hero',
      data: {
        title: 'Drifted Hero',
        removedField: 'gone',
        enabled: 'not-a-boolean',
      },
    });
    const cleanHero = makeClip({
      clipId: 'clip-clean-hero',
      componentUid: 'sections.hero',
      previewLabel: 'Clean Hero',
      data: {
        title: 'Clean Hero',
        enabled: true,
      },
    });
    const driftedHighlight = makeClip({
      clipId: 'clip-drifted-highlight',
      componentUid: 'elements.highlight',
      sourceSlot: 'highlights',
      sourceSlotKind: 'repeatable',
      previewLabel: 'Drifted Highlight',
      data: {
        title: 'Drifted Highlight',
        legacyBadge: 'removed',
        order: 'first',
      },
    });
    const incompatibleClip = makeClip({
      clipId: 'clip-incompatible',
      componentUid: 'sections.nonexistent',
      previewLabel: 'Unknown Block',
      data: { title: 'Unknown Block' },
    });

    seedHistory([driftedHero, cleanHero, driftedHighlight, incompatibleClip]);
    setupEditViewState({
      activeTab: 'draft',
      values: {
        title: 'Landing Page',
        locale: 'en',
        highlights: [],
        secondaryHighlights: [],
        sections: [],
      },
    });

    const view = renderPanel({ locale: 'en', activeTab: 'draft', documentId: 'page-doc-1' });
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const dialog = await screen.findByRole('dialog');

    // Every Clipboard History item displays its compatibility badge
    const driftedHeroRow = within(dialog).getByRole('button', { name: /Drifted Hero/i });
    const cleanHeroRow = within(dialog).getByRole('button', { name: /Clean Hero/i });
    const driftedHighlightRow = within(dialog).getByRole('button', { name: /Drifted Highlight/i });
    const incompatibleRow = within(dialog).getByRole('button', { name: /Unknown Block/i });

    expect(within(driftedHeroRow).getByText('Compatible')).toBeInTheDocument();
    expect(within(cleanHeroRow).getByText('Compatible')).toBeInTheDocument();
    expect(within(driftedHighlightRow).getByText('Compatible')).toBeInTheDocument();
    expect(within(incompatibleRow).getByText('Incompatible')).toBeInTheDocument();

    // Selected drifted Hero (single compatible slot auto-selected) shows non-blocking Schema Drift notice before paste
    expect(within(dialog).getByText(/Schema Drift detected/i)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/2 incompatible fields will be skipped: removedField, enabled/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Paste into Form/i })).toBeEnabled();

    // Switching to Clean Hero removes the Schema Drift notice
    await user.click(cleanHeroRow);
    expect(within(dialog).queryByText(/Schema Drift detected/i)).not.toBeInTheDocument();

    // Switching to Incompatible clip keeps the Schema Drift notice absent
    await user.click(incompatibleRow);
    expect(within(dialog).queryByText(/Schema Drift detected/i)).not.toBeInTheDocument();

    // Switching to Drifted Highlight (two compatible slots, none selected yet): notice absent until slot is chosen
    await user.click(driftedHighlightRow);
    expect(within(dialog).queryByText(/Schema Drift detected/i)).not.toBeInTheDocument();

    // Selecting a target Component Slot updates the notice with the highlight's skipped fields
    const slotTrigger = within(dialog).getByRole('combobox', { name: /Target Component Slot/i });
    await user.click(slotTrigger);
    await user.click(await screen.findByRole('option', { name: /secondaryHighlights/i }));
    expect(within(dialog).getByText(/Schema Drift detected/i)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/2 incompatible fields will be skipped: legacyBadge, order/i),
    ).toBeInTheDocument();
    view.unmount();

    // Max limit reached badge when the only matching slot is full
    const singleHighlightSlotCT = {
      ...V5_CONTENT_TYPES['api::page.page']!,
      attributes: {
        title: { type: 'string', required: true },
        highlights: {
          type: 'component',
          component: 'elements.highlight',
          repeatable: true,
          max: 2,
        },
      },
    };
    seedHistory([driftedHighlight]);
    setupEditViewState({
      activeTab: 'draft',
      contentType: singleHighlightSlotCT as unknown as Record<string, unknown>,
      values: {
        title: 'Full Page',
        locale: 'en',
        highlights: [{ title: 'One' }, { title: 'Two' }],
      },
    });
    const maxView = renderPanel({ locale: 'en', activeTab: 'draft', documentId: 'page-doc-2' });
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const maxDialog = await screen.findByRole('dialog');
    const maxRow = within(maxDialog).getByRole('button', { name: /Drifted Highlight/i });
    expect(within(maxRow).getByText('Max limit reached')).toBeInTheDocument();
    expect(within(maxDialog).queryByText(/Schema Drift detected/i)).not.toBeInTheDocument();
    maxView.unmount();
  });

  it('keeps compatibility badges and Schema Drift notice visible on read-only forms and renders Turkish translations', async () => {
    const user = userEvent.setup();

    const driftedHero = makeClip({
      clipId: 'clip-ro-drifted',
      componentUid: 'sections.hero',
      previewLabel: 'ReadOnly Drifted Hero',
      data: {
        title: 'ReadOnly Drifted Hero',
        removedField: 'gone',
        enabled: 42,
      },
    });
    const incompatibleClip = makeClip({
      clipId: 'clip-ro-incompat',
      componentUid: 'sections.nonexistent',
      previewLabel: 'ReadOnly Unknown',
      data: { title: 'ReadOnly Unknown' },
    });

    seedHistory([driftedHero, incompatibleClip]);
    setupEditViewState({
      activeTab: 'published',
      disabled: true,
      values: { title: 'Published Page', locale: 'en', sections: [] },
    });

    // 1. Read-only Published tab: Paste is disabled, badges & Schema Drift notice stay visible
    const roView = renderPanel({ locale: 'en', activeTab: 'published', documentId: 'page-doc-1' });
    await user.click(screen.getByRole('button', { name: /Paste \/ Clipboard/i }));
    const roDialog = await screen.findByRole('dialog');

    expect(
      within(within(roDialog).getByRole('button', { name: /ReadOnly Drifted Hero/i })).getByText(
        'Compatible',
      ),
    ).toBeInTheDocument();
    expect(
      within(within(roDialog).getByRole('button', { name: /ReadOnly Unknown/i })).getByText(
        'Incompatible',
      ),
    ).toBeInTheDocument();
    expect(within(roDialog).getByText(/Schema Drift detected/i)).toBeInTheDocument();
    expect(
      within(roDialog).getByText(/2 incompatible fields will be skipped: removedField, enabled/i),
    ).toBeInTheDocument();
    expect(within(roDialog).getByRole('button', { name: /Paste into Form/i })).toBeDisabled();
    roView.unmount();

    // 2. Turkish translations for badges and Schema Drift notice
    setupEditViewState({
      activeTab: 'draft',
      values: { title: 'Türkçe Sayfa', locale: 'tr', sections: [] },
    });
    const trView = renderPanel({ locale: 'tr', activeTab: 'draft', documentId: 'page-doc-1' });
    await user.click(screen.getByRole('button', { name: /Yapıştır \/ Pano/i }));
    const trDialog = await screen.findByRole('dialog');

    expect(
      within(within(trDialog).getByRole('button', { name: /ReadOnly Drifted Hero/i })).getByText(
        'Uyumlu',
      ),
    ).toBeInTheDocument();
    expect(
      within(within(trDialog).getByRole('button', { name: /ReadOnly Unknown/i })).getByText(
        'Uyumsuz',
      ),
    ).toBeInTheDocument();
    expect(within(trDialog).getByText(/Şema Farkı \(Schema Drift\) algılandı/i)).toBeInTheDocument();
    expect(
      within(trDialog).getByText(/2 uyumsuz alan atlanacak: removedField, enabled/i),
    ).toBeInTheDocument();
    trView.unmount();
  });
});
