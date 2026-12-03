# Reference preservation and cross-origin stripping for external references

Media Assets and Relation Targets are preserved by reference rather than cloned: duplicating uploaded files on S3/upload providers creates memory/GC pressure and orphaned files if the editor discards form edits, while cloning related entities pollutes target collections. Because numeric IDs and document IDs are only meaningful within a single Strapi database, every Clipboard Item records its `sourceOrigin`: same-origin pastes run a lightweight server resolve check to drop deleted references and perform Locale Resolution, whereas cross-origin pastes (including subdomain differences such as staging to production) automatically strip all External References and warn the editor so colliding IDs never silently link the wrong asset or entry.

## Consequences

- Cross-environment JSON transfers safely carry full component structure, nested components, scalars, and rich text without risking silent media or relation mis-linking.
- Same-origin pastes handle deleted assets and `i18n` cross-locale mismatches gracefully before the editor clicks Save.
