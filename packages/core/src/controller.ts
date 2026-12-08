import type { ClipboardHistoryStore, ImportClipboardJsonResult } from './clipboard';
import {
  checkSlotCompatibility,
  findCompatibleSlots,
  reconcileSchemaDrift,
  type SlotCompatibilityResult,
} from './compatibility';
import { applyPastePlacement, type PastePlacement } from './placement';
import { applyOriginGuard } from './references';
import type {
  ClipboardItemV1,
  ContentTypeSchema,
  CopierWarning,
  DocumentStatus,
  ExternalRef,
  SchemaRegistry,
  SlotKind,
} from './types';

export interface CopyRequest {
  modelUid: string;
  slotName: string;
  slotKind: SlotKind;
  index?: number;
  componentUid?: string;
  locale: string | null;
  status?: DocumentStatus;
  sourceOrigin: string;
}

export interface CopyResponse {
  item: ClipboardItemV1;
  warnings: CopierWarning[];
  maxHistoryItems?: number;
}

export interface ResolveRequest {
  targetModelUid: string;
  componentUid?: string;
  sourceLocale: string | null;
  targetLocale: string | null;
  targetStatus?: DocumentStatus;
  externalRefs: ExternalRef[];
}

export interface ResolveResponse {
  resolvedRefs: ExternalRef[];
  warnings: CopierWarning[];
}

export interface CopierTransport {
  copyComponent(request: CopyRequest): Promise<CopyResponse>;
  resolveReferences(request: ResolveRequest): Promise<ResolveResponse>;
}

export interface CopierEntryContext {
  modelUid: string;
  targetSchema: ContentTypeSchema;
  registry: SchemaRegistry;
  isCreatingEntry: boolean;
  isDirty: boolean;
  currentLocale: string | null;
  currentStatus?: DocumentStatus;
  slotValues: Record<string, unknown>;
  initialSlotValues?: Record<string, unknown>;
}

export interface FormatComponentParams {
  registry: SchemaRegistry;
  componentUid: string;
  slotName: string;
  slotKind: SlotKind;
  data: Record<string, unknown>;
  resolvedRefs: ExternalRef[];
  currentSlotValue: unknown;
  initialSlotValue?: unknown;
}

export interface PreparedPastePayload {
  slotName: string;
  slotKind: SlotKind;
  componentUid: string;
  nextSlotValue: unknown;
  insertedIndex: number | null;
  insertedItem: Record<string, unknown>;
  data: Record<string, unknown>;
  resolvedRefs: ExternalRef[];
  placement: PastePlacement;
  warnings: CopierWarning[];
  isCrossOrigin: boolean;
}

export interface CopierControllerOptions {
  historyStore: ClipboardHistoryStore;
  currentOrigin: string;
  getContext: () => CopierEntryContext;
  transport: CopierTransport;
  formatComponentForForm?: (params: FormatComponentParams) => Record<string, unknown>;
  onInjectPaste: (payload: PreparedPastePayload) => void;
  maxDepth?: number;
}

export interface CopyAvailability {
  canCopy: boolean;
  disabledReason?: 'CREATING_ENTRY';
  warnUnsavedChanges: boolean;
}

export interface PasteSummary {
  slotName: string;
  slotKind: SlotKind;
  componentUid: string;
  insertedIndex: number | null;
  warnings: CopierWarning[];
  isCrossOrigin: boolean;
}

export interface CopierControllerState {
  modal: 'closed' | 'copy' | 'paste';
  searchQuery: string;
  history: ClipboardItemV1[];
  maxHistoryItems: number;
  selectedClipId: string | null;
  selectedTargetSlot: string | null;
  placement: PastePlacement;
  confirmOverwrite: boolean;
  busy: 'idle' | 'copying' | 'resolving' | 'pasting';
  lastError: string | null;
  lastWarnings: CopierWarning[];
  lastCopyResult: CopyResponse | null;
  lastPasteSummary: PasteSummary | null;
}

export type CopyActionResult =
  | { ok: true; item: ClipboardItemV1; warnings: CopierWarning[] }
  | { ok: false; error: string };

export type PasteFailureReason =
  | 'EMPTY_CLIPBOARD'
  | 'CLIP_NOT_FOUND'
  | 'NO_COMPATIBLE_SLOT'
  | 'TARGET_SLOT_REQUIRED'
  | 'SLOT_NOT_FOUND'
  | 'INCOMPATIBLE_COMPONENT'
  | 'MAX_LIMIT_REACHED'
  | 'OVERWRITE_CONFIRMATION_REQUIRED'
  | 'INVALID_PLACEMENT_INDEX'
  | 'RESOLVE_FAILED';

export type PasteOutcome =
  | { ok: true; payload: PreparedPastePayload }
  | { ok: false; reason: PasteFailureReason; error: string };

/**
 * Returns true when a failed Paste Latest attempt can be resolved in the Paste
 * modal (choosing among compatible Component Slots or confirming overwrite).
 */
export function shouldFallbackToPasteModal(outcome: PasteOutcome): boolean {
  return (
    !outcome.ok &&
    (outcome.reason === 'TARGET_SLOT_REQUIRED' ||
      outcome.reason === 'OVERWRITE_CONFIRMATION_REQUIRED')
  );
}

export interface PasteOverrides {
  clipId?: string;
  slotName?: string;
  placement?: PastePlacement;
  confirmOverwrite?: boolean;
}

export interface CopierController {
  getState(): CopierControllerState;
  subscribe(listener: (state: CopierControllerState) => void): () => void;
  getCopyAvailability(): CopyAvailability;
  getCompatibleSlots(clipId?: string): SlotCompatibilityResult[];
  openCopyModal(): void;
  openPasteModal(clipId?: string): void;
  closeModal(): void;
  setSearchQuery(query: string): void;
  selectClip(clipId: string): void;
  selectTargetSlot(slotName: string): void;
  setPlacement(placement: PastePlacement): void;
  setConfirmOverwrite(confirmed: boolean): void;
  copySlotItem(params: {
    slotName: string;
    slotKind: SlotKind;
    index?: number;
    componentUid?: string;
  }): Promise<CopyActionResult>;
  paste(overrides?: PasteOverrides): Promise<PasteOutcome>;
  pasteLatest(): Promise<PasteOutcome>;
  importClipJson(json: string): ImportClipboardJsonResult;
  exportClipJson(clipId: string): string | null;
  deleteClip(clipId: string): void;
  clearHistory(): void;
  refreshHistory(): void;
  setMaxHistoryItems(maxHistoryItems: number): void;
}

export function createCopierController(options: CopierControllerOptions): CopierController {
  const {
    historyStore,
    currentOrigin,
    getContext,
    transport,
    formatComponentForForm,
    onInjectPaste,
    maxDepth,
  } = options;

  const listeners = new Set<(state: CopierControllerState) => void>();

  const initialHistory = historyStore.list();
  let state: CopierControllerState = {
    modal: 'closed',
    searchQuery: '',
    history: initialHistory,
    maxHistoryItems: historyStore.getMaxHistoryItems(),
    selectedClipId: initialHistory[0]?.clipId ?? null,
    selectedTargetSlot: null,
    placement: { mode: 'bottom' },
    confirmOverwrite: false,
    busy: 'idle',
    lastError: null,
    lastWarnings: [],
    lastCopyResult: null,
    lastPasteSummary: null,
  };

  function emit(patch: Partial<CopierControllerState>): void {
    state = { ...state, ...patch };
    for (const listener of listeners) {
      listener(state);
    }
  }

  function resolveCompatibleSlotsForClip(clip: ClipboardItemV1 | null): SlotCompatibilityResult[] {
    if (!clip) {
      return [];
    }
    const ctx = getContext();
    return findCompatibleSlots({
      targetSchema: ctx.targetSchema,
      componentUid: clip.componentUid,
      currentSlotValues: ctx.slotValues,
    });
  }

  function autoSelectSlotForClip(clip: ClipboardItemV1 | null): {
    slotName: string | null;
    placement: PastePlacement;
  } {
    const slots = resolveCompatibleSlotsForClip(clip);
    const compatibleSlots = slots.filter((s) => s.compatible);
    if (compatibleSlots.length === 1 && compatibleSlots[0]) {
      const only = compatibleSlots[0];
      return {
        slotName: only.slotName,
        placement: only.slotKind === 'single' ? { mode: 'overwrite' } : { mode: 'bottom' },
      };
    }
    return {
      slotName: null,
      placement: { mode: 'bottom' },
    };
  }

  function getSelectedClip(clipIdOverride?: string): ClipboardItemV1 | null {
    const id = clipIdOverride ?? state.selectedClipId;
    if (!id) {
      return state.history[0] ?? null;
    }
    return state.history.find((c) => c.clipId === id) ?? null;
  }

  function failPaste(reason: PasteFailureReason, error: string): PasteOutcome {
    emit({ busy: 'idle', lastError: error, history: historyStore.list() });
    return { ok: false, reason, error };
  }

  return {
    getState(): CopierControllerState {
      return state;
    },

    subscribe(listener: (nextState: CopierControllerState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getCopyAvailability(): CopyAvailability {
      const ctx = getContext();
      if (ctx.isCreatingEntry) {
        return {
          canCopy: false,
          disabledReason: 'CREATING_ENTRY',
          warnUnsavedChanges: false,
        };
      }
      return {
        canCopy: true,
        warnUnsavedChanges: ctx.isDirty,
      };
    },

    getCompatibleSlots(clipId?: string): SlotCompatibilityResult[] {
      const clip = getSelectedClip(clipId);
      return resolveCompatibleSlotsForClip(clip);
    },

    openCopyModal(): void {
      emit({
        modal: 'copy',
        searchQuery: '',
        lastError: null,
      });
    },

    openPasteModal(clipId?: string): void {
      const latestHistory = historyStore.list();
      const targetClipId = clipId ?? state.selectedClipId ?? latestHistory[0]?.clipId ?? null;
      const clip = latestHistory.find((c) => c.clipId === targetClipId) ?? latestHistory[0] ?? null;
      const auto = autoSelectSlotForClip(clip);

      emit({
        modal: 'paste',
        searchQuery: '',
        history: latestHistory,
        selectedClipId: clip?.clipId ?? null,
        selectedTargetSlot: auto.slotName,
        placement: auto.placement,
        confirmOverwrite: false,
        lastError: null,
      });
    },

    closeModal(): void {
      emit({
        modal: 'closed',
        searchQuery: '',
        lastError: null,
      });
    },

    setSearchQuery(query: string): void {
      emit({ searchQuery: query });
    },

    selectClip(clipId: string): void {
      const clip = state.history.find((c) => c.clipId === clipId) ?? null;
      const auto = autoSelectSlotForClip(clip);
      emit({
        selectedClipId: clip ? clip.clipId : null,
        selectedTargetSlot: auto.slotName,
        placement: auto.placement,
        confirmOverwrite: false,
        lastError: null,
      });
    },

    selectTargetSlot(slotName: string): void {
      const ctx = getContext();
      const clip = getSelectedClip();
      const slotCheck = clip
        ? checkSlotCompatibility({
            targetSchema: ctx.targetSchema,
            slotName,
            componentUid: clip.componentUid,
            currentSlotValue: ctx.slotValues[slotName],
          })
        : null;

      emit({
        selectedTargetSlot: slotName,
        placement: slotCheck?.slotKind === 'single' ? { mode: 'overwrite' } : { mode: 'bottom' },
        confirmOverwrite: false,
        lastError: null,
      });
    },

    setPlacement(placement: PastePlacement): void {
      emit({ placement, lastError: null });
    },

    setConfirmOverwrite(confirmed: boolean): void {
      emit({ confirmOverwrite: confirmed, lastError: null });
    },

    async copySlotItem(params: {
      slotName: string;
      slotKind: SlotKind;
      index?: number;
      componentUid?: string;
    }): Promise<CopyActionResult> {
      const ctx = getContext();
      if (ctx.isCreatingEntry) {
        const error = 'Save the entry before copying components from it.';
        emit({ lastError: error });
        return { ok: false, error };
      }

      emit({ busy: 'copying', lastError: null });

      try {
        const response = await transport.copyComponent({
          modelUid: ctx.modelUid,
          slotName: params.slotName,
          slotKind: params.slotKind,
          ...(params.index !== undefined ? { index: params.index } : {}),
          ...(params.componentUid !== undefined ? { componentUid: params.componentUid } : {}),
          locale: ctx.currentLocale,
          ...(ctx.currentStatus !== undefined ? { status: ctx.currentStatus } : {}),
          sourceOrigin: currentOrigin,
        });

        if (
          typeof response.maxHistoryItems === 'number' &&
          Number.isFinite(response.maxHistoryItems) &&
          response.maxHistoryItems >= 1
        ) {
          historyStore.setMaxHistoryItems(response.maxHistoryItems);
        }

        const added = historyStore.add(response.item);
        const combinedWarnings = [...response.warnings, ...added.warnings];

        emit({
          busy: 'idle',
          history: added.items,
          maxHistoryItems: historyStore.getMaxHistoryItems(),
          selectedClipId: response.item.clipId,
          lastCopyResult: { item: response.item, warnings: combinedWarnings },
          lastWarnings: combinedWarnings,
          lastError: null,
        });

        return { ok: true, item: response.item, warnings: combinedWarnings };
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Failed to copy component.';
        emit({ busy: 'idle', lastError: error });
        return { ok: false, error };
      }
    },

    async paste(overrides: PasteOverrides = {}): Promise<PasteOutcome> {
      const latestHistory = historyStore.list();
      if (latestHistory.length === 0) {
        return failPaste('EMPTY_CLIPBOARD', 'Clipboard History is empty.');
      }

      const clipId = overrides.clipId ?? state.selectedClipId ?? latestHistory[0]?.clipId;
      const clip = latestHistory.find((c) => c.clipId === clipId);
      if (!clip) {
        return failPaste('CLIP_NOT_FOUND', `Clipboard Item "${String(clipId)}" was not found.`);
      }

      const ctx = getContext();
      const allCandidateSlots = findCompatibleSlots({
        targetSchema: ctx.targetSchema,
        componentUid: clip.componentUid,
        currentSlotValues: ctx.slotValues,
      });

      let targetSlotName = overrides.slotName ?? state.selectedTargetSlot;
      if (!targetSlotName) {
        if (allCandidateSlots.length === 0) {
          return failPaste(
            'NO_COMPATIBLE_SLOT',
            `Target Entry "${ctx.modelUid}" has no Component Slot compatible with "${clip.componentUid}".`,
          );
        }
        const compatibleSlots = allCandidateSlots.filter((s) => s.compatible);
        if (compatibleSlots.length === 1 && compatibleSlots[0]) {
          targetSlotName = compatibleSlots[0].slotName;
        } else if (compatibleSlots.length > 1) {
          return failPaste(
            'TARGET_SLOT_REQUIRED',
            `Multiple Component Slots accept "${clip.componentUid}" (${compatibleSlots.map((s) => s.slotName).join(', ')}); please select a target slot.`,
          );
        } else {
          // Candidate slot(s) exist for this UID, but blocked (e.g., max limit reached)
          const firstBlocked = allCandidateSlots[0]!;
          return failPaste(
            firstBlocked.blockedReason ?? 'INCOMPATIBLE_COMPONENT',
            firstBlocked.message ?? `Component Slot "${firstBlocked.slotName}" cannot accept "${clip.componentUid}".`,
          );
        }
      }

      const currentSlotValue = ctx.slotValues[targetSlotName];
      const slotCheck = checkSlotCompatibility({
        targetSchema: ctx.targetSchema,
        slotName: targetSlotName,
        componentUid: clip.componentUid,
        currentSlotValue,
      });

      if (!slotCheck.compatible || !slotCheck.slotKind) {
        return failPaste(
          slotCheck.blockedReason ?? 'INCOMPATIBLE_COMPONENT',
          slotCheck.message ?? `Component Slot "${targetSlotName}" is not compatible with "${clip.componentUid}".`,
        );
      }

      const confirmOverwrite = overrides.confirmOverwrite ?? state.confirmOverwrite;
      if (slotCheck.requiresOverwriteConfirmation && !confirmOverwrite) {
        return failPaste(
          'OVERWRITE_CONFIRMATION_REQUIRED',
          `Single Component slot "${targetSlotName}" already contains data; confirm overwrite before pasting.`,
        );
      }

      const warnings: CopierWarning[] = [];

      // 1. Reconcile Schema Drift against target schema
      const drift = reconcileSchemaDrift({
        registry: ctx.registry,
        componentUid: clip.componentUid,
        data: clip.data,
        externalRefs: clip.externalRefs,
        ...(maxDepth !== undefined ? { maxDepth } : {}),
      });
      warnings.push(...drift.warnings);

      // 2. Apply Origin Guard (ADR-0004)
      const originGuard = applyOriginGuard({
        item: clip,
        currentOrigin,
        externalRefs: drift.externalRefs,
      });
      warnings.push(...originGuard.warnings);

      // 3. Same-origin server /resolve batch check for non-empty External References
      let resolvedRefs: ExternalRef[] = originGuard.externalRefs;
      if (!originGuard.isCrossOrigin && originGuard.externalRefs.length > 0) {
        emit({ busy: 'resolving', lastError: null });
        try {
          const resolveRes = await transport.resolveReferences({
            targetModelUid: ctx.modelUid,
            componentUid: clip.componentUid,
            sourceLocale: clip.sourceLocale,
            targetLocale: ctx.currentLocale,
            ...(ctx.currentStatus !== undefined ? { targetStatus: ctx.currentStatus } : {}),
            externalRefs: originGuard.externalRefs,
          });
          resolvedRefs = resolveRes.resolvedRefs;
          warnings.push(...resolveRes.warnings);
        } catch (err) {
          const error =
            err instanceof Error ? err.message : 'Failed to resolve External References.';
          return failPaste('RESOLVE_FAILED', error);
        }
      }

      // 4. Format component for target Strapi version form state
      emit({ busy: 'pasting', lastError: null });
      const formattedData = formatComponentForForm
        ? formatComponentForForm({
            registry: ctx.registry,
            componentUid: clip.componentUid,
            slotName: targetSlotName,
            slotKind: slotCheck.slotKind,
            data: drift.data,
            resolvedRefs,
            currentSlotValue,
            ...(ctx.initialSlotValues !== undefined
              ? { initialSlotValue: ctx.initialSlotValues[targetSlotName] }
              : {}),
          })
        : drift.data;

      // 5. Compute Paste Placement mutation
      const placement: PastePlacement =
        overrides.placement ??
        (slotCheck.slotKind === 'single' ? { mode: 'overwrite' } : state.placement);

      const placed = applyPastePlacement({
        slotKind: slotCheck.slotKind,
        currentValue: currentSlotValue,
        componentUid: clip.componentUid,
        componentData: formattedData,
        placement,
        confirmOverwrite,
        max: slotCheck.max,
      });

      if (!placed.ok) {
        return failPaste(placed.reason, placed.message);
      }

      const payload: PreparedPastePayload = {
        slotName: targetSlotName,
        slotKind: slotCheck.slotKind,
        componentUid: clip.componentUid,
        nextSlotValue: placed.nextValue,
        insertedIndex: placed.insertedIndex,
        insertedItem: placed.insertedItem,
        data: drift.data,
        resolvedRefs,
        placement,
        warnings,
        isCrossOrigin: originGuard.isCrossOrigin,
      };

      onInjectPaste(payload);

      emit({
        modal: 'closed',
        busy: 'idle',
        history: latestHistory,
        confirmOverwrite: false,
        lastError: null,
        lastWarnings: warnings,
        lastPasteSummary: {
          slotName: targetSlotName,
          slotKind: slotCheck.slotKind,
          componentUid: clip.componentUid,
          insertedIndex: placed.insertedIndex,
          warnings,
          isCrossOrigin: originGuard.isCrossOrigin,
        },
      });

      return { ok: true, payload };
    },

    async pasteLatest(): Promise<PasteOutcome> {
      const latest = historyStore.getLatest();
      if (!latest) {
        return failPaste('EMPTY_CLIPBOARD', 'Clipboard History is empty.');
      }
      return this.paste({
        clipId: latest.clipId,
        placement: { mode: 'bottom' },
      });
    },

    importClipJson(json: string): ImportClipboardJsonResult {
      const res = historyStore.importJson(json);
      if (!res.ok) {
        emit({ lastError: res.error });
        return res;
      }
      const auto = autoSelectSlotForClip(res.item);
      emit({
        history: res.items,
        selectedClipId: res.item.clipId,
        selectedTargetSlot: auto.slotName,
        placement: auto.placement,
        confirmOverwrite: false,
        lastWarnings: res.warnings,
        lastError: null,
      });
      return res;
    },

    exportClipJson(clipId: string): string | null {
      return historyStore.exportJson(clipId);
    },

    deleteClip(clipId: string): void {
      const next = historyStore.remove(clipId);
      const nextSelected =
        state.selectedClipId === clipId ? (next[0]?.clipId ?? null) : state.selectedClipId;
      emit({
        history: next,
        selectedClipId: nextSelected,
        lastError: null,
      });
    },

    clearHistory(): void {
      historyStore.clear();
      emit({
        history: [],
        selectedClipId: null,
        selectedTargetSlot: null,
        confirmOverwrite: false,
        lastError: null,
      });
    },

    refreshHistory(): void {
      const next = historyStore.list();
      const stillExists = next.some((c) => c.clipId === state.selectedClipId);
      emit({
        history: next,
        maxHistoryItems: historyStore.getMaxHistoryItems(),
        selectedClipId: stillExists ? state.selectedClipId : (next[0]?.clipId ?? null),
      });
    },

    setMaxHistoryItems(maxHistoryItems: number): void {
      const next = historyStore.setMaxHistoryItems(maxHistoryItems);
      const stillExists = next.some((c) => c.clipId === state.selectedClipId);
      emit({
        history: next,
        maxHistoryItems: historyStore.getMaxHistoryItems(),
        selectedClipId: stillExists ? state.selectedClipId : (next[0]?.clipId ?? null),
      });
    },
  };
}
