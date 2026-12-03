import type { SlotKind } from './types';

export type PastePlacement =
  | { mode: 'bottom' }
  | { mode: 'top' }
  | { mode: 'after'; index: number }
  | { mode: 'overwrite' };

export type PastePlacementErrorReason =
  | 'OVERWRITE_CONFIRMATION_REQUIRED'
  | 'MAX_LIMIT_REACHED'
  | 'INVALID_PLACEMENT_INDEX';

export interface ApplyPastePlacementOptions {
  slotKind: SlotKind;
  currentValue: unknown;
  componentUid: string;
  componentData: Record<string, unknown>;
  placement: PastePlacement;
  confirmOverwrite?: boolean;
  max?: number;
}

export type ApplyPastePlacementResult =
  | {
      ok: true;
      nextValue: unknown;
      insertedIndex: number | null;
      insertedItem: Record<string, unknown>;
    }
  | {
      ok: false;
      reason: PastePlacementErrorReason;
      message: string;
    };

function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T;
  }
  const cloned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    cloned[k] = deepClone(v);
  }
  return cloned as T;
}

export function applyPastePlacement(
  options: ApplyPastePlacementOptions,
): ApplyPastePlacementResult {
  const {
    slotKind,
    currentValue,
    componentUid,
    componentData,
    placement,
    confirmOverwrite = false,
    max,
  } = options;

  const clonedData = deepClone(componentData);

  if (slotKind === 'single') {
    const isPopulated = currentValue !== null && currentValue !== undefined;
    if (isPopulated && !confirmOverwrite) {
      return {
        ok: false,
        reason: 'OVERWRITE_CONFIRMATION_REQUIRED',
        message:
          'Single Component slot already contains data; explicit overwrite confirmation is required.',
      };
    }

    const insertedItem = { ...clonedData };
    delete insertedItem['__component'];

    return {
      ok: true,
      nextValue: insertedItem,
      insertedIndex: null,
      insertedItem,
    };
  }

  // Repeatable Component or Dynamic Zone
  const list = Array.isArray(currentValue) ? [...currentValue] : [];

  if (max !== undefined && list.length >= max) {
    return {
      ok: false,
      reason: 'MAX_LIMIT_REACHED',
      message: `Component Slot has reached its maximum limit of ${max} item(s).`,
    };
  }

  let insertedIndex: number;
  if (placement.mode === 'top') {
    insertedIndex = 0;
  } else if (placement.mode === 'after') {
    if (
      !Number.isInteger(placement.index) ||
      placement.index < 0 ||
      placement.index >= list.length
    ) {
      return {
        ok: false,
        reason: 'INVALID_PLACEMENT_INDEX',
        message: `Placement index ${placement.index} is out of bounds for slot with ${list.length} item(s).`,
      };
    }
    insertedIndex = placement.index + 1;
  } else {
    // 'bottom' (or fallback)
    insertedIndex = list.length;
  }

  const insertedItem: Record<string, unknown> =
    slotKind === 'dynamiczone'
      ? { __component: componentUid, ...clonedData }
      : (() => {
          const item = { ...clonedData };
          delete item['__component'];
          return item;
        })();

  const nextValue = [
    ...list.slice(0, insertedIndex),
    insertedItem,
    ...list.slice(insertedIndex),
  ];

  return {
    ok: true,
    nextValue,
    insertedIndex,
    insertedItem,
  };
}
