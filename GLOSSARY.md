# Component Copier

A schema-driven Strapi plugin that copies components—with their nested components, media references, and relations—between Content Manager entries across Strapi v4 and Strapi v5.

## Language

**Source Entry**:
The persisted Content Manager entry from which a component is copied via the server.
_Avoid_: Origin page, source record

**Target Entry**:
The Content Manager entry currently open in the Edit View where a copied component is injected into unsaved form state.
_Avoid_: Destination page, target record

**Component Slot**:
A schema-defined attribute on an entry that holds component data—a Single Component field, a Repeatable Component list, or a Dynamic Zone.
_Avoid_: Field container, component field

**Clipboard Item**:
A versioned, self-contained snapshot of one copied component—including its nested components, field values, and external reference metadata—stored in the browser clipboard history or exchanged as JSON.
_Avoid_: Copied block, payload, snippet

**Clipboard History**:
The bounded, browser-local list of recent Clipboard Items persisted in `localStorage` across entries and tabs.
_Avoid_: Cache, clipboard stack

**External Reference**:
A link from inside a component to data owned outside that component's row tree—either a Media Asset or a Relation Target.
_Avoid_: Foreign key, nested link

**Media Asset**:
An existing file record in Strapi's Media Library that a copied component references without duplicating the underlying uploaded file.
_Avoid_: Uploaded copy, cloned image

**Relation Target**:
An existing content-type entry linked from inside a component; preserved by reference rather than cloned as a new entry.
_Avoid_: Linked record, foreign entity

**Locale Resolution**:
The process of mapping a localized Relation Target from the Source Entry's locale to its corresponding localization in the Target Entry's locale, skipping and reporting any missing localization. It applies only when the Relation Target's content type is localized in the current schema and both locales are known and differ. A localization counts as *missing* only when the editor can read the Relation Target in the source locale; a target that is gone or unreadable is dropped instead, so its existence is never disclosed.
_Avoid_: Translation lookup, i18n sync

**Main Field**:
The attribute whose value labels a Relation Target in the Edit View, as configured in the Content Manager for that relation field within its component, falling back to the target content type's default.
_Avoid_: Display field, label field, title

**Paste Placement**:
The chosen destination behavior when injecting a Clipboard Item—top, bottom, or after a specific index for Dynamic Zones and Repeatable Components, or an explicit overwrite for a populated Single Component.
_Avoid_: Drop target, insert mode

**Schema Drift**:
A non-fatal mismatch where a Clipboard Item's component UID is accepted by the Target Entry, but one or more fields were removed or changed type in the target schema and are skipped with a warning.
_Avoid_: Schema error, version mismatch

