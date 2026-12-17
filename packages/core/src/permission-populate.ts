import type { AttributeSchema, SchemaRegistry } from './types';
import { isPlainObject } from './utils';

export interface PermissionQueryMergeOptions {
  /** The query returned by `permissionChecker.sanitizedQuery.read(...)`. */
  permissionQuery: Record<string, unknown>;
  /** The plugin's own targeted populate tree (e.g. from `buildSlotPopulate`), if any. */
  ownPopulate?: Record<string, unknown>;
  /** Optional model attributes from the SchemaRegistry, used for operator-only relation filters and `*`. */
  modelAttributes?: Record<string, AttributeSchema>;
  /** Optional SchemaRegistry, used to resolve nested relation/component schemas in filter trees. */
  registry?: SchemaRegistry;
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

interface FilterNode {
  scalarFields: Set<string>;
  children: Record<string, FilterNode>;
}

const POPULATABLE_TYPES = new Set(['relation', 'media', 'component', 'dynamiczone']);
const CREATOR_RELATIONS = new Set(['createdBy', 'updatedBy']);
const LOGICAL_OPERATORS = new Set(['$and', '$or', '$not']);

function createFilterNode(): FilterNode {
  return { scalarFields: new Set(), children: {} };
}

function resolveChildAttributes(
  attr: AttributeSchema | undefined,
  registry?: SchemaRegistry,
): Record<string, AttributeSchema> | undefined {
  if (!attr || !registry) {
    return undefined;
  }
  if (attr.type === 'component') {
    return registry.components[attr.component]?.attributes;
  }
  if (attr.type === 'relation' && attr.target) {
    return registry.contentTypes[attr.target]?.attributes;
  }
  return undefined;
}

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

function extractFilterTree(
  node: unknown,
  out: FilterNode,
  modelAttributes?: Record<string, AttributeSchema>,
  registry?: SchemaRegistry,
): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      extractFilterTree(item, out, modelAttributes, registry);
    }
    return;
  }
  if (!isPlainObject(node)) {
    return;
  }
  for (const [key, val] of Object.entries(node)) {
    if (LOGICAL_OPERATORS.has(key)) {
      extractFilterTree(val, out, modelAttributes, registry);
      continue;
    }
    if (key.startsWith('$')) {
      continue;
    }
    const attr = modelAttributes?.[key];
    if (filterHasNestedAttribute(val)) {
      const child = (out.children[key] ??= createFilterNode());
      extractFilterTree(val, child, resolveChildAttributes(attr, registry), registry);
      continue;
    }
    if (CREATOR_RELATIONS.has(key) || (attr && POPULATABLE_TYPES.has(attr.type))) {
      out.children[key] ??= createFilterNode();
    } else {
      out.scalarFields.add(key);
    }
  }
}

function filterNodeToPopulate(node: FilterNode): unknown {
  const childEntries = Object.entries(node.children);
  if (childEntries.length === 0) {
    return true;
  }
  const nested: Record<string, unknown> = {};
  for (const [key, child] of childEntries) {
    nested[key] = filterNodeToPopulate(child);
  }
  return { populate: nested };
}

function mergeFilterTreeIntoMap(
  tree: FilterNode,
  ownMap: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...ownMap };
  for (const [key, child] of Object.entries(tree.children)) {
    if (!(key in result)) {
      result[key] = filterNodeToPopulate(child);
      continue;
    }
    const ownVal = result[key];
    const ownObj = isPlainObject(ownVal) ? ownVal : {};
    const merged: Record<string, unknown> = {};

    if (isPlainObject(ownVal) && Array.isArray(ownVal['fields'])) {
      merged['fields'] = Array.from(new Set([...ownVal['fields'], ...child.scalarFields]));
    }
    if (Object.keys(child.children).length > 0) {
      const ownPop = ownObj['populate'];
      merged['populate'] =
        ownPop === '*'
          ? '*'
          : mergeFilterTreeIntoMap(child, isPlainObject(ownPop) ? ownPop : {});
    } else if (ownObj['populate'] !== undefined) {
      merged['populate'] = ownObj['populate'];
    }
    if (isPlainObject(ownObj['on'])) {
      merged['on'] = ownObj['on'];
    }
    result[key] = Object.keys(merged).length === 0 ? true : merged;
  }
  return result;
}

function setPopulatePath(target: Record<string, unknown>, segments: readonly string[]): void {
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
  const node: Record<string, unknown> = isPlainObject(target[head]) ? target[head] : {};
  const nested: Record<string, unknown> = isPlainObject(node['populate'])
    ? (node['populate'] as Record<string, unknown>)
    : {};
  node['populate'] = nested;
  target[head] = node;
  setPopulatePath(nested, rest);
}

function expandWildcard(modelAttributes?: Record<string, AttributeSchema>): Record<string, unknown> {
  const expanded: Record<string, unknown> = { createdBy: true, updatedBy: true };
  if (modelAttributes) {
    for (const [name, attr] of Object.entries(modelAttributes)) {
      if (POPULATABLE_TYPES.has(attr.type)) {
        expanded[name] = true;
      }
    }
  }
  return expanded;
}

function normalizePopulateToMap(
  raw: unknown,
  modelAttributes?: Record<string, AttributeSchema>,
): { map: Record<string, unknown>; wildcard: boolean } {
  if (!raw) {
    return { map: {}, wildcard: false };
  }
  if (raw === '*') {
    return { map: modelAttributes ? expandWildcard(modelAttributes) : {}, wildcard: true };
  }
  if (typeof raw === 'string') {
    const map: Record<string, unknown> = {};
    const parts = raw.trim().split('.').filter(Boolean);
    if (parts.length > 0) {
      setPopulatePath(map, parts);
    }
    return { map, wildcard: false };
  }
  if (Array.isArray(raw)) {
    let wildcard = false;
    const map: Record<string, unknown> = {};
    for (const entry of raw) {
      if (typeof entry !== 'string') continue;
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
      if (val === false || val === undefined || val === null) continue;
      if (isPlainObject(val)) {
        const cloned: Record<string, unknown> = {};
        if (Array.isArray(val['fields'])) cloned['fields'] = val['fields'];
        if (isPlainObject(val['on'])) cloned['on'] = val['on'];
        if ('populate' in val) {
          if (val['populate'] === '*') {
            cloned['populate'] = '*';
          } else {
            const nested = normalizePopulateToMap(val['populate']);
            if (nested.wildcard) {
              cloned['populate'] = '*';
            } else if (Object.keys(nested.map).length > 0) {
              cloned['populate'] = nested.map;
            }
          }
        }
        map[key] = Object.keys(cloned).length === 0 ? true : cloned;
      } else {
        map[key] = val;
      }
    }
    return { map, wildcard: false };
  }
  return { map: {}, wildcard: false };
}

function mergePopulateValues(a: unknown, b: unknown): unknown {
  if (!a) return b;
  if (!b) return a;
  if (a === '*' || b === '*') return '*';

  const aObj = isPlainObject(a) ? a : {};
  const bObj = isPlainObject(b) ? b : {};
  const merged: Record<string, unknown> = {};

  if (Array.isArray(aObj['fields']) && Array.isArray(bObj['fields'])) {
    merged['fields'] = Array.from(new Set([...aObj['fields'], ...bObj['fields']]));
  }

  const aPop = aObj['populate'];
  const bPop = bObj['populate'];
  if (aPop !== undefined && bPop !== undefined) {
    merged['populate'] =
      aPop === '*' || bPop === '*'
        ? '*'
        : mergePopulateMaps(normalizePopulateToMap(aPop).map, normalizePopulateToMap(bPop).map);
  } else if (aPop !== undefined) {
    merged['populate'] = aPop;
  } else if (bPop !== undefined) {
    merged['populate'] = bPop;
  }

  const aOn = isPlainObject(aObj['on']) ? aObj['on'] : undefined;
  const bOn = isPlainObject(bObj['on']) ? bObj['on'] : undefined;
  if (aOn && bOn) {
    merged['on'] = mergePopulateMaps(aOn, bOn);
  } else if (aOn ?? bOn) {
    merged['on'] = aOn ?? bOn;
  }

  return Object.keys(merged).length === 0 ? true : merged;
}

function mergePopulateMaps(
  permMap: Record<string, unknown>,
  ownMap: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...ownMap };
  for (const [key, permVal] of Object.entries(permMap)) {
    result[key] = key in result ? mergePopulateValues(permVal, result[key]) : permVal;
  }
  return result;
}

function stripExtraScalarFields(value: unknown, extraFields: readonly string[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripExtraScalarFields(item, extraFields));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  let changed = false;
  const next: Record<string, unknown> = { ...value };
  for (const field of extraFields) {
    if (field in next) {
      delete next[field];
      changed = true;
    }
  }
  return changed ? next : value;
}

function stripByFilterTree(
  value: unknown,
  tree: FilterNode,
  ownMap: Record<string, unknown>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripByFilterTree(item, tree, ownMap));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  let changed = false;
  const next: Record<string, unknown> = { ...value };

  for (const [key, child] of Object.entries(tree.children)) {
    if (!(key in next)) continue;
    if (!(key in ownMap)) {
      delete next[key];
      changed = true;
      continue;
    }
    const ownVal = ownMap[key];
    let current = next[key];
    if (isPlainObject(ownVal) && Array.isArray(ownVal['fields']) && child.scalarFields.size > 0) {
      const ownFieldSet = new Set(ownVal['fields']);
      const extras = Array.from(child.scalarFields).filter((f) => !ownFieldSet.has(f));
      if (extras.length > 0) {
        current = stripExtraScalarFields(current, extras);
      }
    }
    if (Object.keys(child.children).length > 0) {
      const ownNested =
        isPlainObject(ownVal) && isPlainObject(ownVal['populate'])
          ? (ownVal['populate'] as Record<string, unknown>)
          : {};
      current = stripByFilterTree(current, child, ownNested);
    }
    if (current !== next[key]) {
      next[key] = current;
      changed = true;
    }
  }

  return changed ? next : value;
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
    if (!(key in next)) continue;
    if (!(key in ownMap)) {
      delete next[key];
      changed = true;
      continue;
    }
    const ownVal = ownMap[key];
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
    const permOn =
      isPlainObject(permVal) && isPlainObject(permVal['on'])
        ? (permVal['on'] as Record<string, unknown>)
        : undefined;
    if (permOn && Array.isArray(next[key])) {
      const ownOn =
        isPlainObject(ownVal) && isPlainObject(ownVal['on'])
          ? (ownVal['on'] as Record<string, unknown>)
          : {};
      let dzChanged = false;
      const mapped = (next[key] as unknown[]).map((item) => {
        if (!isPlainObject(item) || typeof item['__component'] !== 'string') return item;
        const permComp = permOn[item['__component']];
        if (!isPlainObject(permComp) || !isPlainObject(permComp['populate'])) return item;
        const ownComp = ownOn[item['__component']];
        const ownCompPop =
          isPlainObject(ownComp) && isPlainObject(ownComp['populate'])
            ? (ownComp['populate'] as Record<string, unknown>)
            : {};
        const strippedItem = stripNodeByMaps(
          item,
          permComp['populate'] as Record<string, unknown>,
          ownCompPop,
        );
        if (strippedItem !== item) dzChanged = true;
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
 * Merges what a Strapi permission-scoped query requires (relations referenced in
 * `permissionQuery.filters`, plus any `permissionQuery.populate`) with the plugin's own targeted
 * `populate`, without narrowing either side, and returns a stripper that removes permission-only
 * data from fetched records after RBAC checks have run.
 */
export function mergePermissionQuery(options: PermissionQueryMergeOptions): MergedPermissionQuery {
  const { permissionQuery, ownPopulate, modelAttributes, registry } = options;
  const { populate: rawPermPopulate, ...restQuery } = permissionQuery;

  const filterTree = createFilterNode();
  if ('filters' in permissionQuery) {
    extractFilterTree(permissionQuery['filters'], filterTree, modelAttributes, registry);
  }

  const permFromPopulate = normalizePopulateToMap(rawPermPopulate, modelAttributes);
  const ownMap = ownPopulate ? normalizePopulateToMap(ownPopulate).map : {};
  const hasOwn = Object.keys(ownMap).length > 0;
  const hasFilterChildren = Object.keys(filterTree.children).length > 0;

  let mergedPopulate: Record<string, unknown> | '*' | undefined;
  let permPopStripMap: Record<string, unknown> = permFromPopulate.map;

  if (permFromPopulate.wildcard && !modelAttributes) {
    if (!hasOwn && !hasFilterChildren) {
      mergedPopulate = '*';
      permPopStripMap = mergePopulateMaps(expandWildcard(undefined), permFromPopulate.map);
    } else {
      const withFilters = mergeFilterTreeIntoMap(filterTree, ownMap);
      const fallbackPerm = mergePopulateMaps(expandWildcard(undefined), permFromPopulate.map);
      mergedPopulate = mergePopulateMaps(fallbackPerm, withFilters);
      permPopStripMap = fallbackPerm;
    }
  } else {
    const withFilters = mergeFilterTreeIntoMap(filterTree, ownMap);
    const combined = mergePopulateMaps(permFromPopulate.map, withFilters);
    mergedPopulate = Object.keys(combined).length > 0 ? combined : undefined;
  }

  const query: Record<string, unknown> =
    mergedPopulate !== undefined ? { ...restQuery, populate: mergedPopulate } : { ...restQuery };

  const hasPermPopStrip = Object.keys(permPopStripMap).length > 0;
  const stripPermissionOnlyData = <T extends Record<string, unknown>>(entry: T): T => {
    let out: unknown = hasFilterChildren ? stripByFilterTree(entry, filterTree, ownMap) : entry;
    if (hasPermPopStrip) {
      out = stripNodeByMaps(out, permPopStripMap, ownMap);
    }
    return out as T;
  };

  return { query, populate: mergedPopulate, stripPermissionOnlyData };
}
