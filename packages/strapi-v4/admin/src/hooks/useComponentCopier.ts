import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import {
  useCMEditViewDataManager,
  useFetchClient,
  useNotification,
  useRBAC,
} from '@strapi/helper-plugin';
import {
  CLIPBOARD_STORAGE_KEY,
  DEFAULT_MAX_HISTORY_ITEMS,
  createBrowserStorageAdapter,
  createClipboardHistoryStore,
  createCopierController,
  findCompatibleSlots,
  getComponentSlots,
  isPlainObject,
  reconcileSchemaDrift,
  shouldFallbackToPasteModal,
  summarizeComponentForPicker,
  type ClipboardItemV1,
  type CopierController,
  type CopierControllerState,
  type CopierEntryContext,
  type CopierTransport,
  type CopierWarning,
  type CopyActionResult,
  type CopyResponse,
  type ImportClipboardJsonResult,
  type PasteOverrides,
  type PasteOutcome,
  type PastePlacement,
  type ResolveResponse,
  type SchemaDriftResult,
  type SlotCompatibilityResult,
  type SlotKind,
} from '@strapi-plugin-component-copier/core';
import { PLUGIN_ID } from '../pluginId';
import enMessages from '../translations/en.json';
import { isDeepEqual } from '../utils/dirty';
import {
  getCrossOriginPreviewInfo,
  type CrossOriginPreviewInfo,
} from '../utils/external-refs';
import { formatComponentForV4Form } from '../utils/form-state';
import { buildSchemaRegistryFromLayout } from '../utils/schema';
import { getTrad } from '../utils/trad';

export interface CopyableSlotBlock {
  slotName: string;
  slotKind: SlotKind;
  index?: number;
  componentUid: string;
  displayName: string;
  previewLabel: string;
  counts: {
    nested: number;
    media: number;
    relations: number;
  };
}

export type ClipCompatibilityStatus = 'compatible' | 'max_limit' | 'incompatible';

export interface ClipCompatibilitySummary {
  status: ClipCompatibilityStatus;
  slots: SlotCompatibilityResult[];
}

export interface UseComponentCopierOptions {
  maxHistoryItems?: number;
}

export type PasteDisabledReason = 'NO_PERMISSION';

export interface PasteAvailability {
  canPaste: boolean;
  disabledReason: PasteDisabledReason | null;
}

export type AdminPasteOutcome =
  | PasteOutcome
  | { ok: false; reason: 'READ_ONLY_FORM'; error: string };

export interface UseComponentCopierResult {
  state: CopierControllerState;
  maxHistoryItems: number;
  isCreatingEntry: boolean;
  isDirty: boolean;
  copyAvailability: ReturnType<CopierController['getCopyAvailability']>;
  pasteAvailability: PasteAvailability;
  pasteDisabledMessage: string | null;
  copyableBlocks: CopyableSlotBlock[];
  filteredCopyableBlocks: CopyableSlotBlock[];
  dynamicZoneBlocks: CopyableSlotBlock[];
  latestClip: ClipboardItemV1 | null;
  selectedClip: ClipboardItemV1 | null;
  selectedClipDrift: SchemaDriftResult | null;
  crossOriginPreview: CrossOriginPreviewInfo | null;
  compatibleSlots: SlotCompatibilityResult[];
  historyCompatibility: Record<string, ClipCompatibilitySummary>;
  targetSlotItems: CopyableSlotBlock[];
  activeWarnings: CopierWarning[];
  dismissWarnings: () => void;
  openCopyModal: () => void;
  openPasteModal: (clipId?: string) => void;
  closeModal: () => void;
  setSearchQuery: (query: string) => void;
  selectClip: (clipId: string) => void;
  selectTargetSlot: (slotName: string) => void;
  setPlacement: (placement: PastePlacement) => void;
  setConfirmOverwrite: (confirmed: boolean) => void;
  copyBlock: (
    slotName: string,
    index?: number,
    slotKind?: SlotKind,
    componentUid?: string,
  ) => Promise<CopyActionResult>;
  pasteSelected: (overrides?: PasteOverrides) => Promise<AdminPasteOutcome>;
  pasteLatest: () => Promise<AdminPasteOutcome>;
  importClipJson: (json: string) => ImportClipboardJsonResult;
  exportClipJson: (clipId: string) => string | null;
  deleteClip: (clipId: string) => void;
  clearHistory: () => void;
  refreshHistory: () => void;
}

export function useComponentCopier(
  options: UseComponentCopierOptions = {},
): UseComponentCopierResult {
  const hasExplicitMaxHistory = options.maxHistoryItems !== undefined;
  const initialMaxHistoryItems = options.maxHistoryItems ?? DEFAULT_MAX_HISTORY_ITEMS;
  const {
    modifiedData,
    initialData,
    layout,
    allLayoutData,
    slug,
    isCreatingEntry,
    createActionAllowedFields,
    updateActionAllowedFields,
    onChange,
  } = useCMEditViewDataManager();
  const { get, post } = useFetchClient();
  const toggleNotification = useNotification();
  const { formatMessage } = useIntl();

  const { targetSchema, registry } = useMemo(
    () => buildSchemaRegistryFromLayout(layout, allLayoutData),
    [layout, allLayoutData],
  );

  const isDirty = useMemo(
    () => !isCreatingEntry && !isDeepEqual(modifiedData, initialData),
    [isCreatingEntry, modifiedData, initialData],
  );

  const slots = useMemo(() => getComponentSlots(targetSchema), [targetSchema]);

  const slotValues = useMemo(() => {
    const map: Record<string, unknown> = {};
    for (const slot of slots) {
      map[slot.name] = modifiedData?.[slot.name];
    }
    return map;
  }, [slots, modifiedData]);

  const initialSlotValues = useMemo(() => {
    const map: Record<string, unknown> = {};
    for (const slot of slots) {
      map[slot.name] = initialData?.[slot.name];
    }
    return map;
  }, [slots, initialData]);

  const currentLocale =
    typeof modifiedData?.['locale'] === 'string' ? modifiedData['locale'] : null;

  const entryId = modifiedData?.['id'] as string | number | undefined;
  const modelUid = layout?.uid ?? slug;

  const permissionsToCheck = useMemo(
    () => ({
      create: [{ action: 'plugin::content-manager.explorer.create', subject: modelUid }],
      update: [{ action: 'plugin::content-manager.explorer.update', subject: modelUid }],
    }),
    [modelUid],
  );
  // Strapi 4's useRBAC is a type-level check: it does not evaluate permission
  // conditions against the open entry.
  const { allowedActions, isLoading: isLoadingRBAC } = useRBAC(permissionsToCheck);

  const activeAllowedFields = isCreatingEntry
    ? createActionAllowedFields
    : updateActionAllowedFields;
  const hasAllowedFields = !(Array.isArray(activeAllowedFields) && activeAllowedFields.length === 0);
  const hasActionPermission = isCreatingEntry
    ? Boolean(allowedActions?.['canCreate'])
    : Boolean(allowedActions?.['canUpdate']);
  const canPasteForm = !isLoadingRBAC && hasActionPermission && hasAllowedFields;

  const pasteAvailability = useMemo<PasteAvailability>(
    () =>
      canPasteForm
        ? { canPaste: true, disabledReason: null }
        : { canPaste: false, disabledReason: 'NO_PERMISSION' },
    [canPasteForm],
  );

  const pasteDisabledMessage = useMemo(() => {
    if (pasteAvailability.disabledReason === 'NO_PERMISSION') {
      return formatMessage({
        id: getTrad('panel.pasteDisabledNoPermission'),
        defaultMessage: enMessages['panel.pasteDisabledNoPermission'],
      });
    }
    return null;
  }, [formatMessage, pasteAvailability.disabledReason]);

  const latestRef = useRef({
    modelUid,
    entryId,
    targetSchema,
    registry,
    isCreatingEntry,
    isDirty,
    canPasteForm,
    pasteDisabledMessage,
    currentLocale,
    slotValues,
    initialSlotValues,
    onChange,
    get,
    post,
  });

  latestRef.current = {
    modelUid,
    entryId,
    targetSchema,
    registry,
    isCreatingEntry,
    isDirty,
    canPasteForm,
    pasteDisabledMessage,
    currentLocale,
    slotValues,
    initialSlotValues,
    onChange,
    get,
    post,
  };

  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost';

  const controllerRef = useRef<CopierController | null>(null);
  if (!controllerRef.current) {
    const historyStore = createClipboardHistoryStore({
      storage: createBrowserStorageAdapter(),
      maxHistoryItems: initialMaxHistoryItems,
    });

    const transport: CopierTransport = {
      async copyComponent(request) {
        const cur = latestRef.current;
        const response = await cur.post<CopyResponse>(`/${PLUGIN_ID}/copy`, {
          modelUid: request.modelUid,
          entryId: cur.entryId,
          slotName: request.slotName,
          slotKind: request.slotKind,
          ...(request.index !== undefined ? { index: request.index } : {}),
          ...(request.componentUid !== undefined ? { componentUid: request.componentUid } : {}),
          locale: request.locale,
          sourceOrigin: request.sourceOrigin,
        });
        return response.data;
      },
      async resolveReferences(request) {
        const cur = latestRef.current;
        const response = await cur.post<ResolveResponse>(`/${PLUGIN_ID}/resolve`, {
          targetModelUid: request.targetModelUid,
          ...(request.componentUid !== undefined ? { componentUid: request.componentUid } : {}),
          sourceLocale: request.sourceLocale,
          targetLocale: request.targetLocale,
          externalRefs: request.externalRefs,
        });
        return response.data;
      },
    };

    controllerRef.current = createCopierController({
      historyStore,
      currentOrigin,
      getContext: (): CopierEntryContext => {
        const cur = latestRef.current;
        return {
          modelUid: cur.modelUid,
          targetSchema: cur.targetSchema,
          registry: cur.registry,
          isCreatingEntry: cur.isCreatingEntry,
          isDirty: cur.isDirty,
          currentLocale: cur.currentLocale,
          slotValues: cur.slotValues,
          initialSlotValues: cur.initialSlotValues,
        };
      },
      transport,
      formatComponentForForm: ({
        registry,
        componentUid,
        slotKind,
        data,
        resolvedRefs,
        currentSlotValue,
        initialSlotValue,
      }) =>
        formatComponentForV4Form({
          registry,
          componentUid,
          slotKind,
          data,
          resolvedRefs,
          currentSlotValue,
          initialSlotValue,
        }),
      onInjectPaste: (payload) => {
        const cur = latestRef.current;
        if (!cur.canPasteForm) {
          return;
        }
        cur.onChange({
          target: {
            name: payload.slotName,
            value: payload.nextSlotValue,
            type: payload.slotKind === 'dynamiczone' ? 'dynamiczone' : 'component',
          },
        });
      },
    });
  }

  const controller = controllerRef.current;
  const configLoadedRef = useRef(false);
  const [state, setState] = useState<CopierControllerState>(() => controller.getState());
  const [warningsDismissed, setWarningsDismissed] = useState(false);

  const ensureConfigLoaded = useCallback(() => {
    if (hasExplicitMaxHistory || configLoadedRef.current) {
      return;
    }
    configLoadedRef.current = true;
    const getFn = latestRef.current.get;
    if (typeof getFn !== 'function') {
      return;
    }
    void Promise.resolve(getFn<{ maxHistoryItems?: number }>(`/${PLUGIN_ID}/config`))
      .then((response) => {
        const configured = response?.data?.maxHistoryItems;
        if (typeof configured === 'number' && Number.isInteger(configured) && configured >= 1) {
          controller.setMaxHistoryItems(configured);
        }
      })
      .catch(() => {
        // Keep default maxHistoryItems if config endpoint is unavailable
      });
  }, [controller, hasExplicitMaxHistory]);

  useEffect(() => {
    const unsubscribe = controller.subscribe((next) => {
      setState(next);
    });
    return unsubscribe;
  }, [controller]);

  useEffect(() => {
    if (state.lastWarnings.length > 0) {
      setWarningsDismissed(false);
    }
  }, [state.lastWarnings]);

  useEffect(() => {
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

  const copyableBlocks = useMemo<CopyableSlotBlock[]>(() => {
    const items: CopyableSlotBlock[] = [];
    for (const slot of slots) {
      const rawSlotValue = modifiedData?.[slot.name];

      if (slot.kind === 'single') {
        if (!isPlainObject(rawSlotValue)) {
          continue;
        }
        const componentUid = slot.componentUids[0];
        if (!componentUid) {
          continue;
        }
        const summary = summarizeComponentForPicker(registry, componentUid, rawSlotValue);
        items.push({
          slotName: slot.name,
          slotKind: 'single',
          componentUid: summary.componentUid,
          displayName: summary.displayName,
          previewLabel: summary.previewLabel,
          counts: summary.counts,
        });
        continue;
      }

      if (!Array.isArray(rawSlotValue)) {
        continue;
      }

      if (slot.kind === 'repeatable') {
        const componentUid = slot.componentUids[0];
        if (!componentUid) {
          continue;
        }
        for (let i = 0; i < rawSlotValue.length; i += 1) {
          const rawItem = rawSlotValue[i];
          if (!isPlainObject(rawItem)) {
            continue;
          }
          const summary = summarizeComponentForPicker(registry, componentUid, rawItem);
          items.push({
            slotName: slot.name,
            slotKind: 'repeatable',
            index: i,
            componentUid: summary.componentUid,
            displayName: summary.displayName,
            previewLabel: summary.previewLabel,
            counts: summary.counts,
          });
        }
        continue;
      }

      for (let i = 0; i < rawSlotValue.length; i += 1) {
        const rawItem = rawSlotValue[i];
        if (!isPlainObject(rawItem) || typeof rawItem['__component'] !== 'string') {
          continue;
        }
        const summary = summarizeComponentForPicker(
          registry,
          rawItem['__component'],
          rawItem,
        );
        items.push({
          slotName: slot.name,
          slotKind: 'dynamiczone',
          index: i,
          componentUid: summary.componentUid,
          displayName: summary.displayName,
          previewLabel: summary.previewLabel,
          counts: summary.counts,
        });
      }
    }
    return items;
  }, [slots, modifiedData, registry]);

  const dynamicZoneBlocks = useMemo(
    () => copyableBlocks.filter((b) => b.slotKind === 'dynamiczone'),
    [copyableBlocks],
  );

  const filterBlocksByQuery = useCallback((blocks: CopyableSlotBlock[], rawQuery: string) => {
    const query = rawQuery.trim().toLowerCase();
    if (!query) {
      return blocks;
    }
    return blocks.filter((block) => {
      const indexText = block.index !== undefined ? `#${block.index + 1}` : '';
      return (
        (indexText.length > 0 && indexText.includes(query)) ||
        block.componentUid.toLowerCase().includes(query) ||
        block.displayName.toLowerCase().includes(query) ||
        block.previewLabel.toLowerCase().includes(query) ||
        block.slotName.toLowerCase().includes(query) ||
        block.slotKind.toLowerCase().includes(query)
      );
    });
  }, []);

  const filteredCopyableBlocks = useMemo(
    () => filterBlocksByQuery(copyableBlocks, state.searchQuery),
    [copyableBlocks, state.searchQuery, filterBlocksByQuery],
  );

  const latestClip = state.history[0] ?? null;

  const selectedClip = useMemo(() => {
    if (state.history.length === 0) {
      return null;
    }
    if (!state.selectedClipId) {
      return state.history[0] ?? null;
    }
    return state.history.find((c) => c.clipId === state.selectedClipId) ?? state.history[0] ?? null;
  }, [state.history, state.selectedClipId]);

  const historyCompatibility = useMemo<Record<string, ClipCompatibilitySummary>>(() => {
    const map: Record<string, ClipCompatibilitySummary> = {};
    for (const clip of state.history) {
      const candidateSlots = findCompatibleSlots({
        targetSchema,
        componentUid: clip.componentUid,
        currentSlotValues: slotValues,
      });
      let status: ClipCompatibilityStatus = 'incompatible';
      if (candidateSlots.some((s) => s.compatible)) {
        status = 'compatible';
      } else if (candidateSlots.some((s) => s.blockedReason === 'MAX_LIMIT_REACHED')) {
        status = 'max_limit';
      }
      map[clip.clipId] = { status, slots: candidateSlots };
    }
    return map;
  }, [state.history, targetSchema, slotValues]);

  const crossOriginPreview = useMemo(
    () => getCrossOriginPreviewInfo(selectedClip, currentOrigin),
    [selectedClip, currentOrigin],
  );

  const compatibleSlots = useMemo(() => {
    if (!selectedClip) {
      return [];
    }
    return historyCompatibility[selectedClip.clipId]?.slots ?? controller.getCompatibleSlots(selectedClip.clipId);
  }, [controller, selectedClip, historyCompatibility]);

  const selectedClipDrift = useMemo<SchemaDriftResult | null>(() => {
    if (!selectedClip || !compatibleSlots.some((s) => s.compatible)) {
      return null;
    }
    return reconcileSchemaDrift({
      registry,
      componentUid: selectedClip.componentUid,
      data: selectedClip.data,
      externalRefs: selectedClip.externalRefs,
    });
  }, [selectedClip, compatibleSlots, registry]);

  const activeWarnings = useMemo(
    () => (warningsDismissed ? [] : state.lastWarnings),
    [warningsDismissed, state.lastWarnings],
  );

  const dismissWarnings = useCallback(() => {
    setWarningsDismissed(true);
  }, []);

  const effectiveTargetSlot = useMemo(() => {
    if (state.selectedTargetSlot) {
      return state.selectedTargetSlot;
    }
    const valid = compatibleSlots.filter((s) => s.compatible);
    return valid.length === 1 ? valid[0]!.slotName : null;
  }, [state.selectedTargetSlot, compatibleSlots]);

  const targetSlotItems = useMemo<CopyableSlotBlock[]>(() => {
    if (!effectiveTargetSlot) {
      return [];
    }
    return copyableBlocks.filter(
      (b) => b.slotName === effectiveTargetSlot && b.index !== undefined,
    );
  }, [copyableBlocks, effectiveTargetSlot]);

  const copyAvailability = controller.getCopyAvailability();

  const copyBlock = useCallback(
    async (
      slotName: string,
      index?: number,
      slotKind: SlotKind = 'dynamiczone',
      componentUid?: string,
    ): Promise<CopyActionResult> => {
      ensureConfigLoaded();
      const result = await controller.copySlotItem({
        slotName,
        slotKind,
        ...(slotKind !== 'single' && index !== undefined ? { index } : {}),
        ...(slotKind === 'dynamiczone' && componentUid ? { componentUid } : {}),
      });
      if (result.ok) {
        controller.closeModal();
        if (result.warnings.length > 0) {
          toggleNotification({
            type: 'warning',
            message: formatMessage(
              {
                id: getTrad('notifications.copyWarnings'),
                defaultMessage: enMessages['notifications.copyWarnings'],
              },
              {
                count: result.warnings.length,
                summary: result.warnings.map((w) => w.message).join(' '),
              },
            ),
          });
        } else {
          toggleNotification({
            type: 'success',
            message: formatMessage(
              {
                id: getTrad('notifications.copySuccess'),
                defaultMessage: enMessages['notifications.copySuccess'],
              },
              {
                label: result.item.previewLabel,
                uid: result.item.componentUid,
              },
            ),
          });
        }
      } else {
        toggleNotification({
          type: 'warning',
          message: formatMessage(
            {
              id: getTrad('notifications.copyError'),
              defaultMessage: enMessages['notifications.copyError'],
            },
            { error: result.error },
          ),
        });
      }
      return result;
    },
    [controller, ensureConfigLoaded, toggleNotification, formatMessage],
  );

  const handlePasteResult = useCallback(
    (outcome: AdminPasteOutcome, clipLabel?: string): AdminPasteOutcome => {
      if (outcome.ok) {
        const warnings = outcome.payload.warnings;
        if (warnings.length > 0) {
          const driftFields = warnings
            .filter(
              (w) =>
                w.code === 'SCHEMA_DRIFT_UNKNOWN_FIELD' ||
                w.code === 'SCHEMA_DRIFT_TYPE_MISMATCH',
            )
            .map((w) => w.path ?? w.field)
            .filter((name): name is string => Boolean(name));

          const otherMessages = warnings
            .filter(
              (w) =>
                w.code !== 'SCHEMA_DRIFT_UNKNOWN_FIELD' &&
                w.code !== 'SCHEMA_DRIFT_TYPE_MISMATCH',
            )
            .map((w) => w.message);

          const summaryParts: string[] = [];
          if (driftFields.length > 0) {
            summaryParts.push(
              formatMessage(
                {
                  id: getTrad('notifications.pasteSchemaDriftSummary'),
                  defaultMessage: enMessages['notifications.pasteSchemaDriftSummary'],
                },
                { fields: driftFields.join(', ') },
              ),
            );
          }
          summaryParts.push(...otherMessages);

          toggleNotification({
            type: 'warning',
            message: formatMessage(
              {
                id: getTrad('notifications.pasteSuccessWithWarnings'),
                defaultMessage: enMessages['notifications.pasteSuccessWithWarnings'],
              },
              {
                label: clipLabel ?? outcome.payload.componentUid,
                slot: outcome.payload.slotName,
                count: warnings.length,
                summary: summaryParts.join(' '),
              },
            ),
          });
        } else {
          toggleNotification({
            type: 'success',
            message: formatMessage(
              {
                id: getTrad('notifications.pasteSuccess'),
                defaultMessage: enMessages['notifications.pasteSuccess'],
              },
              {
                label: clipLabel ?? outcome.payload.componentUid,
                slot: outcome.payload.slotName,
              },
            ),
          });
        }
      } else {
        toggleNotification({
          type: 'warning',
          message: formatMessage(
            {
              id: getTrad('notifications.pasteError'),
              defaultMessage: enMessages['notifications.pasteError'],
            },
            { error: outcome.error },
          ),
        });
      }
      return outcome;
    },
    [toggleNotification, formatMessage],
  );

  const pasteSelected = useCallback(
    async (overrides?: PasteOverrides): Promise<AdminPasteOutcome> => {
      if (!latestRef.current.canPasteForm) {
        const blocked: AdminPasteOutcome = {
          ok: false,
          reason: 'READ_ONLY_FORM',
          error:
            latestRef.current.pasteDisabledMessage ??
            enMessages['panel.pasteDisabledNoPermission'],
        };
        return handlePasteResult(blocked, selectedClip?.previewLabel);
      }
      const outcome = await controller.paste(overrides);
      return handlePasteResult(outcome, selectedClip?.previewLabel);
    },
    [controller, handlePasteResult, selectedClip],
  );

  const pasteLatest = useCallback(async (): Promise<AdminPasteOutcome> => {
    if (!latestRef.current.canPasteForm) {
      const blocked: AdminPasteOutcome = {
        ok: false,
        reason: 'READ_ONLY_FORM',
        error:
          latestRef.current.pasteDisabledMessage ??
          enMessages['panel.pasteDisabledNoPermission'],
      };
      return handlePasteResult(blocked, controller.getState().history[0]?.previewLabel);
    }
    ensureConfigLoaded();
    const outcome = await controller.pasteLatest();
    const latest = controller.getState().history[0];
    if (shouldFallbackToPasteModal(outcome)) {
      controller.openPasteModal(latest?.clipId);
      return outcome;
    }
    return handlePasteResult(outcome, latest?.previewLabel);
  }, [controller, ensureConfigLoaded, handlePasteResult]);

  const importClipJson = useCallback(
    (json: string): ImportClipboardJsonResult => {
      const result = controller.importClipJson(json);
      if (result.ok) {
        toggleNotification({
          type: 'success',
          message: formatMessage(
            {
              id: getTrad('notifications.importSuccess'),
              defaultMessage: enMessages['notifications.importSuccess'],
            },
            {
              label: result.item.previewLabel,
              uid: result.item.componentUid,
            },
          ),
        });
      }
      return result;
    },
    [controller, ensureConfigLoaded, toggleNotification, formatMessage],
  );

  const exportClipJson = useCallback(
    (clipId: string): string | null => controller.exportClipJson(clipId),
    [controller],
  );

  const openCopyModal = useCallback(() => {
    ensureConfigLoaded();
    controller.openCopyModal();
  }, [controller, ensureConfigLoaded]);

  const openPasteModal = useCallback(
    (clipId?: string) => {
      ensureConfigLoaded();
      controller.openPasteModal(clipId);
    },
    [controller, ensureConfigLoaded],
  );

  return {
    state,
    maxHistoryItems: state.maxHistoryItems,
    isCreatingEntry,
    isDirty,
    copyAvailability,
    pasteAvailability,
    pasteDisabledMessage,
    copyableBlocks,
    filteredCopyableBlocks,
    dynamicZoneBlocks,
    latestClip,
    selectedClip,
    selectedClipDrift,
    crossOriginPreview,
    compatibleSlots,
    historyCompatibility,
    targetSlotItems,
    activeWarnings,
    dismissWarnings,
    openCopyModal,
    openPasteModal,
    closeModal: useCallback(() => controller.closeModal(), [controller]),
    setSearchQuery: useCallback((q: string) => controller.setSearchQuery(q), [controller]),
    selectClip: useCallback((id: string) => controller.selectClip(id), [controller]),
    selectTargetSlot: useCallback((name: string) => controller.selectTargetSlot(name), [controller]),
    setPlacement: useCallback((p: PastePlacement) => controller.setPlacement(p), [controller]),
    setConfirmOverwrite: useCallback(
      (confirmed: boolean) => controller.setConfirmOverwrite(confirmed),
      [controller],
    ),
    copyBlock,
    pasteSelected,
    pasteLatest,
    importClipJson,
    exportClipJson,
    deleteClip: useCallback((id: string) => controller.deleteClip(id), [controller]),
    clearHistory: useCallback(() => controller.clearHistory(), [controller]),
    refreshHistory: useCallback(() => controller.refreshHistory(), [controller]),
  };
}
