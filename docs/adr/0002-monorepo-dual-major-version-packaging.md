# Monorepo with dual major-version npm tracks

Strapi v4 and v5 plugins have incompatible entrypoints, Design System versions, admin hooks, and Content Manager form-state relation shapes, yet share the same core schema traversal, sanitization, validation, and clipboard payload logic. We keep one `pnpm` monorepo with a Strapi-agnostic `packages/core` and thin `packages/strapi-v4` and `packages/strapi-v5` adapters, published under the single npm package name `strapi-plugin-component-copier` as `1.x` (`strapi-v4` dist-tag) for Strapi v4 and `2.x` (`latest` dist-tag) for Strapi v5.

## Considered Options

- **Two separate npm packages (`strapi-plugin-component-copier` and `...-v4`)**: Simpler publishing scripts, but splits Marketplace presence, documentation, and brand identity.
- **Single dual-compatible runtime package**: Blocked by incompatible `package.json` `exports`, peer dependencies (`@strapi/strapi` v4 vs v5, Design System v1 vs v2), and Strapi Marketplace version detection.
