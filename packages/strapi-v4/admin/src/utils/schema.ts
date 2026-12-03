import type {
  AttributeSchema,
  ComponentSchema,
  ContentTypeSchema,
  SchemaRegistry,
} from '@strapi-plugin-component-copier/core';
import type { CMComponentLayout, CMEditViewLayout } from '@strapi/helper-plugin';

export function buildSchemaRegistryFromLayout(
  layout: CMEditViewLayout | undefined,
  allLayoutData:
    | {
        contentType?: CMEditViewLayout;
        components?: Record<string, CMComponentLayout>;
      }
    | undefined,
): { targetSchema: ContentTypeSchema; registry: SchemaRegistry } {
  const effectiveLayout = layout ?? allLayoutData?.contentType;
  const uid = effectiveLayout?.uid ?? 'unknown';

  const targetSchema: ContentTypeSchema = {
    uid,
    attributes: (effectiveLayout?.attributes ?? {}) as Record<string, AttributeSchema>,
    ...(effectiveLayout?.options ? { options: effectiveLayout.options } : {}),
    ...(effectiveLayout?.pluginOptions ? { pluginOptions: effectiveLayout.pluginOptions } : {}),
  };

  const components: Record<string, ComponentSchema> = {};
  for (const [compUid, comp] of Object.entries(allLayoutData?.components ?? {})) {
    components[compUid] = {
      uid: comp.uid ?? compUid,
      attributes: (comp.attributes ?? {}) as Record<string, AttributeSchema>,
      ...(comp.info ? { info: comp.info } : {}),
    };
  }

  const registry: SchemaRegistry = {
    contentTypes: {
      [uid]: targetSchema,
    },
    components,
  };

  return { targetSchema, registry };
}
