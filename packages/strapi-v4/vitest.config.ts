import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@strapi-plugin-component-copier/core': path.resolve(__dirname, '../core/src/index.ts'),
      '@strapi/helper-plugin': path.resolve(__dirname, './tests/fixtures/helper-plugin-stub.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    server: {
      deps: {
        inline: [/@strapi\/design-system/, /@strapi\/ui-primitives/, /@strapi\/icons/],
      },
    },
  },
});
