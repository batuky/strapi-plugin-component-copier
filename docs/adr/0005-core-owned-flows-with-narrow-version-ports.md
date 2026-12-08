# Core-owned flows with narrow version ports

ADR-0002 calls the `strapi-v4` and `strapi-v5` packages thin adapters, but in practice each re-implemented the copy and reference-resolution flows between core's entry and exit points, and the two drifted (different HTTP statuses, Locale Resolution rules, and source-locale handling). We decided that core owns each server flow end to end (slot and index validation, populate building, stale-hint retry, item extraction, error taxonomy, Locale Resolution, reconcile), and each adapter implements only a narrow port: building and running the permission-scoped query, row-level RBAC and output sanitization, and the genuinely version-specific lookups (v4 `localizations` vs v5 `documentId` + locale, Content Manager configuration reads).

## Considered Options

- **Keep orchestration in each adapter, share only helpers**: Lets each major follow its own Strapi idioms, but every rule is written twice, behaviour drifts silently, and core rules can only be tested through heavy Strapi fakes that must imitate ORM semantics.

## Consequences

- Core tests run the full flows against a fake port, and that fake models Strapi ORM behaviour (such as Dynamic Zone `component_type` filtering) once. Adapter tests shrink to contract tests of the port plus one smoke test.
- Core returns typed failure reasons; mapping reasons to HTTP statuses happens in one table, so both majors answer identically.
