# strapi-plugin-component-copier

A schema-driven, zero-config Strapi plugin that copies components—with their nested components, Media Assets, and Relation Targets—between Content Manager entries across **Strapi v5** and **Strapi v4**.

## Version Matrix

Both Strapi major versions are published under the single npm package name `strapi-plugin-component-copier` (see [ADR-0002](docs/adr/0002-monorepo-dual-major-version-packaging.md)):

| Strapi Version | Plugin Major | npm Dist-Tag | Install Command |
|---|---|---|---|
| **Strapi v5** (`^5.0.0`) | `2.x` | `latest` | `npm install strapi-plugin-component-copier` |
| **Strapi v4** (`^4.15.0`) | `1.x` | `strapi-v4` | `npm install strapi-plugin-component-copier@strapi-v4` |

## Installation

### Strapi v5

```bash
npm install strapi-plugin-component-copier
# or
yarn add strapi-plugin-component-copier
# or
pnpm add strapi-plugin-component-copier
```

### Strapi v4

```bash
npm install strapi-plugin-component-copier@strapi-v4
# or
yarn add strapi-plugin-component-copier@strapi-v4
# or
pnpm add strapi-plugin-component-copier@strapi-v4
```

Then rebuild your Strapi admin panel and restart Strapi:

```bash
npm run build
npm run develop
```

## Zero-Config Usage

Component Copier is auto-enabled by Strapi's plugin discovery and works out of the box with **zero configuration** and **zero custom RBAC setup**.

### 1. Open Component Copier in the Edit View Sidebar

Open any saved **Source Entry** in the Content Manager Edit View. The **Component Copier** card appears inside Strapi's official right sidebar panel (`right-links` in v4, `addEditViewSidePanel` in v5) with zero idle API calls on load.

![Component Copier sidebar panel in Strapi Content Manager Edit View](docs/images/01-sidebar-panel.png)

### 2. Search & Copy Any Component Slot Item

Click **Copy Component…** to open the searchable Copy modal listing every populated **Component Slot** (Single Components, Dynamic Zone blocks, and Repeatable Component items) with index numbers, component UIDs, previews, and nested/media/relation counts. If the Source Entry has unsaved form changes, a non-blocking warning reminds you that Copy reads the last persisted database version.

![Copy Component modal listing Single, Dynamic Zone, and Repeatable Component items](docs/images/02-copy-modal.png)

### 3. Paste with Placement, Clipboard History & Locale Resolution

Open any compatible **Target Entry** (same content type, another content type, or another `i18n` locale). Click **Paste Latest** for one-click pasting, or open **Paste / Clipboard…** to:

- Pick any item from your bounded browser **Clipboard History** (or switch to **JSON Exchange** to export/import across browsers or environments).
- Choose the target **Component Slot** and **Paste Placement** (**Bottom**, **Top**, **After item #N**, or explicit overwrite confirmation for a populated Single Component).
- Review automatic **Locale Resolution**, **Origin Guard**, or **Schema Drift** notices before injecting into unsaved form state.
- Inspect and edit the pasted block live in the form, then click **Save** (and **Publish** when ready). Nothing is auto-saved on paste.

![Paste and Clipboard History modal with Paste Placement and Locale Resolution](docs/images/03-paste-modal.png)

## Optional Configuration

Both defaults (`maxDepth: 10`, `maxHistoryItems: 10`) can be customized in `config/plugins.ts` (or `config/plugins.js`):

```ts
export default () => ({
  'component-copier': {
    enabled: true,
    config: {
      // Maximum nested component depth traversed during server-side copy (default: 10)
      maxDepth: 10,
      // Maximum number of Clipboard Items kept in browser Clipboard History (default: 10)
      maxHistoryItems: 10,
    },
  },
});
```

## Features

- **All three `Component Slot` types:** Copy and paste blocks across Dynamic Zones, Single Components (e.g. `metadata`), and Repeatable Components (including schema `max` limit checks).
- **Deep nested components:** Automatically traverses and preserves nested single and repeatable components multiple levels deep with cycle protection and configurable `maxDepth`.
- **Full field fidelity:** Preserves scalars, enumerations, dates/times, JSON fields, custom fields, CKEditor HTML `richtext`, and Strapi v5 `blocks` verbatim.
- **Server-side targeted Copy (ADR-0001 & ADR-0003):** Reads persisted data via a lightweight authenticated admin endpoint (`POST /component-copier/copy`) using a targeted single-slot populate query—never `populateDeep(Infinity)` across the whole entry—so lazy-loaded relations inside components are never silently dropped and server memory/GC stays bounded on large schemas.
- **Safe form-state Paste:** Strips internal database IDs (`id`, `documentId`), regenerates Strapi-version-specific transient keys (`__temp_key__`), and injects directly into the Target Entry's unsaved form state with a dirty-form warning when copying from an entry with unsaved edits.
- **Preserved `External Reference`s (ADR-0004):**
  - **`Media Asset`s** (single and multiple) are preserved by reference without duplicating files in local storage or S3.
  - **`Relation Target`s** (all four cardinalities: `oneToOne`, `oneToMany`, `manyToOne`, `manyToMany`) are preserved by reference with minimal field projection.
- **Cross-locale `Locale Resolution`:** When pasting between `i18n` locales on the same Strapi origin, a single batched `POST /component-copier/resolve` call maps localized `Relation Target`s to their matching localization in the Target Entry's locale, preserves non-localized targets as-is, and skips missing localizations or deleted references with clear non-blocking warnings.
- **Cross-origin Origin Guard:** Every `Clipboard Item` records its `sourceOrigin`. When pasting across different origins (including subdomain differences such as staging → production via JSON export/import), all `External Reference`s are automatically stripped with a warning so colliding IDs never silently link the wrong media file or relation entry—while keeping component structure, nested components, and content intact.
- **`Clipboard History` & JSON exchange:** Persists a bounded browser-local `Clipboard History` in `localStorage` synced across open tabs, with single-item delete, clear history, compatibility badges, and versioned JSON export/import.
- **`Schema Drift` resilience:** If a target component schema removed or changed the type of individual fields, incompatible fields are skipped with non-blocking warnings while all matching fields paste cleanly.
- **Built-in Content Manager RBAC:** Uses Strapi's native Content Manager `read` permissions (`permission-checker`) on copy and reference resolution, automatically strips `password` and `private` attributes, and enforces standard Content Manager `update` permissions when the editor clicks Save.

## Architecture & Out-of-Scope Notes

- **Persisted Source Entry reads only:** Copy reads persisted database state via the server so lazy-loaded relations inside components are always complete. If the Source Entry has unsaved edits, the Copy modal displays a non-blocking warning reminding editors to save first.
- **Top-level `Component Slot` selection:** Editors copy top-level Dynamic Zone blocks, Single Components, or Repeatable Component items (each automatically carrying its full nested component subtree); copying an isolated nested sub-component out of its parent is out of scope.
- **No custom plugin RBAC matrix:** Access control delegates directly to Strapi's built-in Content Manager `read`/`update` and Media Library permissions.
- **No cross-origin heuristic matching:** Cross-origin JSON pastes deterministically strip `External Reference`s rather than guessing media files or entries by filename or slug.

See [GLOSSARY.md](GLOSSARY.md) and [`docs/adr/`](docs/adr/) for canonical domain terminology and architecture decision records.

## Contributing & Local Development

This repository is a `pnpm` monorepo containing:

- `packages/core` (`@strapi-plugin-component-copier/core`, private) — Strapi-agnostic schema traversal, targeted populate builder, snapshot sanitizer, `Clipboard History`, compatibility/`Schema Drift`, `Paste Placement`, and `External Reference` helpers.
- `packages/strapi-v4` (`1.x` / `strapi-v4` release track) — Strapi v4 server & admin adapter (`@strapi/design-system` v1, `@strapi/helper-plugin`, Entity Service).
- `packages/strapi-v5` (`2.x` / `latest` release track) — Strapi v5 server & admin adapter (`@strapi/design-system` v2, `@strapi/strapi/admin`, Document Service, `@strapi/sdk-plugin`).

### Commands

```bash
# Install workspace dependencies
pnpm install

# Build all packages (includes `strapi-plugin build && strapi-plugin verify` for v5)
pnpm -r build

# Strict TypeScript typecheck across all packages
pnpm -r typecheck

# Run all unit & integration tests
pnpm -r test

# Run dual-track packaging verification tests & npm pack --dry-run check
pnpm run test:packaging
pnpm run pack:verify
```

### Staging a Dual-Track Release

```bash
# Verify both v4 (1.x, tag: strapi-v4) and v5 (2.x, tag: latest) tarballs
pnpm run pack:verify

# Stage a publish-ready directory for npm publish
node scripts/stage-release.mjs --track v4 --out ./release-v4
node scripts/stage-release.mjs --track v5 --out ./release-v5
```

## License

[MIT](LICENSE) © Batuhan Kaya
