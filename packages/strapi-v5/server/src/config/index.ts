import { DEFAULT_MAX_DEPTH, DEFAULT_MAX_HISTORY_ITEMS } from '@strapi-plugin-component-copier/core';

export interface ComponentCopierPluginConfig {
  maxDepth: number;
  maxHistoryItems: number;
}

const config = {
  default: {
    maxDepth: DEFAULT_MAX_DEPTH,
    maxHistoryItems: DEFAULT_MAX_HISTORY_ITEMS,
  } satisfies ComponentCopierPluginConfig,
  validator(userConfig: Record<string, unknown>) {
    if (
      userConfig['maxDepth'] !== undefined &&
      (typeof userConfig['maxDepth'] !== 'number' ||
        !Number.isInteger(userConfig['maxDepth']) ||
        userConfig['maxDepth'] < 1)
    ) {
      throw new Error('component-copier config "maxDepth" must be a positive integer.');
    }
    if (
      userConfig['maxHistoryItems'] !== undefined &&
      (typeof userConfig['maxHistoryItems'] !== 'number' ||
        !Number.isInteger(userConfig['maxHistoryItems']) ||
        userConfig['maxHistoryItems'] < 1)
    ) {
      throw new Error('component-copier config "maxHistoryItems" must be a positive integer.');
    }
  },
};

export default config;
