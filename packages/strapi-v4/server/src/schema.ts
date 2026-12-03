import type {
  ComponentSchema,
  ContentTypeSchema,
  SchemaRegistry,
} from '@strapi-plugin-component-copier/core';
import type { StrapiV4Instance } from './types';

export function buildSchemaRegistryFromStrapi(strapi: StrapiV4Instance): SchemaRegistry {
  const contentTypes: Record<string, ContentTypeSchema> = {};
  for (const [uid, model] of Object.entries(strapi.contentTypes ?? {})) {
    contentTypes[uid] = {
      uid: model.uid ?? uid,
      attributes: model.attributes ?? {},
      ...(model.mainField ? { mainField: model.mainField } : {}),
      ...(model.options ? { options: model.options } : {}),
      ...(model.pluginOptions ? { pluginOptions: model.pluginOptions } : {}),
    };
  }

  const components: Record<string, ComponentSchema> = {};
  for (const [uid, comp] of Object.entries(strapi.components ?? {})) {
    components[uid] = {
      uid: comp.uid ?? uid,
      attributes: comp.attributes ?? {},
      ...(comp.info ? { info: comp.info } : {}),
    };
  }

  return { contentTypes, components };
}
