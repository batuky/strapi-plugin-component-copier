import * as React from 'react';
import {
  CLIPBOARD_STORAGE_KEY,
  createBrowserStorageAdapter,
  createClipboardHistoryStore,
  createCopierController,
  DEFAULT_MAX_HISTORY_ITEMS,
  getComponentSlots,
  isSameOrigin,
  previewSchemaDrift,
  shouldFallbackToPasteModal,
  summarizeHistoryCompatibility,
  type ClipCompatibilitySummary,
  type ClipboardItemV1,
  type CopierController,
  type CopierControllerState,
  type CopierEntryContext,
  type CopyActionResult,
  type DocumentStatus,
  type ExternalRef,
  type PasteOutcome,
  type PasteOverrides,
  type PastePlacement,
  type PreparedPastePayload,
  type SchemaDriftResult,
  type SlotCompatibilityResult,
  type SlotKind,
  type StorageAdapter,
} from '@strapi-plugin-component-copier/core';
import {
  unstable_useContentManagerContext,
  useDocumentRBAC,
  useFetchClient,
  useForm,
  useNotification,
} from '@strapi/strapi/admin';
import { useIntl } from 'react-intl';
import { formatComponentForV5FormState } from '../utils/formStateMapper';
import { getTranslation } from '../utils/getTranslation';
import {
  buildSchemaFromCMContext,
  extractSourceSlotItems,
  type RawCMComponent,
  type RawCMContentType,
  type SourceSlotEntryItem,
} from '../utils/schemaAdapter';

export interface EditViewPanelProps {
  activeTab: 'draft' | 'published' | null;
  collectionType: string;
  document?: Record<string, unknown>;
  documentId?: string;
  meta?: Record<string, unknown>;
  model: string;
}

export interface UseComponentCopierOptions {
  panelProps: EditViewPanelProps;
  storage?: StorageAdapter;
  currentOrigin?: string;
  maxHistoryItems?: number;
}

function getDefaultOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'http://localhost:1337';
}

export interface TargetSlotExistingItem {
  index: number;
  label: string;
}

export type PasteDisabledReason = 'PUBLISHED_TAB' | 'NO_PERMISSION' | 'FORM_DISABLED';

export interface PasteAvailability {
  canPaste: boolean;
  disabledReason: PasteDisabledReason | null;
}

export type AdminPasteOutcome =
  | PasteOutcome
  | { ok: false; reason: 'READ_ONLY_FORM'; error: string };

export function useComponentCopier(options: UseComponentCopierOptions) {
  const { panelProps, storage, currentOrigin } = options;
  const hasExplicitMaxHistory = options.maxHistoryItems !== undefined;
  const initialMaxHistoryItems = options.maxHistoryItems ?? DEFAULT_MAX_HISTORY_ITEMS;

  const intl = useIntl();
  const { get, post } = useFetchClient();
  const { toggleNotification } = useNotification();
  const cmContext = unstable_useContentManagerContext() as {
    model?: string;
    slug?: string;
    id?: string;
    isCreatingEntry?: boolean;
    isSingleType?: boolean;
    hasDraftAndPublish?: boolean;
    contentType?: RawCMContentType;
    components?: Record<string, RawCMComponent>;
  };

  // Narrow useForm selectors to avoid unnecessary sidebar re-renders on unrelated keystrokes
  const modified = useForm('ComponentCopier', (state) => state.modified);
  const formDisabled = useForm('ComponentCopier', (state) => state.disabled);
  const getValues = useForm('ComponentCopier', (state) => state.getValues);
  const onChange = useForm('ComponentCopier', (state) => state.onChange);
  const addFieldRow = useForm('ComponentCopier', (state) => state.addFieldRow);
  const canCreate = useDocumentRBAC('ComponentCopier', (state) => state.canCreate);
  const canUpdate = useDocumentRBAC('ComponentCopier', (state) => state.canUpdate);
  const isLoadingRBAC = useDocumentRBAC('ComponentCopier', (state) => state.isLoading);

  const resolvedOrigin = currentOrigin ?? getDefaultOrigin();
  const modelUid = panelProps.model || cmContext.model || cmContext.slug || '';
  const documentId = panelProps.documentId ?? cmContext.id;
  const isCreatingEntry = Boolean(cmContext.isCreatingEntry);
  const activeStatus: DocumentStatus | undefined =
    panelProps.activeTab === 'draft' || panelProps.activeTab === 'published'
      ? panelProps.activeTab
      : undefined;

  const hasDraftAndPublish = cmContext.hasDraftAndPublish ?? true;
  const hasPersistedDocument = Boolean(documentId || panelProps.document?.['documentId']);
  const isNewUnsavedEntry = isCreatingEntry || !hasPersistedDocument;
  const hasWritePermission = !isLoadingRBAC && (isNewUnsavedEntry ? canCreate : canUpdate);

  const pasteAvailability: PasteAvailability = React.useMemo(() => {
    if (!hasWritePermission) {
      return { canPaste: false, disabledReason: 'NO_PERMISSION' };
    }
    if (hasDraftAndPublish && activeStatus === 'published') {
      return { canPaste: false, disabledReason: 'PUBLISHED_TAB' };
    }
    if (formDisabled) {
      return { canPaste: false, disabledReason: 'FORM_DISABLED' };
    }
    return { canPaste: true, disabledReason: null };
  }, [hasWritePermission, hasDraftAndPublish, activeStatus, formDisabled]);

  const pasteDisabledMessage = React.useMemo(() => {
    if (pasteAvailability.disabledReason === 'PUBLISHED_TAB') {
      return intl.formatMessage({
        id: getTranslation('panel.pasteDisabledPublished'),
        defaultMessage: 'Paste is unavailable on the Published tab. Switch to Draft to edit.',
      });
    }
    if (pasteAvailability.disabledReason === 'NO_PERMISSION') {
      return intl.formatMessage({
        id: getTranslation('panel.pasteDisabledNoPermission'),
        defaultMessage:
          'Paste is unavailable because you do not have permission to edit this Target Entry.',
      });
    }
    if (pasteAvailability.disabledReason === 'FORM_DISABLED') {
      return intl.formatMessage({
        id: getTranslation('panel.pasteDisabledReadOnly'),
        defaultMessage: 'Paste is unavailable while this form is read-only.',
      });
    }
    return null;
  }, [intl, pasteAvailability.disabledReason]);

  const schemaData = React.useMemo(
    () => buildSchemaFromCMContext(modelUid, cmContext.contentType, cmContext.components),
    [modelUid, cmContext.contentType, cmContext.components],
  );

  const readCurrentSlotValues = React.useCallback((): Record<string, unknown> => {
    const formValues = (typeof getValues === 'function' ? getValues() : {}) as Record<string, unknown>;
    const slotValues: Record<string, unknown> = {};
    for (const slot of getComponentSlots(schemaData.targetSchema)) {
      slotValues[slot.name] = formValues[slot.name];
    }
    return slotValues;
  }, [getValues, schemaData.targetSchema]);

  const readCurrentLocale = React.useCallback((): string | null => {
    const isLocalized = schemaData.targetSchema.pluginOptions?.i18n?.localized === true;
    if (!isLocalized) {
      return null;
    }
    const formValues = (typeof getValues === 'function' ? getValues() : {}) as Record<string, unknown>;
    if (typeof formValues['locale'] === 'string' && formValues['locale'].length > 0) {
      return formValues['locale'];
    }
    if (typeof panelProps.document?.['locale'] === 'string') {
      return panelProps.document['locale'];
    }
    if (typeof window !== 'undefined' && window.location?.search) {
      const urlLocale = new URLSearchParams(window.location.search).get('plugins[i18n][locale]');
      if (urlLocale && urlLocale.length > 0) {
        return urlLocale;
      }
    }
    return null;
  }, [getValues, panelProps.document, schemaData.targetSchema]);

  const contextRef = React.useRef<{
    getEntryContext: () => CopierEntryContext;
    documentId: string | undefined;
    canPaste: boolean;
    pasteDisabledMessage: string | null;
    get: typeof get;
    post: typeof post;
    onChange: typeof onChange;
    addFieldRow: typeof addFieldRow;
  }>({
    getEntryContext: () => ({
      modelUid,
      targetSchema: schemaData.targetSchema,
      registry: schemaData.registry,
      isCreatingEntry,
      isDirty: modified,
      currentLocale: readCurrentLocale(),
      ...(activeStatus !== undefined ? { currentStatus: activeStatus } : {}),
      slotValues: readCurrentSlotValues(),
    }),
    documentId,
    canPaste: pasteAvailability.canPaste,
    pasteDisabledMessage,
    get,
    post,
    onChange,
    addFieldRow,
  });

  contextRef.current = {
    getEntryContext: () => ({
      modelUid,
      targetSchema: schemaData.targetSchema,
      registry: schemaData.registry,
      isCreatingEntry,
      isDirty: modified,
      currentLocale: readCurrentLocale(),
      ...(activeStatus !== undefined ? { currentStatus: activeStatus } : {}),
      slotValues: readCurrentSlotValues(),
    }),
    documentId,
    canPaste: pasteAvailability.canPaste,
    pasteDisabledMessage,
    get,
    post,
    onChange,
    addFieldRow,
  };

  const controllerRef = React.useRef<CopierController | null>(null);
  if (!controllerRef.current) {
    const historyStore = createClipboardHistoryStore({
      storage: storage ?? createBrowserStorageAdapter(),
      maxHistoryItems: initialMaxHistoryItems,
    });

    controllerRef.current = createCopierController({
      historyStore,
      currentOrigin: resolvedOrigin,
      getContext: () => contextRef.current.getEntryContext(),
      transport: {
        async copyComponent(request) {
          const response = await contextRef.current.post('/component-copier/copy', {
            modelUid: request.modelUid,
            ...(contextRef.current.documentId !== undefined
              ? { documentId: contextRef.current.documentId }
              : {}),
            slotName: request.slotName,
            slotKind: request.slotKind,
            ...(request.index !== undefined ? { index: request.index } : {}),
            ...(request.componentUid !== undefined ? { componentUid: request.componentUid } : {}),
            locale: request.locale,
            ...(request.status !== undefined ? { status: request.status } : {}),
            sourceOrigin: request.sourceOrigin,
          });
          return response.data as {
            item: ClipboardItemV1;
            warnings: CopierControllerState['lastWarnings'];
            maxHistoryItems?: number;
          };
        },
        async resolveReferences(request) {
          const response = await contextRef.current.post('/component-copier/resolve', {
            targetModelUid: request.targetModelUid,
            ...(request.componentUid !== undefined ? { componentUid: request.componentUid } : {}),
            sourceLocale: request.sourceLocale,
            targetLocale: request.targetLocale,
            ...(request.targetStatus !== undefined ? { targetStatus: request.targetStatus } : {}),
            externalRefs: request.externalRefs,
          });
          const data = response.data as {
            resolvedRefs: ExternalRef[];
            warnings?: CopierControllerState['lastWarnings'];
          };
          return {
            resolvedRefs: data.resolvedRefs,
            warnings: data.warnings ?? [],
          };
        },
      },
      formatComponentForForm(params) {
        return formatComponentForV5FormState({
          registry: params.registry,
          componentUid: params.componentUid,
          slotKind: params.slotKind,
          data: params.data,
          resolvedRefs: params.resolvedRefs,
          currentSlotValue: params.currentSlotValue,
        });
      },
      onInjectPaste(payload: PreparedPastePayload) {
        if (!contextRef.current.canPaste) {
          return;
        }
        if (payload.slotKind === 'single') {
          contextRef.current.onChange(payload.slotName, payload.insertedItem);
        } else if (typeof contextRef.current.addFieldRow === 'function') {
          contextRef.current.addFieldRow(
            payload.slotName,
            payload.insertedItem,
            payload.insertedIndex ?? undefined,
          );
        } else {
          contextRef.current.onChange(payload.slotName, payload.nextSlotValue);
        }
      },
    });
  }

  const controller = controllerRef.current;
  const configLoadedRef = React.useRef(false);

  const [state, setState] = React.useState<CopierControllerState>(() => controller.getState());

  const ensureConfigLoaded = React.useCallback(() => {
    if (hasExplicitMaxHistory || configLoadedRef.current) {
      return;
    }
    configLoadedRef.current = true;
    const getFn = contextRef.current.get;
    if (typeof getFn !== 'function') {
      return;
    }
    void Promise.resolve(getFn('/component-copier/config'))
      .then((response) => {
        const data = (response as { data?: { maxHistoryItems?: number } } | undefined)?.data;
        const configured = data?.maxHistoryItems;
        if (typeof configured === 'number' && Number.isInteger(configured) && configured >= 1) {
          controller.setMaxHistoryItems(configured);
        }
      })
      .catch(() => {
        // Keep default maxHistoryItems if config endpoint is unavailable
      });
  }, [controller, hasExplicitMaxHistory]);

  React.useEffect(() => {
    setState(controller.getState());
    return controller.subscribe((next) => {
      setState(next);
    });
  }, [controller]);

  // Sync Clipboard History when another browser tab updates localStorage
  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === CLIPBOARD_STORAGE_KEY) {
        controller.refreshHistory();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
    };
  }, [controller]);

  const copyAvailability = controller.getCopyAvailability();

  const sourceSlots: SourceSlotEntryItem[] = React.useMemo(() => {
    if (state.modal !== 'copy') {
      return [];
    }
    return extractSourceSlotItems(
      schemaData.targetSchema,
      schemaData.registry,
      readCurrentSlotValues(),
    );
  }, [state.modal, schemaData, readCurrentSlotValues]);

  const selectedClip: ClipboardItemV1 | null = React.useMemo(() => {
    if (!state.selectedClipId) {
      return state.history[0] ?? null;
    }
    return state.history.find((c) => c.clipId === state.selectedClipId) ?? state.history[0] ?? null;
  }, [state.history, state.selectedClipId]);

  const historyCompatibility: Record<string, ClipCompatibilitySummary> = React.useMemo(
    () =>
      summarizeHistoryCompatibility({
        history: state.history,
        targetSchema: schemaData.targetSchema,
        currentSlotValues: readCurrentSlotValues(),
      }),
    [
      state.history,
      schemaData.targetSchema,
      readCurrentSlotValues,
      state.modal,
      state.selectedTargetSlot,
      state.lastPasteSummary,
      modified,
    ],
  );

  const compatibleSlots: SlotCompatibilityResult[] = React.useMemo(() => {
    if (!selectedClip) {
      return [];
    }
    return (
      historyCompatibility[selectedClip.clipId]?.slots ??
      controller.getCompatibleSlots(selectedClip.clipId)
    );
  }, [controller, selectedClip, historyCompatibility]);

  const selectedClipDrift: SchemaDriftResult | null = React.useMemo(
    () =>
      previewSchemaDrift({
        clip: selectedClip,
        registry: schemaData.registry,
        compatibleSlots,
        selectedTargetSlot: state.selectedTargetSlot,
      }),
    [selectedClip, schemaData.registry, compatibleSlots, state.selectedTargetSlot],
  );

  const selectedSlotCompatibility: SlotCompatibilityResult | null = React.useMemo(() => {
    if (!state.selectedTargetSlot) {
      return null;
    }
    return compatibleSlots.find((s) => s.slotName === state.selectedTargetSlot) ?? null;
  }, [compatibleSlots, state.selectedTargetSlot]);

  const targetSlotItems: TargetSlotExistingItem[] = React.useMemo(() => {
    if (state.modal !== 'paste' || !state.selectedTargetSlot) {
      return [];
    }
    const slotValues = readCurrentSlotValues();
    const rawList = slotValues[state.selectedTargetSlot];
    if (!Array.isArray(rawList)) {
      return [];
    }
    const allItems = extractSourceSlotItems(
      schemaData.targetSchema,
      schemaData.registry,
      { [state.selectedTargetSlot]: rawList },
    );
    return allItems.map((entry, idx) => ({
      index: entry.index ?? idx,
      label: `#${(entry.index ?? idx) + 1} · ${entry.previewLabel} (${entry.componentUid})`,
    }));
  }, [state.modal, state.selectedTargetSlot, readCurrentSlotValues, schemaData]);

  const currentLocale = readCurrentLocale();

  const isSelectedClipCrossOrigin = selectedClip
    ? !isSameOrigin(selectedClip.sourceOrigin, resolvedOrigin)
    : false;

  const isSelectedClipCrossLocale = Boolean(
    selectedClip &&
      !isSelectedClipCrossOrigin &&
      selectedClip.sourceLocale &&
      currentLocale &&
      selectedClip.sourceLocale !== currentLocale,
  );

  const copySlotItem = React.useCallback(
    async (params: {
      slotName: string;
      slotKind: SlotKind;
      index?: number;
      componentUid?: string;
    }): Promise<CopyActionResult> => {
      ensureConfigLoaded();
      const result = await controller.copySlotItem(params);
      if (result.ok) {
        toggleNotification({
          type: result.warnings.length > 0 ? 'warning' : 'success',
          message:
            result.warnings.length > 0
              ? intl.formatMessage(
                  {
                    id: getTranslation('notifications.copyWithWarnings'),
                    defaultMessage: 'Copied {componentUid} with {count} warning(s).',
                  },
                  { componentUid: result.item.componentUid, count: result.warnings.length },
                )
              : intl.formatMessage(
                  {
                    id: getTranslation('notifications.copySuccess'),
                    defaultMessage: 'Copied {componentUid} to Clipboard History.',
                  },
                  { componentUid: result.item.componentUid },
                ),
        });
      } else {
        toggleNotification({
          type: 'danger',
          message: result.error,
        });
      }
      return result;
    },
    [controller, ensureConfigLoaded, intl, toggleNotification],
  );

  const notifyPasteOutcome = React.useCallback(
    (outcome: AdminPasteOutcome) => {
      if (outcome.ok) {
        const { payload } = outcome;
        toggleNotification({
          type: payload.warnings.length > 0 ? 'warning' : 'success',
          message:
            payload.warnings.length > 0
              ? intl.formatMessage(
                  {
                    id: getTranslation('notifications.pasteWithWarnings'),
                    defaultMessage:
                      'Pasted {componentUid} into {slotName} with {count} warning(s).',
                  },
                  {
                    componentUid: payload.componentUid,
                    slotName: payload.slotName,
                    count: payload.warnings.length,
                  },
                )
              : intl.formatMessage(
                  {
                    id: getTranslation('notifications.pasteSuccess'),
                    defaultMessage:
                      'Pasted {componentUid} into {slotName}. Review and click Save when ready.',
                  },
                  {
                    componentUid: payload.componentUid,
                    slotName: payload.slotName,
                  },
                ),
        });
      } else {
        toggleNotification({
          type: 'danger',
          message: outcome.error,
        });
      }
    },
    [intl, toggleNotification],
  );

  const paste = React.useCallback(
    async (overrides?: PasteOverrides): Promise<AdminPasteOutcome> => {
      if (!contextRef.current.canPaste) {
        const blocked: AdminPasteOutcome = {
          ok: false,
          reason: 'READ_ONLY_FORM',
          error:
            contextRef.current.pasteDisabledMessage ??
            'Paste is unavailable while this form is read-only.',
        };
        notifyPasteOutcome(blocked);
        return blocked;
      }
      const outcome = await controller.paste(overrides);
      notifyPasteOutcome(outcome);
      return outcome;
    },
    [controller, notifyPasteOutcome],
  );

  const pasteLatest = React.useCallback(async (): Promise<AdminPasteOutcome> => {
    if (!contextRef.current.canPaste) {
      const blocked: AdminPasteOutcome = {
        ok: false,
        reason: 'READ_ONLY_FORM',
        error:
          contextRef.current.pasteDisabledMessage ??
          'Paste is unavailable while this form is read-only.',
      };
      notifyPasteOutcome(blocked);
      return blocked;
    }
    ensureConfigLoaded();
    const outcome = await controller.pasteLatest();
    if (shouldFallbackToPasteModal(outcome)) {
      controller.openPasteModal(controller.getState().history[0]?.clipId);
      return outcome;
    }
    notifyPasteOutcome(outcome);
    return outcome;
  }, [controller, ensureConfigLoaded, notifyPasteOutcome]);

  const importClipJson = React.useCallback(
    (json: string) => {
      const result = controller.importClipJson(json);
      if (result.ok) {
        toggleNotification({
          type: 'success',
          message: intl.formatMessage(
            {
              id: getTranslation('notifications.importSuccess'),
              defaultMessage: 'Imported {componentUid} into Clipboard History.',
            },
            { componentUid: result.item.componentUid },
          ),
        });
      } else {
        toggleNotification({
          type: 'danger',
          message: result.error,
        });
      }
      return result;
    },
    [controller, ensureConfigLoaded, intl, toggleNotification],
  );

  const openCopyModal = React.useCallback(() => {
    ensureConfigLoaded();
    controller.openCopyModal();
  }, [controller, ensureConfigLoaded]);

  const openPasteModal = React.useCallback(
    (clipId?: string) => {
      ensureConfigLoaded();
      controller.openPasteModal(clipId);
    },
    [controller, ensureConfigLoaded],
  );

  return {
    state,
    maxHistoryItems: state.maxHistoryItems,
    copyAvailability,
    pasteAvailability,
    pasteDisabledMessage,
    sourceSlots,
    selectedClip,
    selectedClipDrift,
    historyCompatibility,
    compatibleSlots,
    selectedSlotCompatibility,
    targetSlotItems,
    isSelectedClipCrossOrigin,
    isSelectedClipCrossLocale,
    currentLocale,
    currentOrigin: resolvedOrigin,
    openCopyModal,
    openPasteModal,
    closeModal: () => controller.closeModal(),
    setSearchQuery: (query: string) => controller.setSearchQuery(query),
    selectClip: (clipId: string) => controller.selectClip(clipId),
    selectTargetSlot: (slotName: string) => controller.selectTargetSlot(slotName),
    setPlacement: (placement: PastePlacement) => controller.setPlacement(placement),
    setConfirmOverwrite: (confirmed: boolean) => controller.setConfirmOverwrite(confirmed),
    copySlotItem,
    paste,
    pasteLatest,
    importClipJson,
    exportClipJson: (clipId: string) => controller.exportClipJson(clipId),
    deleteClip: (clipId: string) => controller.deleteClip(clipId),
    clearHistory: () => controller.clearHistory(),
    refreshHistory: () => controller.refreshHistory(),
  };
}

export type UseComponentCopierReturn = ReturnType<typeof useComponentCopier>;
