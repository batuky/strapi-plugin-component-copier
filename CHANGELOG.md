# Changelog

All notable changes to `@strapi-component-copier/strapi-v4` (1.x track) and `@strapi-component-copier/strapi-v5` (2.x track) are documented in this file.

## v4 `1.1.1` / v5 `2.1.1`

### Behaviour fixes

- **Copy works for editors with row-level read conditions (v4, v5; #30):** Editors whose Content Manager `read` permission carries a row-level condition (such as the built-in Author role's "Is creator" condition) can now copy a Component Slot from any Source Entry they are allowed to read, while unauthorized entries remain refused. Copy merges the populate fields required by the permission-scoped query (for example `createdBy`) into its targeted single-slot query and strips permission-only fields from the Copy response and Clipboard Item.
- **Paste keeps Relation Targets under row-level read conditions (v4, v5; #31):** Reference resolution and Locale Resolution (including the Strapi v5 source-locale check behind missing-localization warnings) now include the fields required by row-level read conditions when querying Relation Targets. Readable Relation Targets are preserved, unreadable ones are dropped with the existing non-blocking warning, and permission-only fields never appear in the resolve response.
- **Disable Paste on read-only forms (v4, v5; #32):** **Paste Latest** and the paste action in the Paste modal are now unavailable—and paste execution refuses to mutate form state—on the Strapi v5 Published tab and whenever the editor cannot update the Target Entry (or create a new, unsaved entry) on both majors. The sidebar panel shows a translated reason while Copy, Clipboard History browsing, and JSON export remain available. *Strapi v4 limit:* Strapi v4 does not evaluate conditional update permissions against the open entry in the Edit View, so Paste follows Strapi's own Save button there.
- **Accurate publication status on pasted Relation Targets (v5; #33):** Pasted Relation Targets on Strapi v5 now show the same publication status badge as the Content Manager displays after save and reload (including no badge when Draft & Publish is disabled on the target content type), using batched status lookups per target type. Existing Clipboard History items remain compatible.
- **Schema Drift notice and compatibility badges before paste (v5; #34):** The Strapi v5 Paste modal now matches Strapi v4 by showing a non-blocking Schema Drift notice listing fields that will be skipped before pasting and displaying compatibility badges on every Clipboard History item, sharing the compatibility and drift rules with v4.
- **Ignore client-supplied Main Field during reference resolution (v4, v5; #35):** Reference resolution now determines the Main Field strictly on the server and never forwards a client-supplied `mainFieldName` to database queries, preventing errors on crafted resolve requests while continuing to honour the Content Manager's configured Main Field when present.

## v4 `1.1.0` / v5 `2.1.0`

### Architecture

- Core now owns the Slot Copy and Reference Resolution flows end to end behind narrow, version-specific adapter ports (`ADR-0005`), eliminating behavioural drift between Strapi v4 and Strapi v5.

### Behaviour fixes

- **Consistent Copy HTTP status codes across v4 and v5:** Requesting a Component Slot with the wrong `slotKind` or an invalid `index` (missing, negative, or non-integer) now returns `400 Bad Request` on both majors (previously `404` on Strapi v4). An out-of-range index still returns `404`. Collection-type copy requests without `entryId` (v4) or `documentId` (v5) now return `400 Bad Request` after model-level read RBAC.
- **Null source locale for non-localized Source Entries:** Copying from a non-localized Source Entry now always records `sourceLocale: null` on both majors (previously Strapi v4 recorded the request locale), preventing spurious cross-locale warnings on paste. When field-level permissions strip `locale` from a localized entry, core falls back to the raw entry's locale before the requested locale.
- **Locale Resolution uses the current schema:** Both majors now derive whether a Relation Target content type is localized from the current Strapi schema rather than trusting the `isLocalizedTarget` hint stored in a Clipboard Item. Locale Resolution applies only when the target type is localized in the current schema and both `sourceLocale` and `targetLocale` are present and differ.
- **Unreadable Relation Targets reported as dropped:** Relation Targets that are deleted or unreadable under the editor's permissions are dropped and reported as `MISSING_RELATION_TARGET` rather than disclosed as missing localizations. A localization counts as `MISSING_LOCALE_TARGET` only when the editor can read the target in the source locale.
- **Configured Main Field honoured:** Relation chips in pasted components now use the Main Field configured in the Content Manager for that relation attribute within its component (`metadatas.<attribute>.edit.mainField`), falling back to the target content type's default. Resolved relation External References carry `mainFieldName`, removing layout-metadata guessing on v4 and the `resolvedMainFieldsRef` / `targetMainFields` side channel on v5. Clipboard Items stay `schemaVersion: 1` and older Clipboard History items without `mainFieldName` remain valid.
- **Unified Paste Latest modal fallback across v4 and v5:** When **Paste Latest** requires target Component Slot selection (`TARGET_SLOT_REQUIRED`) or Single Component overwrite confirmation (`OVERWRITE_CONFIRMATION_REQUIRED`), both Strapi v4 and Strapi v5 now open the Paste modal with the latest Clipboard Item selected and without a false error notification.
- **Strapi v5 filters cross-tab `storage` events by clipboard key:** Strapi v5 now reloads Clipboard History only for `storage` events on the clipboard storage key (`CLIPBOARD_STORAGE_KEY`) or a full `localStorage.clear()`, matching Strapi v4 and avoiding needless reloads on unrelated admin writes.

## v4 `1.0.0` / v5 `2.0.0`

- Initial releases for Strapi v4 (`1.0.0`) and Strapi v5 (`2.0.0`).
