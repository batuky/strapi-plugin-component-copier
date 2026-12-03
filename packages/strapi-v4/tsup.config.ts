import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      'server/index': 'server/src/index.ts',
    },
    format: ['cjs'],
    dts: true,
    clean: true,
    sourcemap: true,
    target: 'node18',
    noExternal: ['@strapi-plugin-component-copier/core'],
    external: ['@strapi/strapi'],
  },
  {
    entry: {
      'admin/index': 'admin/src/index.ts',
    },
    format: ['cjs'],
    dts: true,
    clean: false,
    sourcemap: true,
    target: 'es2020',
    noExternal: ['@strapi-plugin-component-copier/core'],
    external: [
      'react',
      'react-dom',
      'react-intl',
      'styled-components',
      '@strapi/helper-plugin',
      '@strapi/design-system',
      '@strapi/icons',
    ],
  },
]);
