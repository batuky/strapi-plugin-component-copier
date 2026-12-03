import { PLUGIN_ID } from '../pluginId';

export function getTranslation(id: string): string {
  return `${PLUGIN_ID}.${id}`;
}
