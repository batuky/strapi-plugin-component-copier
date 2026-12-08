import type {
  MediaAssetMetadata,
  RelationTargetLookup,
  RelationTargetQuery,
  RelationTargetRefItem,
  ResolvePort,
  SchemaRegistry,
} from '../../src/index';
import { createPageSchemaRegistry } from './page-schema';

/** A persisted Relation Target row as the fake "database" holds it. */
export interface FakeRelationTarget {
  id: number;
  documentId?: string;
  mainField?: string;
  /** Additional attribute values on the target row (e.g. `title`, `slug`, `code`). */
  fields?: Record<string, unknown>;
  locale?: string;
  publishedAt?: string | null;
  /** False when the editor's row-level permissions hide this row. Defaults to true. */
  readable?: boolean;
  localizations?: FakeRelationTarget[];
}

export interface FakeMediaAsset extends MediaAssetMetadata {
  /** False when the editor cannot read this asset. Defaults to true. */
  readable?: boolean;
}

export interface FakeResolvePortOptions {
  registry?: SchemaRegistry;
  media?: FakeMediaAsset[];
  /** Relation Target rows per content type UID. */
  targets?: Record<string, FakeRelationTarget[]>;
  mainFieldFor?: (
    componentUid: string,
    attribute: string,
  ) => Promise<string | undefined> | string | undefined;
}

export interface FakeResolvePort extends ResolvePort {
  mediaCalls: number[][];
  relationCalls: RelationTargetQuery[];
}

function toItem(row: FakeRelationTarget, mainFieldName?: string): RelationTargetRefItem {
  const item: RelationTargetRefItem = { id: row.id };
  if (row.documentId !== undefined) item.documentId = row.documentId;
  const rawFromField = mainFieldName ? row.fields?.[mainFieldName] : undefined;
  const resolvedMain =
    typeof rawFromField === 'string' && rawFromField.length > 0
      ? rawFromField
      : typeof rawFromField === 'number' && Number.isFinite(rawFromField)
        ? String(rawFromField)
        : row.mainField;
  if (resolvedMain !== undefined) item.mainField = resolvedMain;
  if (row.publishedAt !== undefined) item.publishedAt = row.publishedAt;
  if (row.locale !== undefined) item.locale = row.locale;
  return item;
}

/**
 * An in-memory resolve port that honours the port contract every adapter implements:
 * unreadable or absent rows are omitted, and when a target locale is requested a readable
 * source row whose readable localization in that locale is absent is reported as a missing
 * localization.
 */
export function createFakeResolvePort(options: FakeResolvePortOptions = {}): FakeResolvePort {
  const registry = options.registry ?? createPageSchemaRegistry();
  const media = options.media ?? [];
  const targets = options.targets ?? {};
  const mediaCalls: number[][] = [];
  const relationCalls: RelationTargetQuery[] = [];

  return {
    registry,
    mediaCalls,
    relationCalls,
    ...(options.mainFieldFor ? { mainFieldFor: options.mainFieldFor } : {}),
    async findMediaAssets(ids) {
      mediaCalls.push([...ids]);
      return media
        .filter((asset) => ids.includes(asset.id) && asset.readable !== false)
        .map(({ readable: _readable, ...meta }) => meta);
    },
    async findRelationTargets(query): Promise<RelationTargetLookup> {
      relationCalls.push(query);
      const found: Record<string, RelationTargetRefItem> = {};
      const missingLocalization: string[] = [];
      for (const row of targets[query.targetUid] ?? []) {
        const key =
          row.documentId !== undefined && query.documentIds.includes(row.documentId)
            ? row.documentId
            : query.ids.includes(row.id)
              ? String(row.id)
              : null;
        if (key === null || row.readable === false) {
          continue;
        }
        if (query.targetLocale === null || row.locale === query.targetLocale) {
          found[key] = toItem(row, query.mainFieldName);
          continue;
        }
        const counterpart = (row.localizations ?? []).find(
          (loc) => loc.locale === query.targetLocale && loc.readable !== false,
        );
        if (counterpart) {
          found[key] = toItem(counterpart, query.mainFieldName);
        } else {
          missingLocalization.push(key);
        }
      }
      return { found, missingLocalization };
    },
  };
}
