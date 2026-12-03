import { PLUGIN_ID } from '../pluginId';
import en from '../translations/en.json';

export type TranslationKey = keyof typeof en;

export function getTrad(key: TranslationKey): string {
  return `${PLUGIN_ID}.${key}`;
}

export function prefixTranslations(
  data: Record<string, string>,
  pluginId = PLUGIN_ID,
): Record<string, string> {
  const prefixed: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    prefixed[`${pluginId}.${key}`] = value;
  }
  return prefixed;
}
