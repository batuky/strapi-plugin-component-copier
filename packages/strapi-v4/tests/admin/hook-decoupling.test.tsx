// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntlProvider } from 'react-intl';
import type { ClipboardItemV1 } from '@strapi-plugin-component-copier/core';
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

import { useComponentCopier } from '../../admin/src/hooks/useComponentCopier';

function CustomDrawerShellHarness() {
  const copier = useComponentCopier();
  return (
    <div>
      <span data-testid="can-copy">{String(copier.copyAvailability.canCopy)}</span>
      <span data-testid="block-count">{copier.dynamicZoneBlocks.length}</span>
      <span data-testid="modal-state">{copier.state.modal}</span>
      <span data-testid="selected-clip">{copier.state.selectedClipId ?? ''}</span>
      <button type="button" onClick={() => copier.selectClip('clip-older')}>
        Select Older Clip
      </button>
      <button type="button" onClick={() => void copier.pasteLatest()}>
        Headless Paste Latest
      </button>
    </div>
  );
}

describe('Strapi v4 Admin Seam 3 — Decoupled useComponentCopier hook', () => {
  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it('works headlessly without the Variant A presentation shell', async () => {
    const user = userEvent.setup();
    const fixtures = createV4SchemaFixtures();
    const pageSchema = fixtures.contentTypes['api::page.page']!;
    const layout = {
      uid: pageSchema.uid,
      attributes: pageSchema.attributes,
      options: pageSchema.options,
      pluginOptions: pageSchema.pluginOptions,
    };

    mockEditViewState.slug = 'api::page.page';
    mockEditViewState.layout = layout;
    mockEditViewState.allLayoutData = {
      contentType: layout,
      components: fixtures.components as unknown as Record<string, Record<string, unknown>>,
    };
    mockEditViewState.isCreatingEntry = false;
    mockEditViewState.modifiedData = {
      id: 7,
      contentSections: [
        { id: 10, __temp_key__: 0, __component: 'sections.blog-slider', title: 'Existing' },
      ],
    };
    mockEditViewState.initialData = structuredClone(mockEditViewState.modifiedData);
    mockEditViewState.onChange = vi.fn();

    const clip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-headless',
      copiedAt: '2026-12-03T12:00:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'contentSections',
      sourceSlotKind: 'dynamiczone',
      sourceLocale: 'en',
      componentUid: 'sections.hero',
      previewLabel: 'Headless Hero',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { heading: 'Headless Hero', configJson: { ok: true }, publishTime: '14:05' },
      externalRefs: [],
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([clip]),
    );

    render(
      <IntlProvider locale="en" messages={{}}>
        <CustomDrawerShellHarness />
      </IntlProvider>,
    );

    expect(screen.getByTestId('can-copy')).toHaveTextContent('true');
    expect(screen.getByTestId('block-count')).toHaveTextContent('1');

    await user.click(screen.getByRole('button', { name: 'Headless Paste Latest' }));

    await waitFor(() => {
      expect(mockEditViewState.onChange).toHaveBeenCalledTimes(1);
    });

    const changeEvent = mockEditViewState.onChange.mock.calls[0]![0] as {
      target: { name: string; value: Array<Record<string, unknown>> };
    };
    expect(changeEvent.target.name).toBe('contentSections');
    expect(changeEvent.target.value).toHaveLength(2);
    expect(changeEvent.target.value[1]!['__component']).toBe('sections.hero');
    expect(changeEvent.target.value[1]!['__temp_key__']).toBe(11);
    expect(changeEvent.target.value[1]!['configJson']).toBe(JSON.stringify({ ok: true }, null, 2));
    expect(changeEvent.target.value[1]!['publishTime']).toBe('14:05:00');
  });

  it('opens the Paste modal with the latest clip selected and zero notifications on headless pasteLatest fallback', async () => {
    const user = userEvent.setup();
    const fixtures = createV4SchemaFixtures();
    const pageSchema = fixtures.contentTypes['api::page.page']!;
    const layout = {
      uid: pageSchema.uid,
      attributes: pageSchema.attributes,
      options: pageSchema.options,
      pluginOptions: pageSchema.pluginOptions,
    };

    mockEditViewState.slug = 'api::page.page';
    mockEditViewState.layout = layout;
    mockEditViewState.allLayoutData = {
      contentType: layout,
      components: fixtures.components as unknown as Record<string, Record<string, unknown>>,
    };
    mockEditViewState.isCreatingEntry = false;
    mockEditViewState.modifiedData = {
      id: 8,
      metadata: { id: 55, metaTitle: 'Existing Meta' },
      contentSections: [],
    };
    mockEditViewState.initialData = structuredClone(mockEditViewState.modifiedData);
    mockEditViewState.onChange = vi.fn();

    const latestMetaClip: ClipboardItemV1 = {
      schemaVersion: 1,
      clipId: 'clip-latest-meta',
      copiedAt: '2026-12-03T12:05:00.000Z',
      strapiMajor: 4,
      sourceOrigin: window.location.origin,
      sourceModelUid: 'api::page.page',
      sourceSlot: 'metadata',
      sourceSlotKind: 'single',
      sourceLocale: 'en',
      componentUid: 'meta.metadata',
      previewLabel: 'Latest Meta',
      counts: { nested: 0, media: 0, relations: 0 },
      data: { metaTitle: 'Latest Meta' },
      externalRefs: [],
    };
    const olderClip: ClipboardItemV1 = {
      ...latestMetaClip,
      clipId: 'clip-older',
      copiedAt: '2026-12-03T11:00:00.000Z',
      previewLabel: 'Older Meta',
    };
    window.localStorage.setItem(
      'strapi-plugin-component-copier:history:v1',
      JSON.stringify([latestMetaClip, olderClip]),
    );

    render(
      <IntlProvider locale="en" messages={{}}>
        <CustomDrawerShellHarness />
      </IntlProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Select Older Clip' }));
    expect(screen.getByTestId('selected-clip')).toHaveTextContent('clip-older');

    await user.click(screen.getByRole('button', { name: 'Headless Paste Latest' }));

    await waitFor(() => {
      expect(screen.getByTestId('modal-state')).toHaveTextContent('paste');
    });
    expect(screen.getByTestId('selected-clip')).toHaveTextContent('clip-latest-meta');
    expect(mockEditViewState.onChange).not.toHaveBeenCalled();
    expect(mockToggleNotification).not.toHaveBeenCalled();
  });
});
