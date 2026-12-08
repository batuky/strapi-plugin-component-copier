import { buildSlotPopulate } from './populate';
import type { ResolutionFailureReason } from './reference-resolution';
import { sanitizeComponentSnapshot } from './sanitizer';
import type {
  AttributeSchema,
  ClipboardItemV1,
  CopierWarning,
  DocumentStatus,
  SchemaRegistry,
  SlotKind,
  StrapiMajor,
} from './types';
import { isPlainObject, resolveMainField } from './utils';

/** Why a Copy was refused. Core returns reasons; adapters never pick HTTP statuses themselves. */
export type CopyFailureReason =
  | 'MODEL_NOT_FOUND'
  | 'SLOT_NOT_FOUND'
  | 'SLOT_KIND_MISMATCH'
  | 'INVALID_INDEX'
  | 'ENTRY_NOT_FOUND'
  | 'ITEM_NOT_FOUND'
  | 'FORBIDDEN_ENTRY'
  | 'FORBIDDEN_SLOT';

/** Every failure reason core can return, from Slot Copy and Reference Resolution. */
export type FailureReason = CopyFailureReason | ResolutionFailureReason;

export type FailureHttpStatus = 400 | 403 | 404;

/** The one table mapping failure reasons to HTTP statuses, shared by every adapter. */
export const FAILURE_HTTP_STATUS: Readonly<Record<FailureReason, FailureHttpStatus>> = {
  SLOT_KIND_MISMATCH: 400,
  INVALID_INDEX: 400,
  MODEL_NOT_FOUND: 404,
  SLOT_NOT_FOUND: 404,
  ENTRY_NOT_FOUND: 404,
  ITEM_NOT_FOUND: 404,
  FORBIDDEN_ENTRY: 403,
  FORBIDDEN_SLOT: 403,
};

export function httpStatusForFailure(reason: FailureReason): FailureHttpStatus {
  return FAILURE_HTTP_STATUS[reason];
}

export interface SlotCopyRequest {
  modelUid: string;
  slotName: string;
  slotKind: SlotKind;
  /** Item index for repeatable and Dynamic Zone slots; ignored for single slots. */
  index?: number;
  /** Client hint: the component UID the Edit View shows at `index` in a Dynamic Zone. */
  componentUid?: string;
  /** Requested locale; the fallback source locale for a localized Source Entry. */
  locale?: string | null;
  sourceOrigin: string;
}

/** Plugin configuration, read by the adapter and passed in. */
export interface SlotCopyConfig {
  maxDepth: number;
}

/**
 * The version-specific operations Slot Copy needs, implemented by each adapter for one
 * Source Entry (the adapter binds the entry id, locale, status, and the editor's permissions).
 */
export interface CopyPort {
  strapiMajor: StrapiMajor;
  registry: SchemaRegistry;
  /**
   * Fetch the raw Source Entry with the given populate under the editor's row-level permission
   * query, or null when it does not exist.
   */
  fetchSourceEntry: (populate: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  /** Row-level read check for the fetched Source Entry. */
  canReadEntry: (entry: Record<string, unknown>) => boolean | Promise<boolean>;
  /** Field-level output sanitization under the editor's permissions. */
  sanitizeOutput: (entry: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /**
   * Main Field configured in the Content Manager for a relation attribute within a component,
   * or undefined when none is configured (core falls back to the target schema's default).
   */
  mainFieldFor?: (
    componentUid: string,
    attribute: string,
  ) => Promise<string | undefined> | string | undefined;
  /** Draft/published status of the Source Entry, when the major distinguishes them. */
  sourceStatus?: DocumentStatus;
}

export type SlotCopyResult =
  | { ok: true; item: ClipboardItemV1; warnings: CopierWarning[] }
  | { ok: false; reason: CopyFailureReason; message: string };

function fail(reason: CopyFailureReason, message: string): SlotCopyResult {
  return { ok: false, reason, message };
}

function slotKindOf(attr: AttributeSchema): SlotKind | null {
  if (attr.type === 'dynamiczone') return 'dynamiczone';
  if (attr.type === 'component') return attr.repeatable === true ? 'repeatable' : 'single';
  return null;
}

function isValidIndex(index: unknown): index is number {
  return typeof index === 'number' && Number.isInteger(index) && index >= 0;
}

function persistedComponentUidAt(
  entry: Record<string, unknown>,
  slotName: string,
  index: number,
): string | undefined {
  const list = entry[slotName];
  const item = Array.isArray(list) ? list[index] : undefined;
  return isPlainObject(item) && typeof item['__component'] === 'string'
    ? item['__component']
    : undefined;
}

/**
 * Copy the persisted item at `index` of Component Slot `slotName` on a Source Entry into a
 * sanitized Clipboard Item.
 *
 * Guarantee: the returned item is the item persisted at `index`, fully populated, whatever
 * Dynamic Zone component hint the client sent.
 */
export async function copySlotItem(
  request: SlotCopyRequest,
  config: SlotCopyConfig,
  port: CopyPort,
): Promise<SlotCopyResult> {
  const { modelUid, slotName, slotKind, sourceOrigin } = request;
  const { registry, strapiMajor } = port;
  const { maxDepth } = config;

  const model = registry.contentTypes[modelUid];
  if (!model) {
    return fail('MODEL_NOT_FOUND', `Content type "${modelUid}" was not found.`);
  }

  const slotAttr = model.attributes[slotName];
  const actualKind = slotAttr ? slotKindOf(slotAttr) : null;
  if (!slotAttr || !actualKind) {
    return fail('SLOT_NOT_FOUND', `Component Slot "${slotName}" was not found on "${modelUid}".`);
  }
  if (actualKind !== slotKind) {
    return fail(
      'SLOT_KIND_MISMATCH',
      `Component Slot "${slotName}" on "${modelUid}" is ${actualKind}, not ${slotKind}.`,
    );
  }

  const index = request.index;
  const needsIndex = slotKind !== 'single';
  if (needsIndex && !isValidIndex(index)) {
    return fail(
      'INVALID_INDEX',
      `Component index "${String(index)}" is invalid for slot "${slotName}".`,
    );
  }

  const validHint =
    slotAttr.type === 'dynamiczone' &&
    typeof request.componentUid === 'string' &&
    slotAttr.components.includes(request.componentUid)
      ? request.componentUid
      : undefined;

  const mainFieldCache = new Map<string, string | undefined>();
  const preloadMainFields = async (rootComponentUids: readonly string[]) => {
    if (!port.mainFieldFor) {
      return;
    }
    const visit = async (compUid: string, depth: number, ancestors: ReadonlySet<string>) => {
      const schema = registry.components[compUid];
      if (!schema) {
        return;
      }
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(compUid);
      for (const [attrName, attr] of Object.entries(schema.attributes)) {
        if (attr.private) {
          continue;
        }
        if (attr.type === 'relation' && attr.target) {
          const cacheKey = `${compUid}::${attrName}`;
          if (!mainFieldCache.has(cacheKey)) {
            const configured = await port.mainFieldFor!(compUid, attrName);
            mainFieldCache.set(
              cacheKey,
              typeof configured === 'string' && configured.trim().length > 0
                ? configured.trim()
                : undefined,
            );
          }
        } else if (
          attr.type === 'component' &&
          !nextAncestors.has(attr.component) &&
          depth < maxDepth
        ) {
          await visit(attr.component, depth + 1, nextAncestors);
        }
      }
    };
    for (const rootUid of rootComponentUids) {
      await visit(rootUid, 0, new Set<string>());
    }
  };

  const resolveRelationMainField = (
    compUid: string,
    attrName: string,
    targetUid: string,
  ): string | undefined =>
    mainFieldCache.get(`${compUid}::${attrName}`) ??
    resolveMainField(registry.contentTypes[targetUid]);

  const initialComponentUids =
    slotAttr.type === 'component'
      ? [slotAttr.component]
      : slotAttr.type === 'dynamiczone'
        ? validHint
          ? [validHint]
          : slotAttr.components
        : [];
  await preloadMainFields(initialComponentUids);

  const populateFor = (targetUid: string | undefined) =>
    buildSlotPopulate({
      registry,
      modelUid,
      slotName,
      maxDepth,
      strapiMajor,
      resolveRelationMainField,
      ...(targetUid ? { targetComponentUids: [targetUid] } : {}),
    }).populate;

  const entryNotFound = () =>
    fail('ENTRY_NOT_FOUND', `Source Entry "${modelUid}" was not found.`);

  let entry = await port.fetchSourceEntry(populateFor(validHint));
  if (!entry) {
    return entryNotFound();
  }

  // A stale hint (e.g. an unsaved reorder in the Edit View) populated the wrong component:
  // re-fetch with the component actually persisted at that index.
  if (validHint && isValidIndex(index)) {
    const persistedUid = persistedComponentUidAt(entry, slotName, index);
    if (persistedUid && persistedUid !== validHint) {
      await preloadMainFields([persistedUid]);
      entry = await port.fetchSourceEntry(populateFor(persistedUid));
      if (!entry) {
        return entryNotFound();
      }
    }
  }

  if (!(await port.canReadEntry(entry))) {
    return fail('FORBIDDEN_ENTRY', `You do not have permission to read this "${modelUid}" entry.`);
  }

  const sanitizedEntry = await port.sanitizeOutput(entry);
  const rawSlotValue = entry[slotName];
  const slotValue = sanitizedEntry[slotName];
  if (rawSlotValue !== null && rawSlotValue !== undefined && slotValue === undefined) {
    return fail(
      'FORBIDDEN_SLOT',
      `You do not have permission to read Component Slot "${slotName}".`,
    );
  }

  let rawComponent: Record<string, unknown>;
  let componentUid: string;
  if (slotAttr.type === 'dynamiczone') {
    const candidate = Array.isArray(slotValue) ? slotValue[index as number] : undefined;
    if (!isPlainObject(candidate) || typeof candidate['__component'] !== 'string') {
      return fail(
        'ITEM_NOT_FOUND',
        `Dynamic Zone item #${String(index)} was not found in "${slotName}".`,
      );
    }
    rawComponent = candidate;
    componentUid = candidate['__component'];
  } else if (slotAttr.type === 'component' && slotKind === 'repeatable') {
    const candidate = Array.isArray(slotValue) ? slotValue[index as number] : undefined;
    if (!isPlainObject(candidate)) {
      return fail(
        'ITEM_NOT_FOUND',
        `Repeatable Component item #${String(index)} was not found in "${slotName}".`,
      );
    }
    rawComponent = candidate;
    componentUid = slotAttr.component;
  } else if (slotAttr.type === 'component' && isPlainObject(slotValue)) {
    rawComponent = slotValue;
    componentUid = slotAttr.component;
  } else {
    return fail('ITEM_NOT_FOUND', `Single Component "${slotName}" is empty on this Source Entry.`);
  }

  const { item, warnings } = sanitizeComponentSnapshot({
    registry,
    componentUid,
    rawComponent,
    strapiMajor,
    sourceOrigin,
    sourceModelUid: modelUid,
    sourceSlot: slotName,
    sourceSlotKind: slotKind,
    sourceLocale: sourceLocaleOf(
      model.pluginOptions?.i18n?.localized === true,
      entry,
      sanitizedEntry,
      request.locale,
    ),
    ...(port.sourceStatus ? { sourceStatus: port.sourceStatus } : {}),
    maxDepth,
    resolveRelationMainField,
  });

  return { ok: true, item, warnings };
}

/** A non-localized Source Entry has no source locale; a localized one has the entry's locale. */
function sourceLocaleOf(
  isLocalized: boolean,
  entry: Record<string, unknown>,
  sanitizedEntry: Record<string, unknown>,
  requestedLocale: string | null | undefined,
): string | null {
  if (!isLocalized) {
    return null;
  }
  if (typeof sanitizedEntry['locale'] === 'string') return sanitizedEntry['locale'];
  if (typeof entry['locale'] === 'string') return entry['locale'];
  return requestedLocale ?? null;
}
