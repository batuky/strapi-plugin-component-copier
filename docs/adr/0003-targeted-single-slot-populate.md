# Targeted single-slot populate with minimal relation projection

Using `populateDeep(Infinity)` on an entire entry with large Dynamic Zones (e.g., 100+ component schemas) triggers heavy SQL joins, large payloads, and Node.js memory/GC pressure. Instead, the server copy endpoint inspects schema metadata to build a targeted populate query covering only the requested Component Slot and projects only the minimal fields required for Content Manager form state on relations (`id`, `documentId`, `mainField`, `publishedAt`, `locale`), capped by a maximum nesting depth and cycle guard.

## Consequences

- Copy latency and server heap usage stay proportional to the single copied component rather than the whole entry.
- Media assets and related entities are never deep-cloned or hydrated beyond lightweight display/link metadata.
