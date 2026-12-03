import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import {
  useCMEditViewDataManager,
  useFetchClient,
  useNotification,
} from '@strapi/helper-plugin';
import {
  CLIPBOARD_STORAGE_KEY,
  DEFAULT_MAX_HISTORY_ITEMS,
  createClipboardHistoryStore,
  createCopierController,
  findCompatibleSlots,
  getComponentSlots,
  reconcileSchemaDrift,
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
  type StorageAdapter,
} from '@strapi-plugin-component-copier/core';
import { PLUGIN_ID } from '../pluginId';
import enMessages from '../translations/en.json';
import { isDeepEqual } from '../utils/dirty';
import {
  extractComponentMetadatas,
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

export interface UseComponentCopierResult {
  state: CopierControllerState;
  maxHistoryItems: number;
  isCreatingEntry: boolean;
  isDirty: boolean;
  copyAvailability: ReturnType<CopierController['getCopyAvailability']>;
  copyableBlocks: CopyableSlotBlock[];
  filteredCopyableBlocks: CopyableSlotBlock[];
  dynamicZoneBlocks: CopyableSlotBlock[];
  filteredDynamicZoneBlocks: CopyableSlotBlock[];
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
  copyBlock: (slotName: string, index?: number, slotKind?: SlotKind) => Promise<CopyActionResult>;
  pasteSelected: (overrides?: PasteOverrides) => Promise<PasteOutcome>;
  pasteLatest: () => Promise<PasteOutcome>;
  importClipJson: (json: string) => ImportClipboardJsonResult;
  exportClipJson: (clipId: string) => string | null;
  deleteClip: (clipId: string) => void;
  clearHistory: () => void;
  refreshHistory: () => void;
}

function createSafeBrowserStorage(): StorageAdapter {
  const memory = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage.getItem(key);
        }
      } catch {
        // Fallback to memory storage when localStorage is blocked
      }
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(key, value);
          return;
        }
      } catch {
        // Re-throw QuotaExceededError if localStorage rejected write?
        // Only fall back when localStorage itself is unavailable.
        if (typeof window !== 'undefined' && window.localStorage) {
          throw new Error('Storage quota exceeded');
        }
      }
      memory.set(key, value);
    },
    removeItem(key: string): void {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem(key);
          return;
        }
      } catch {
        // Fallback
      }
      memory.delete(key);
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function useComponentCopier(
  options: UseComponentCopierOptions = {},
): UseComponentCopierResult {
  const maxHistoryItems = options.maxHistoryItems ?? DEFAULT_MAX_HISTORY_ITEMS;
  const {
    modifiedData,
    initialData,
    layout,
    allLayoutData,
    slug,
    isCreatingEntry,
    onChange,
  } = useCMEditViewDataManager();
  const { post } = useFetchClient();
  const toggleNotification = useNotification();
  const { formatMessage } = useIntl();

  const { targetSchema, registry } = useMemo(
    () => buildSchemaRegistryFromLayout(layout, allLayoutData),
    [layout, allLayoutData],
  );

  const componentMetadatas = useMemo(
    () => extractComponentMetadatas(allLayoutData?.components),
    [allLayoutData?.components],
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

  const currentLocale =
    typeof modifiedData?.['locale'] === 'string' ? modifiedData['locale'] : null;

  const entryId = modifiedData?.['id'] as string | number | undefined;
  const modelUid = layout?.uid ?? slug;

  const latestRef = useRef({
    modelUid,
    entryId,
    targetSchema,
    registry,
    componentMetadatas,
    isCreatingEntry,
    isDirty,
    currentLocale,
    slotValues,
    modifiedData,
    initialData,
    onChange,
    post,
  });

  latestRef.current = {
    modelUid,
    entryId,
    targetSchema,
    registry,
    componentMetadatas,
    isCreatingEntry,
    isDirty,
    currentLocale,
    slotValues,
    modifiedData,
    initialData,
    onChange,
    post,
  };

  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost';

  const controllerRef = useRef<CopierController | null>(null);
  if (!controllerRef.current) {
    const historyStore = createClipboardHistoryStore({
      storage: createSafeBrowserStorage(),
      maxHistoryItems,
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
          locale: request.locale,
          sourceOrigin: request.sourceOrigin,
        });
        return response.data;
      },
      async resolveReferences(request) {
        const cur = latestRef.current;
        const response = await cur.post<ResolveResponse>(`/${PLUGIN_ID}/resolve`, {
          targetModelUid: request.targetModelUid,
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
        };
      },
      transport,
      formatComponentForForm: ({ componentUid, slotName, slotKind, data, resolvedRefs }) => {
        const cur = latestRef.current;
        return formatComponentForV4Form({
          registry: cur.registry,
          componentUid,
          slotKind,
          data,
          resolvedRefs,
          componentMetadatas: cur.componentMetadatas,
          modifiedSlotValue: cur.modifiedData?.[slotName],
          initialSlotValue: cur.initialData?.[slotName],
        });
      },
      onInjectPaste: (payload) => {
        const cur = latestRef.current;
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
  const [state, setState] = useState<CopierControllerState>(() => controller.getState());
  const [warningsDismissed, setWarningsDismissed] = useState(false);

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

  const filteredDynamicZoneBlocks = useMemo(
    () => filterBlocksByQuery(dynamicZoneBlocks, state.searchQuery),
    [dynamicZoneBlocks, state.searchQuery, filterBlocksByQuery],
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
    ): Promise<CopyActionResult> => {
      const result = await controller.copySlotItem({
        slotName,
        slotKind,
        ...(slotKind !== 'single' && index !== undefined ? { index } : {}),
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
    [controller, toggleNotification, formatMessage],
  );

  const handlePasteResult = useCallback(
    (outcome: PasteOutcome, clipLabel?: string): PasteOutcome => {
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
    async (overrides?: PasteOverrides): Promise<PasteOutcome> => {
      const outcome = await controller.paste(overrides);
      return handlePasteResult(outcome, selectedClip?.previewLabel);
    },
    [controller, handlePasteResult, selectedClip],
  );

  const pasteLatest = useCallback(async (): Promise<PasteOutcome> => {
    const latest = controller.getState().history[0];
    const outcome = await controller.pasteLatest();
    return handlePasteResult(outcome, latest?.previewLabel);
  }, [controller, handlePasteResult]);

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
    [controller, toggleNotification, formatMessage],
  );

  const exportClipJson = useCallback(
    (clipId: string): string | null => controller.exportClipJson(clipId),
    [controller],
  );

  return {
    state,
    maxHistoryItems,
    isCreatingEntry,
    isDirty,
    copyAvailability,
    copyableBlocks,
    filteredCopyableBlocks,
    dynamicZoneBlocks,
    filteredDynamicZoneBlocks,
    latestClip,
    selectedClip,
    selectedClipDrift,
    crossOriginPreview,
    compatibleSlots,
    historyCompatibility,
    targetSlotItems,
    activeWarnings,
    dismissWarnings,
    openCopyModal: useCallback(() => controller.openCopyModal(), [controller]),
    openPasteModal: useCallback((clipId?: string) => controller.openPasteModal(clipId), [controller]),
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
