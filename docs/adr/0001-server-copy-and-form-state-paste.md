# Server-side copy and form-state paste

In Strapi v4 and v5 Content Manager, relations inside components are lazy-loaded, so reading client form state during Copy drops unloaded relations and risks colliding internal row IDs. Therefore, Copy always reads persisted data from a server deep-populate endpoint (warning editors when the Source Entry has unsaved edits), while Paste always injects sanitized data into the Target Entry's Content Manager form state so editors can inspect and edit before saving or publishing.

## Considered Options

- **Client-only copy & paste**: Fast, but silently drops lazy-loaded relations inside components.
- **Hybrid client + server merge on copy**: Preserves unsaved edits, but breaks easily when unsaved blocks are reordered, added, or lack database IDs.
- **Server-side direct write on paste**: Avoids form-state mapping per Strapi version, but bypasses editor review, live validation, and draft/publish control.
