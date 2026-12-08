import { isPlainObject } from '@strapi-plugin-component-copier/core';
import type { StrapiV4ComponentsService, StrapiV4Instance } from '../types';

/**
 * Reads the Main Field configured in Strapi v4's Content Manager component configuration
 * (`metadatas.<attribute>.edit.mainField`), caching each component's configuration per port.
 */
export function createV4MainFieldLookup(
  strapi: StrapiV4Instance,
): (componentUid: string, attribute: string) => Promise<string | undefined> {
  const configCache = new Map<string, Promise<Record<string, unknown> | null>>();

  const loadComponentConfig = (componentUid: string): Promise<Record<string, unknown> | null> => {
    const cached = configCache.get(componentUid);
    if (cached) {
      return cached;
    }

    const promise = (async () => {
      const component = strapi.components[componentUid];
      if (!component) {
        return null;
      }
      try {
        const componentsService = strapi
          .plugin('content-manager')
          ?.service?.<StrapiV4ComponentsService>('components');
        if (!componentsService || typeof componentsService.findConfiguration !== 'function') {
          return null;
        }
        const config = await componentsService.findConfiguration(component);
        return isPlainObject(config) ? config : null;
      } catch {
        return null;
      }
    })();

    configCache.set(componentUid, promise);
    return promise;
  };

  return async (componentUid: string, attribute: string): Promise<string | undefined> => {
    const config = await loadComponentConfig(componentUid);
    const metadatas = config?.['metadatas'];
    if (!isPlainObject(metadatas)) {
      return undefined;
    }
    const attrMeta = metadatas[attribute];
    if (!isPlainObject(attrMeta)) {
      return undefined;
    }
    const editMeta = attrMeta['edit'];
    if (!isPlainObject(editMeta)) {
      return undefined;
    }
    const mainField = editMeta['mainField'];
    if (typeof mainField === 'string' && mainField.trim().length > 0) {
      return mainField.trim();
    }
    if (
      isPlainObject(mainField) &&
      typeof mainField['name'] === 'string' &&
      mainField['name'].trim().length > 0
    ) {
      return mainField['name'].trim();
    }
    return undefined;
  };
}
