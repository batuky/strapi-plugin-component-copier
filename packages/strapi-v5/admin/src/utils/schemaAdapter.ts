import {
  getComponentSlots,
  summarizeComponentForPicker,
  type AttributeSchema,
  type ComponentSchema,
  type ContentTypeSchema,
  type SchemaRegistry,
  type SlotKind,
} from '@strapi-plugin-component-copier/core';

export interface RawCMContentType {
  uid?: string;
  attributes?: Record<string, Record<string, unknown>>;
  mainField?: string;
  options?: { draftAndPublish?: boolean };
  pluginOptions?: { i18n?: { localized?: boolean } };
}

export interface RawCMComponent {
  uid?: string;
  attributes?: Record<string, Record<string, unknown>>;
  info?: { displayName?: string };
}

export interface SourceSlotEntryItem {
  key: string;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function buildSchemaFromCMContext(
  modelUid: string,
  rawContentType: RawCMContentType | undefined,
  rawComponents: Record<string, RawCMComponent> | undefined,
): { targetSchema: ContentTypeSchema; registry: SchemaRegistry } {
  const targetSchema: ContentTypeSchema = {
    uid: rawContentType?.uid ?? modelUid,
    attributes: (rawContentType?.attributes ?? {}) as unknown as Record<string, AttributeSchema>,
    ...(rawContentType?.mainField ? { mainField: rawContentType.mainField } : {}),
    ...(rawContentType?.options ? { options: rawContentType.options } : {}),
    ...(rawContentType?.pluginOptions ? { pluginOptions: rawContentType.pluginOptions } : {}),
  };

  const components: Record<string, ComponentSchema> = {};
  for (const [uid, comp] of Object.entries(rawComponents ?? {})) {
    if (!comp || !comp.attributes) {
      continue;
    }
    components[uid] = {
      uid: comp.uid ?? uid,
      attributes: comp.attributes as unknown as Record<string, AttributeSchema>,
      ...(comp.info?.displayName ? { info: { displayName: comp.info.displayName } } : {}),
    };
  }

  return {
    targetSchema,
    registry: {
      contentTypes: { [targetSchema.uid]: targetSchema },
      components,
    },
  };
}

export function extractSourceSlotItems(
  targetSchema: ContentTypeSchema,
  registry: SchemaRegistry,
  slotValues: Record<string, unknown>,
): SourceSlotEntryItem[] {
  const slots = getComponentSlots(targetSchema);
  const items: SourceSlotEntryItem[] = [];

  for (const slot of slots) {
    const value = slotValues[slot.name];

    if (slot.kind === 'single') {
      if (!isRecord(value)) {
        continue;
      }
      const componentUid = slot.componentUids[0];
      if (!componentUid) {
        continue;
      }
      const summary = summarizeComponentForPicker(registry, componentUid, value);
      items.push({
        key: `${slot.name}:single`,
        slotName: slot.name,
        slotKind: 'single',
        componentUid,
        displayName: summary.displayName,
        previewLabel: summary.previewLabel,
        counts: summary.counts,
      });
      continue;
    }

    if (!Array.isArray(value)) {
      continue;
    }

    for (let i = 0; i < value.length; i += 1) {
      const entry = value[i];
      if (!isRecord(entry)) {
        continue;
      }
      const componentUid =
        slot.kind === 'dynamiczone'
          ? typeof entry['__component'] === 'string'
            ? entry['__component']
            : null
          : (slot.componentUids[0] ?? null);
      if (!componentUid) {
        continue;
      }
      const summary = summarizeComponentForPicker(registry, componentUid, entry);
      items.push({
        key: `${slot.name}:${i}`,
        slotName: slot.name,
        slotKind: slot.kind,
        index: i,
        componentUid,
        displayName: summary.displayName,
        previewLabel: summary.previewLabel,
        counts: summary.counts,
      });
    }
  }

  return items;
}
