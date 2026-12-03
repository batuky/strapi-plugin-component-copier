import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_HISTORY_ITEMS,
} from '@strapi-plugin-component-copier/core';

export interface ComponentCopierPluginConfig {
  maxDepth: number;
  maxHistoryItems: number;
}

const config = {
  default: (): ComponentCopierPluginConfig => ({
    maxDepth: DEFAULT_MAX_DEPTH,
    maxHistoryItems: DEFAULT_MAX_HISTORY_ITEMS,
  }),
  validator(userConfig: Record<string, unknown>): void {
    if (userConfig['maxDepth'] !== undefined) {
      const value = userConfig['maxDepth'];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new Error('component-copier config "maxDepth" must be a positive integer.');
      }
    }
    if (userConfig['maxHistoryItems'] !== undefined) {
      const value = userConfig['maxHistoryItems'];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new Error('component-copier config "maxHistoryItems" must be a positive integer.');
      }
    }
  },
};

export default config;
