import type { AttributeSchema } from './types';
import { isPlainObject } from './utils';

export interface PermissionQueryMergeOptions {
  /** The query returned by `permissionChecker.sanitizedQuery.read(...)`. */
  permissionQuery: Record<string, unknown>;
  /** The plugin's own targeted populate tree (e.g. from `buildSlotPopulate`), if any. */
  ownPopulate?: Record<string, unknown>;
  /** Optional model attributes from the SchemaRegistry, used to expand `populate: '*'` without narrowing. */
  modelAttributes?: Record<string, AttributeSchema>;
}

export interface MergedPermissionQuery {
  /**
   * Ready-to-run query params: all non-populate keys from `permissionQuery` (such as `filters`,
   * `locale`, `status`) combined with the merged `populate` (when non-empty).
   */
  query: Record<string, unknown>;
  /**
   * The merged populate value (`Record<string, unknown>`, `'*'`, or `undefined` when neither side
   * requested any populate).
   */
  populate: Record<string, unknown> | '*' | undefined;
  /**
   * Returns a copy of `entry` with every field populated solely for permission checks removed.
   * Call this AFTER `canReadEntry` and `sanitizeOutput` have evaluated the raw entry.
   */
  stripPermissionOnlyData: <T extends Record<string, unknown>>(entry: T) => T;
}

const POPULATABLE_TYPES = new Set(['relation', 'media', 'component', 'dynamiczone']);
const CREATOR_RELATIONS = new Set(['createdBy', 'updatedBy']);
const LOGICAL_OPERATORS = new Set(['$and', '$or', '$not']);

/** True when a filter value contains at least one nested non-operator attribute key. */
function filterHasNestedAttribute(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(filterHasNestedAttribute);
  }
  if (!isPlainObject(value)) {
    return false;
  }
  for (const [key, child] of Object.entries(value)) {
    if (LOGICAL_OPERATORS.has(key)) {
      if (filterHasNestedAttribute(child)) {
        return true;
      }
      continue;
    }
    if (!key.startsWith('$')) {
      return true;
    }
  }
  return false;
}

function setPopulatePath(target: Record<string, unknown>, segments: readonly string[]): void {
  if (segments.length === 0) {
    return;
  }
  const [head, ...rest] = segments;
  if (!head) {
    return;
  }
  if (rest.length === 0) {
    if (!(head in target)) {
      target[head] = true;
    }
    return;
  }
  const existing = target[head];
  const node: Record<string, unknown> = isPlainObject(existing) ? existing : {};
  const nestedPopulate: Record<string, unknown> = isPlainObject(node['populate'])
    ? (node['populate'] as Record<string, unknown>)
    : {};
  node['populate'] = nestedPopulate;
  target[head] = node;
  setPopulatePath(nestedPopulate, rest);
}

function extractPopulateFromFilters(
  node: unknown,
  path: readonly string[],
  out: Record<string, unknown>,
  modelAttributes?: Record<string, AttributeSchema>,
): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      extractPopulateFromFilters(item, path, out, modelAttributes);
    }
    return;
  }
  if (!isPlainObject(node)) {
    return;
  }
  for (const [key, val] of Object.entries(node)) {
    if (LOGICAL_OPERATORS.has(key)) {
      extractPopulateFromFilters(val, path, out, modelAttributes);
      continue;
    }
    if (key.startsWith('$')) {
      continue;
    }
    const nextPath = [...path, key];
    if (filterHasNestedAttribute(val)) {
      setPopulatePath(out, nextPath);
      extractPopulateFromFilters(val, nextPath, out, undefined);
      continue;
    }
    // Top-level relation/creator filter using only operators (e.g. `{ createdBy: { $notNull: true } }`)
    if (path.length === 0) {
      const attr = modelAttributes?.[key];
      if (CREATOR_RELATIONS.has(key) || (attr && POPULATABLE_TYPES.has(attr.type))) {
        setPopulatePath(out, nextPath);
      }
    }
  }
}

function isWildcardPopulate(value: unknown): boolean {
  if (value === '*') {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => item === '*');
  }
  return false;
}

function expandWildcard(modelAttributes?: Record<string, AttributeSchema>): Record<string, unknown> {
  const expanded: Record<string, unknown> = {
    createdBy: true,
    updatedBy: true,
  };
  if (modelAttributes) {
    for (const [attrName, attr] of Object.entries(modelAttributes)) {
      if (POPULATABLE_TYPES.has(attr.type)) {
        expanded[attrName] = true;
      }
    }
  }
  return expanded;
}

function normalizePopulateToMap(
  raw: unknown,
  modelAttributes?: Record<string, AttributeSchema>,
): { map: Record<string, unknown>; wildcard: boolean } {
  if (raw === undefined || raw === null || raw === false) {
    return { map: {}, wildcard: false };
  }
  if (raw === '*') {
    return { map: modelAttributes ? expandWildcard(modelAttributes) : {}, wildcard: true };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { map: {}, wildcard: false };
    }
    const map: Record<string, unknown> = {};
    setPopulatePath(map, trimmed.split('.').filter(Boolean));
    return { map, wildcard: false };
  }
  if (Array.isArray(raw)) {
    let wildcard = false;
    const map: Record<string, unknown> = {};
    for (const entry of raw) {
      if (typeof entry !== 'string') {
        continue;
      }
      const trimmed = entry.trim();
      if (trimmed === '*') {
        wildcard = true;
        if (modelAttributes) {
          Object.assign(map, expandWildcard(modelAttributes));
        }
      } else if (trimmed.length > 0) {
        setPopulatePath(map, trimmed.split('.').filter(Boolean));
      }
    }
    return { map, wildcard };
  }
  if (isPlainObject(raw)) {
    const map: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(raw)) {
      if (val === false || val === undefined || val === null) {
        continue;
      }
      if (isPlainObject(val)) {
        const cloned: Record<string, unknown> = { ...val };
        if ('populate' in cloned && cloned['populate'] !== '*') {
          const nested = normalizePopulateToMap(cloned['populate']);
          if (nested.wildcard) {
            cloned['populate'] = '*';
          } else if (Object.keys(nested.map).length > 0) {
            cloned['populate'] = nested.map;
          } else {
            delete cloned['populate'];
          }
        }
        map[key] = cloned;
      } else {
        map[key] = val;
      }
    }
    return { map, wildcard: false };
  }
  return { map: {}, wildcard: false };
}

function mergePopulateValues(a: unknown, b: unknown): unknown {
  if (a === undefined || a === false || a === null) return b;
  if (b === undefined || b === false || b === null) return a;
  if (a === '*' || b === '*') return '*';

  const aObj = isPlainObject(a) ? a : {};
  const bObj = isPlainObject(b) ? b : {};

  // `true` (or an object without `fields`) selects all scalar fields; never narrow it with the other side's `fields`.
  const aHasFields = isPlainObject(a) && Array.isArray(a['fields']);
  const bHasFields = isPlainObject(b) && Array.isArray(b['fields']);

  const merged: Record<string, unknown> = {};

  if (aHasFields && bHasFields) {
    const union = new Set<unknown>([...(a['fields'] as unknown[]), ...(b['fields'] as unknown[])]);
    merged['fields'] = Array.from(union);
  }

  // Merge nested `populate`
  const aPop = aObj['populate'];
  const bPop = bObj['populate'];
  if (aPop !== undefined && bPop !== undefined) {
    if (isWildcardPopulate(aPop) || isWildcardPopulate(bPop)) {
      merged['populate'] = '*';
    } else {
      const aNorm = normalizePopulateToMap(aPop).map;
      const bNorm = normalizePopulateToMap(bPop).map;
      merged['populate'] = mergePopulateMaps(aNorm, bNorm);
    }
  } else if (aPop !== undefined) {
    merged['populate'] = aPop;
  } else if (bPop !== undefined) {
    merged['populate'] = bPop;
  }

  // Merge Dynamic Zone `on` fragments
  const aOn = isPlainObject(aObj['on']) ? aObj['on'] : undefined;
  const bOn = isPlainObject(bObj['on']) ? bObj['on'] : undefined;
  if (aOn && bOn) {
    merged['on'] = mergePopulateMaps(aOn, bOn);
  } else if (aOn) {
    merged['on'] = aOn;
  } else if (bOn) {
    merged['on'] = bOn;
  }

  // Preserve any other non-narrowing keys from either side (skip `filters` unless present on both)
  for (const [k, v] of Object.entries(aObj)) {
    if (k === 'fields' || k === 'populate' || k === 'on' || k === 'filters') continue;
    merged[k] = v;
  }
  for (const [k, v] of Object.entries(bObj)) {
    if (k === 'fields' || k === 'populate' || k === 'on' || k === 'filters') continue;
    if (!(k in merged)) {
      merged[k] = v;
    }
  }

  return Object.keys(merged).length === 0 ? true : merged;
}

function mergePopulateMaps(
  permMap: Record<string, unknown>,
  ownMap: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...ownMap };
  for (const [key, permVal] of Object.entries(permMap)) {
    if (key in result) {
      result[key] = mergePopulateValues(permVal, result[key]);
    } else {
      result[key] = permVal;
    }
  }
  return result;
}

function stripNodeByMaps(
  value: unknown,
  permMap: Record<string, unknown>,
  ownMap: Record<string, unknown>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripNodeByMaps(item, permMap, ownMap));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  let changed = false;
  const next: Record<string, unknown> = { ...value };

  for (const [key, permVal] of Object.entries(permMap)) {
    if (!(key in next)) {
      continue;
    }
    if (!(key in ownMap)) {
      delete next[key];
      changed = true;
      continue;
    }
    const ownVal = ownMap[key];
    // Handle nested `populate` overlap
    const permNested =
      isPlainObject(permVal) && isPlainObject(permVal['populate'])
        ? (permVal['populate'] as Record<string, unknown>)
        : undefined;
    if (permNested) {
      const ownNested =
        isPlainObject(ownVal) && isPlainObject(ownVal['populate'])
          ? (ownVal['populate'] as Record<string, unknown>)
          : {};
      const strippedChild = stripNodeByMaps(next[key], permNested, ownNested);
      if (strippedChild !== next[key]) {
        next[key] = strippedChild;
        changed = true;
      }
    }
    // Handle Dynamic Zone `on` overlap
    const permOn =
      isPlainObject(permVal) && isPlainObject(permVal['on'])
        ? (permVal['on'] as Record<string, unknown>)
        : undefined;
    if (permOn && Array.isArray(next[key])) {
      const ownOn =
        isPlainObject(ownVal) && isPlainObject(ownVal['on'])
          ? (ownVal['on'] as Record<string, unknown>)
          : {};
      const items = next[key] as unknown[];
      let dzChanged = false;
      const mapped = items.map((item) => {
        if (!isPlainObject(item) || typeof item['__component'] !== 'string') {
          return item;
        }
        const compUid = item['__component'];
        const permComp = permOn[compUid];
        if (!isPlainObject(permComp) || !isPlainObject(permComp['populate'])) {
          return item;
        }
        const ownComp = ownOn[compUid];
        const ownCompPop =
          isPlainObject(ownComp) && isPlainObject(ownComp['populate'])
            ? (ownComp['populate'] as Record<string, unknown>)
            : {};
        const strippedItem = stripNodeByMaps(
          item,
          permComp['populate'] as Record<string, unknown>,
          ownCompPop,
        );
        if (strippedItem !== item) {
          dzChanged = true;
        }
        return strippedItem;
      });
      if (dzChanged) {
        next[key] = mapped;
        changed = true;
      }
    }
  }

  return changed ? next : value;
}

/**
 * Merges what a Strapi permission-scoped query requires (both `permissionQuery.populate` in any
 * Strapi shape and any relations referenced in `permissionQuery.filters`) with the plugin's own
 * targeted `populate`, without narrowing either side, and returns a stripper that removes
 * permission-only data from fetched records after RBAC checks have run.
 */
export function mergePermissionQuery(options: PermissionQueryMergeOptions): MergedPermissionQuery {
  const { permissionQuery, ownPopulate, modelAttributes } = options;
  const { populate: rawPermPopulate, ...restQuery } = permissionQuery;

  const permFromPopulate = normalizePopulateToMap(rawPermPopulate, modelAttributes);
  const permFromFilters: Record<string, unknown> = {};
  if ('filters' in permissionQuery) {
    extractPopulateFromFilters(permissionQuery['filters'], [], permFromFilters, modelAttributes);
  }

  const permMap = mergePopulateMaps(permFromFilters, permFromPopulate.map);
  const ownMap = ownPopulate ? normalizePopulateToMap(ownPopulate).map : {};
  const hasOwn = Object.keys(ownMap).length > 0;

  let mergedPopulate: Record<string, unknown> | '*' | undefined;
  let stripMap: Record<string, unknown> = permMap;

  if (permFromPopulate.wildcard && !modelAttributes) {
    // Without modelAttributes we cannot expand `*`; if ownPopulate is empty, preserve `*` verbatim.
    // If ownPopulate is non-empty, keep ownPopulate plus creator/filter relations so ownPopulate is not narrowed.
    if (!hasOwn) {
      mergedPopulate = '*';
      stripMap = mergePopulateMaps(expandWildcard(undefined), permMap);
    } else {
      const fallbackPerm = mergePopulateMaps(expandWildcard(undefined), permMap);
      mergedPopulate = mergePopulateMaps(fallbackPerm, ownMap);
      stripMap = fallbackPerm;
    }
  } else {
    const combined = mergePopulateMaps(permMap, ownMap);
    mergedPopulate = Object.keys(combined).length > 0 ? combined : undefined;
  }

  const query: Record<string, unknown> =
    mergedPopulate !== undefined ? { ...restQuery, populate: mergedPopulate } : { ...restQuery };

  const stripPermissionOnlyData = <T extends Record<string, unknown>>(entry: T): T =>
    stripNodeByMaps(entry, stripMap, ownMap) as T;

  return {
    query,
    populate: mergedPopulate,
    stripPermissionOnlyData,
  };
}
