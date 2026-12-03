import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import {
  useCMEditViewDataManager,
  useFetchClient,
  useNotification,
} from '@strapi/helper-plugin';
import {
  createClipboardHistoryStore,
  createCopierController,
  getComponentSlots,
  summarizeComponentForPicker,
  type ClipboardItemV1,
  type CopierController,
  type CopierControllerState,
  type CopierEntryContext,
  type CopierTransport,
  type CopyActionResult,
  type CopyResponse,
  type PasteOverrides,
  type PasteOutcome,
  type PastePlacement,
  type ResolveResponse,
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
  index: number;
  componentUid: string;
  displayName: string;
  previewLabel: string;
  counts: {
    nested: number;
    media: number;
    relations: number;
  };
}

export interface UseComponentCopierResult {
  state: CopierControllerState;
  isCreatingEntry: boolean;
  isDirty: boolean;
  copyAvailability: ReturnType<CopierController['getCopyAvailability']>;
  dynamicZoneBlocks: CopyableSlotBlock[];
  filteredDynamicZoneBlocks: CopyableSlotBlock[];
  selectedClip: ClipboardItemV1 | null;
  crossOriginPreview: CrossOriginPreviewInfo | null;
  compatibleSlots: SlotCompatibilityResult[];
  targetSlotItems: CopyableSlotBlock[];
  openCopyModal: () => void;
  openPasteModal: (clipId?: string) => void;
  closeModal: () => void;
  setSearchQuery: (query: string) => void;
  selectClip: (clipId: string) => void;
  selectTargetSlot: (slotName: string) => void;
  setPlacement: (placement: PastePlacement) => void;
  copyBlock: (slotName: string, index: number, slotKind?: SlotKind) => Promise<CopyActionResult>;
  pasteSelected: (overrides?: PasteOverrides) => Promise<PasteOutcome>;
  pasteLatest: () => Promise<PasteOutcome>;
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

export function useComponentCopier(): UseComponentCopierResult {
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

  useEffect(() => {
    const unsubscribe = controller.subscribe((next) => {
      setState(next);
    });
    return unsubscribe;
  }, [controller]);

  const dynamicZoneBlocks = useMemo<CopyableSlotBlock[]>(() => {
    const items: CopyableSlotBlock[] = [];
    for (const slot of slots) {
      if (slot.kind !== 'dynamiczone') {
        continue;
      }
      const rawList = modifiedData?.[slot.name];
      if (!Array.isArray(rawList)) {
        continue;
      }
      for (let i = 0; i < rawList.length; i += 1) {
        const rawItem = rawList[i];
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

  const filteredDynamicZoneBlocks = useMemo(() => {
    const query = state.searchQuery.trim().toLowerCase();
    if (!query) {
      return dynamicZoneBlocks;
    }
    return dynamicZoneBlocks.filter((block) => {
      const indexText = `#${block.index + 1}`;
      return (
        indexText.includes(query) ||
        block.componentUid.toLowerCase().includes(query) ||
        block.displayName.toLowerCase().includes(query) ||
        block.previewLabel.toLowerCase().includes(query) ||
        block.slotName.toLowerCase().includes(query)
      );
    });
  }, [dynamicZoneBlocks, state.searchQuery]);

  const selectedClip = useMemo(() => {
    if (state.history.length === 0) {
      return null;
    }
    if (!state.selectedClipId) {
      return state.history[0] ?? null;
    }
    return state.history.find((c) => c.clipId === state.selectedClipId) ?? state.history[0] ?? null;
  }, [state.history, state.selectedClipId]);

  const crossOriginPreview = useMemo(
    () => getCrossOriginPreviewInfo(selectedClip, currentOrigin),
    [selectedClip, currentOrigin],
  );

  const compatibleSlots = useMemo(() => {
    if (!selectedClip) {
      return [];
    }
    return controller.getCompatibleSlots(selectedClip.clipId);
  }, [controller, selectedClip, targetSchema, slotValues]);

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
    return dynamicZoneBlocks.filter((b) => b.slotName === effectiveTargetSlot);
  }, [dynamicZoneBlocks, effectiveTargetSlot]);

  const copyAvailability = controller.getCopyAvailability();

  const copyBlock = useCallback(
    async (
      slotName: string,
      index: number,
      slotKind: SlotKind = 'dynamiczone',
    ): Promise<CopyActionResult> => {
      const result = await controller.copySlotItem({ slotName, slotKind, index });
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
        if (outcome.payload.warnings.length > 0) {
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
                count: outcome.payload.warnings.length,
                summary: outcome.payload.warnings.map((w) => w.message).join(' '),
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

  return {
    state,
    isCreatingEntry,
    isDirty,
    copyAvailability,
    dynamicZoneBlocks,
    filteredDynamicZoneBlocks,
    selectedClip,
    crossOriginPreview,
    compatibleSlots,
    targetSlotItems,
    openCopyModal: useCallback(() => controller.openCopyModal(), [controller]),
    openPasteModal: useCallback((clipId?: string) => controller.openPasteModal(clipId), [controller]),
    closeModal: useCallback(() => controller.closeModal(), [controller]),
    setSearchQuery: useCallback((q: string) => controller.setSearchQuery(q), [controller]),
    selectClip: useCallback((id: string) => controller.selectClip(id), [controller]),
    selectTargetSlot: useCallback((name: string) => controller.selectTargetSlot(name), [controller]),
    setPlacement: useCallback((p: PastePlacement) => controller.setPlacement(p), [controller]),
    copyBlock,
    pasteSelected,
    pasteLatest,
    deleteClip: useCallback((id: string) => controller.deleteClip(id), [controller]),
    clearHistory: useCallback(() => controller.clearHistory(), [controller]),
    refreshHistory: useCallback(() => controller.refreshHistory(), [controller]),
  };
}
