import { ComponentCopierPanel } from './components/ComponentCopierPanel';
import { PLUGIN_ID } from './pluginId';
import enTranslations from './translations/en.json';
import trTranslations from './translations/tr.json';

interface StrapiAdminApp {
  registerPlugin: (config: { id: string; name: string }) => void;
  getPlugin: (pluginId: string) =>
    | {
        apis?: {
          addEditViewSidePanel?: (panels: Array<typeof ComponentCopierPanel>) => void;
        };
      }
    | undefined;
}

const TRANSLATION_CATALOG: Record<string, Record<string, string>> = {
  en: enTranslations,
  tr: trTranslations,
};

function prefixPluginTranslations(
  trad: Record<string, string>,
  pluginId: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(trad).map(([key, value]) => [`${pluginId}.${key}`, value]),
  );
}

const admin = {
  register(app: StrapiAdminApp) {
    app.registerPlugin({
      id: PLUGIN_ID,
      name: 'Component Copier',
    });
  },

  bootstrap(app: StrapiAdminApp) {
    const contentManager = app.getPlugin('content-manager');
    contentManager?.apis?.addEditViewSidePanel?.([ComponentCopierPanel]);
  },

  async registerTrads({ locales }: { locales: string[] }) {
    return Promise.all(
      locales.map(async (locale) => {
        const dict = TRANSLATION_CATALOG[locale];
        if (!dict) {
          return { data: {}, locale };
        }
        return {
          data: prefixPluginTranslations(dict, PLUGIN_ID),
          locale,
        };
      }),
    );
  },
};

export default admin;
