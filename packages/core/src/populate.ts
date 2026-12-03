import {
  DEFAULT_MAX_DEPTH,
  MEDIA_POPULATE_FIELDS,
  type ComponentSchema,
  type ContentTypeSchema,
  type CopierWarning,
  type SchemaRegistry,
  type StrapiMajor,
} from './types';

export interface BuildSlotPopulateOptions {
  registry: SchemaRegistry;
  modelUid: string;
  slotName: string;
  maxDepth?: number;
  strapiMajor?: StrapiMajor;
  targetComponentUids?: string[];
}

export interface BuildSlotPopulateResult {
  populate: Record<string, unknown>;
  warnings: CopierWarning[];
}

function resolveMainField(targetSchema: ContentTypeSchema): string | undefined {
  if (targetSchema.mainField) {
    return targetSchema.mainField;
  }
  for (const [attrName, attr] of Object.entries(targetSchema.attributes)) {
    if ((attr.type === 'string' || attr.type === 'uid') && !attr.private) {
      return attrName;
    }
  }
  return undefined;
}

function buildRelationFields(
  registry: SchemaRegistry,
  targetUid: string | undefined,
  strapiMajor: StrapiMajor | undefined,
): string[] {
  const fields: string[] = ['id'];
  const includeDocumentId = strapiMajor !== 4;
  if (includeDocumentId) {
    fields.push('documentId');
  }

  const targetSchema = targetUid ? registry.contentTypes[targetUid] : undefined;
  if (!targetSchema) {
    fields.push('publishedAt', 'locale');
    return fields;
  }

  const mainField = resolveMainField(targetSchema);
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
      nestedPopulate[attrName] = {
        fields: buildRelationFields(registry, attr.target, strapiMajor),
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
    );
    return {
      populate: {
        [slotName]: componentPop,
      },
      warnings,
    };
  }

  // Dynamic Zone
  const allowedUids = targetComponentUids
    ? slotAttr.components.filter((uid) => targetComponentUids.includes(uid))
    : slotAttr.components;

  const onClauses: Record<string, unknown> = {};
  for (const uid of allowedUids) {
    onClauses[uid] = buildComponentPopulate(
      registry,
      uid,
      0,
      maxDepth,
      strapiMajor,
      new Set<string>(),
      `${slotName}.${uid}`,
      warnings,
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
