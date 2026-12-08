import {
  DEFAULT_MAX_DEPTH,
  MEDIA_POPULATE_FIELDS,
  type ComponentSchema,
  type CopierWarning,
  type SchemaRegistry,
  type StrapiMajor,
} from './types';
import { resolveMainField } from './utils';

export interface BuildSlotPopulateOptions {
  registry: SchemaRegistry;
  modelUid: string;
  slotName: string;
  maxDepth?: number;
  strapiMajor?: StrapiMajor;
  targetComponentUids?: string[];
  /** Optional resolver returning the Main Field name for a relation attribute within a component. */
  resolveRelationMainField?: (
    componentUid: string,
    attrName: string,
    targetUid: string,
  ) => string | undefined;
}

export interface BuildSlotPopulateResult {
  populate: Record<string, unknown>;
  warnings: CopierWarning[];
}

function buildRelationFields(
  registry: SchemaRegistry,
  targetUid: string | undefined,
  strapiMajor: StrapiMajor | undefined,
  configuredMainField?: string,
): string[] {
  const fields: string[] = ['id'];
  const includeDocumentId = strapiMajor !== 4;
  if (includeDocumentId) {
    fields.push('documentId');
  }

  const targetSchema = targetUid ? registry.contentTypes[targetUid] : undefined;
  if (!targetSchema) {
    if (configuredMainField && !fields.includes(configuredMainField)) {
      fields.push(configuredMainField);
    }
    fields.push('publishedAt', 'locale');
    return fields;
  }

  const mainField = configuredMainField ?? resolveMainField(targetSchema);
  if (mainField && !fields.includes(mainField)) {
    fields.push(mainField);
  }

  if (targetSchema.options?.draftAndPublish !== false) {
    fields.push('publishedAt');
  }

  if (targetSchema.pluginOptions?.i18n?.localized === true) {
    fields.push('locale');
  }

  return fields;
}

function buildComponentPopulate(
  registry: SchemaRegistry,
  componentUid: string,
  depth: number,
  maxDepth: number,
  strapiMajor: StrapiMajor | undefined,
  ancestors: ReadonlySet<string>,
  pathPrefix: string,
  warnings: CopierWarning[],
  resolveRelationMainField?: (
    componentUid: string,
    attrName: string,
    targetUid: string,
  ) => string | undefined,
): Record<string, unknown> | true {
  const schema: ComponentSchema | undefined = registry.components[componentUid];
  if (!schema) {
    return true;
  }

  const nextAncestors = new Set(ancestors);
  nextAncestors.add(componentUid);

  const nestedPopulate: Record<string, unknown> = {};

  for (const [attrName, attr] of Object.entries(schema.attributes)) {
    if (attr.private) {
      continue;
    }

    const attrPath = `${pathPrefix}.${attrName}`;

    if (attr.type === 'media') {
      nestedPopulate[attrName] = { fields: [...MEDIA_POPULATE_FIELDS] };
      continue;
    }

    if (attr.type === 'relation') {
      const configuredMainField = attr.target
        ? resolveRelationMainField?.(componentUid, attrName, attr.target)
        : undefined;
      nestedPopulate[attrName] = {
        fields: buildRelationFields(registry, attr.target, strapiMajor, configuredMainField),
      };
      continue;
    }

    if (attr.type === 'component') {
      if (nextAncestors.has(attr.component)) {
        warnings.push({
          code: 'CYCLE_DETECTED',
          message: `Circular component reference detected at "${attrPath}" (${attr.component}); traversal stopped.`,
          path: attrPath,
          field: attrName,
          details: { componentUid: attr.component },
        });
        continue;
      }

      if (depth >= maxDepth) {
        warnings.push({
          code: 'MAX_DEPTH_REACHED',
          message: `Maximum component nesting depth (${maxDepth}) reached at "${attrPath}".`,
          path: attrPath,
          field: attrName,
          details: { maxDepth, componentUid: attr.component },
        });
        continue;
      }

      const child = buildComponentPopulate(
        registry,
        attr.component,
        depth + 1,
        maxDepth,
        strapiMajor,
        nextAncestors,
        attrPath,
        warnings,
        resolveRelationMainField,
      );
      nestedPopulate[attrName] = child;
    }
  }

  if (Object.keys(nestedPopulate).length === 0) {
    return true;
  }

  return { populate: nestedPopulate };
}

export function buildSlotPopulate(options: BuildSlotPopulateOptions): BuildSlotPopulateResult {
  const {
    registry,
    modelUid,
    slotName,
    maxDepth = DEFAULT_MAX_DEPTH,
    strapiMajor,
    targetComponentUids,
    resolveRelationMainField,
  } = options;

  const modelSchema = registry.contentTypes[modelUid];
  if (!modelSchema) {
    throw new Error(`Unknown content-type model "${modelUid}" in schema registry.`);
  }

  const slotAttr = modelSchema.attributes[slotName];
  if (!slotAttr || (slotAttr.type !== 'component' && slotAttr.type !== 'dynamiczone')) {
    throw new Error(
      `Attribute "${slotName}" on model "${modelUid}" is not a valid Component Slot.`,
    );
  }

  const warnings: CopierWarning[] = [];

  if (slotAttr.type === 'component') {
    const componentPop = buildComponentPopulate(
      registry,
      slotAttr.component,
      0,
      maxDepth,
      strapiMajor,
      new Set<string>(),
      slotName,
      warnings,
      resolveRelationMainField,
    );
    return {
      populate: {
        [slotName]: componentPop,
      },
      warnings,
    };
  }

  // Dynamic Zone
  // Strapi's morphToMany query filters join rows with `WHERE component_type IN (Object.keys(on))`.
  // Always keep every allowed UID in `on` (non-target siblings as lightweight `true` with zero
  // nested joins) so array order and item indices stay intact.
  const targetSet = targetComponentUids ? new Set(targetComponentUids) : null;
  const onClauses: Record<string, unknown> = {};
  for (const uid of slotAttr.components) {
    if (targetSet && !targetSet.has(uid)) {
      onClauses[uid] = true;
      continue;
    }
    onClauses[uid] = buildComponentPopulate(
      registry,
      uid,
      0,
      maxDepth,
      strapiMajor,
      new Set<string>(),
      `${slotName}.${uid}`,
      warnings,
      resolveRelationMainField,
    );
  }

  return {
    populate: {
      [slotName]: {
        on: onClauses,
      },
    },
    warnings,
  };
}
