import type { AttributeSchema, SchemaRegistry } from './types';
import { isPlainObject } from './utils';

export interface PermissionQueryMergeOptions {
  /** The query returned by `permissionChecker.sanitizedQuery.read(...)`. */
  permissionQuery: Record<string, unknown>;
  /** The plugin's own targeted populate tree (e.g. from `buildSlotPopulate`), if any. */
  ownPopulate?: Record<string, unknown>;
  /**
   * The plugin's own root scalar `fields` projection (e.g. minimal fields in Reference
   * Resolution). When provided, any root scalar fields referenced by `permissionQuery.filters`
   * are unioned in and then stripped by `stripPermissionOnlyData`. When omitted (e.g. Copy),
   * `fields` is left unset so Strapi loads all root scalar fields.
   */
  ownFields?: readonly string[];
  /** Optional model attributes from the SchemaRegistry, used for operator-only relation filters. */
  modelAttributes?: Record<string, AttributeSchema>;
  /** Optional SchemaRegistry, used to resolve nested relation/component schemas in filter trees. */
  registry?: SchemaRegistry;
}

export interface MergedPermissionQuery {
  /**
   * Ready-to-run query params: all non-populate keys from `permissionQuery` (such as `filters`,
   * `locale`, `status`), combined with the merged `populate` (when non-empty) and `fields` (when
   * `ownFields` was provided).
   */
  query: Record<string, unknown>;
  /** The merged populate tree, or `undefined` when neither side requested any populate. */
  populate: Record<string, unknown> | undefined;
  /** The merged root scalar fields, or `undefined` when `ownFields` was not provided. */
  fields: string[] | undefined;
  /**
   * Returns a copy of `entry` with every relation and scalar field loaded solely for permission
   * checks removed. Call this AFTER `canReadEntry` and `sanitizeOutput` have evaluated the raw entry.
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

/**
 * Derives populate and root scalar field requirements from Strapi's permission-scoped `filters`
 * (Strapi's `permissionChecker.sanitizedQuery.read` only ever returns `filters`, never `populate`),
 * merges them with the plugin's own `ownPopulate` and `ownFields` without narrowing either side,
 * and returns a stripper that removes permission-only data after RBAC checks have run.
 */
export function mergePermissionQuery(options: PermissionQueryMergeOptions): MergedPermissionQuery {
  const { permissionQuery, ownPopulate, ownFields, modelAttributes, registry } = options;
  const { populate: _ignoredPermPopulate, ...restQuery } = permissionQuery;

  const filterTree = createFilterNode();
  if ('filters' in permissionQuery) {
    extractFilterTree(permissionQuery['filters'], filterTree, modelAttributes, registry);
  }

  const ownMap = ownPopulate ? { ...ownPopulate } : {};
  const combined = mergeFilterTreeIntoMap(filterTree, ownMap);
  const mergedPopulate = Object.keys(combined).length > 0 ? combined : undefined;

  let mergedFields: string[] | undefined;
  let extraRootScalars: string[] = [];
  if (ownFields) {
    const ownFieldSet = new Set(ownFields);
    extraRootScalars = Array.from(filterTree.scalarFields).filter((f) => !ownFieldSet.has(f));
    mergedFields = extraRootScalars.length > 0 ? [...ownFields, ...extraRootScalars] : [...ownFields];
  }

  const query: Record<string, unknown> = {
    ...restQuery,
    ...(mergedFields !== undefined ? { fields: mergedFields } : {}),
    ...(mergedPopulate !== undefined ? { populate: mergedPopulate } : {}),
  };

  const hasFilterChildren = Object.keys(filterTree.children).length > 0;
  const stripPermissionOnlyData = <T extends Record<string, unknown>>(entry: T): T => {
    let out: unknown = hasFilterChildren ? stripByFilterTree(entry, filterTree, ownMap) : entry;
    if (extraRootScalars.length > 0) {
      out = stripExtraScalarFields(out, extraRootScalars);
    }
    return out as T;
  };

  return { query, populate: mergedPopulate, fields: mergedFields, stripPermissionOnlyData };
}
