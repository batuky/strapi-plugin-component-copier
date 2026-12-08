# Changelog

All notable changes to `@strapi-component-copier/strapi-v4` (1.x track) and `@strapi-component-copier/strapi-v5` (2.x track) are documented in this file.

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
