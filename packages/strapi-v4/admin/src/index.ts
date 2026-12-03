import type React from 'react';
import { ComponentCopierPanel } from './components/ComponentCopierPanel';
import { PLUGIN_ID } from './pluginId';
import enTranslations from './translations/en.json';
import trTranslations from './translations/tr.json';
import { prefixTranslations } from './utils/trad';

export interface StrapiV4AdminApp {
  registerPlugin: (plugin: { id: string; name: string; isReady?: boolean }) => void;
  injectContentManagerComponent: (
    containerName: string,
    blockName: string,
    component: { name: string; Component: React.ComponentType },
  ) => void;
}

const TRANSLATION_CATALOG: Record<string, Record<string, string>> = {
  en: enTranslations,
  tr: trTranslations,
};

const adminPlugin = {
  register(app: StrapiV4AdminApp): void {
    app.registerPlugin({
      id: PLUGIN_ID,
      name: 'Component Copier',
      isReady: true,
    });
  },

  bootstrap(app: StrapiV4AdminApp): void {
    app.injectContentManagerComponent('editView', 'right-links', {
      name: PLUGIN_ID,
      Component: ComponentCopierPanel,
    });
  },

  async registerTrads({
    locales,
  }: {
    locales: string[];
  }): Promise<Array<{ data: Record<string, string>; locale: string }>> {
    return locales.map((locale) => {
      const catalog = TRANSLATION_CATALOG[locale];
      return {
        data: catalog ? prefixTranslations(catalog, PLUGIN_ID) : {},
        locale,
      };
    });
  },
};

export default adminPlugin;
export { ComponentCopierPanel, PLUGIN_ID };
export { useComponentCopier } from './hooks/useComponentCopier';
export type { CopyableSlotBlock, UseComponentCopierResult } from './hooks/useComponentCopier';
export {
  formatComponentForV4Form,
  formatJsonForV4,
  formatTimeForV4,
  getNextV4TempKey,
} from './utils/form-state';
