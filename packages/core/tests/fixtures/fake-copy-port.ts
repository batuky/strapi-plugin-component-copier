import type {
  AttributeSchema,
  CopyPort,
  DocumentStatus,
  SchemaRegistry,
  StrapiMajor,
} from '../../src/index';
import { createPageSchemaRegistry } from './page-schema';

type Entry = Record<string, unknown>;

export interface FakeCopyPortOptions {
  /** The persisted Source Entry, or null when it does not exist (or is hidden by the permission query). */
  entry: Entry | null;
  registry?: SchemaRegistry;
  modelUid?: string;
  strapiMajor?: StrapiMajor;
  canReadEntry?: (entry: Entry) => boolean;
  sanitizeOutput?: (entry: Entry) => Entry;
  mainFieldFor?: (
    componentUid: string,
    attribute: string,
  ) => Promise<string | undefined> | string | undefined;
  sourceStatus?: DocumentStatus;
}

const NESTED_TYPES = new Set(['component', 'dynamiczone', 'media', 'relation']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Without a nested populate, Strapi returns only the component's own scalar fields. */
function stripUnpopulated(
  item: Entry,
  attributes: Record<string, AttributeSchema> | undefined,
): Entry {
  const result: Entry = {};
  for (const [key, value] of Object.entries(item)) {
    const attr = attributes?.[key];
    if (attr && NESTED_TYPES.has(attr.type)) {
      continue;
    }
    result[key] = value;
  }
  return result;
}

/**
 * Fake copy port holding one persisted Source Entry. It models Strapi's ORM once, here, so
 * adapter fakes do not have to:
 * - a Dynamic Zone populated with `on` returns only items whose `__component` is a key of `on`
 *   (`WHERE component_type IN (Object.keys(on))`), so a missing key shifts item indices;
 * - an `on` entry of `true` returns that component without its nested components, media, or
 *   relations.
 */
export interface FakeCopyPort extends CopyPort {
  populateCalls: Array<Record<string, unknown>>;
}

export function createFakeCopyPort(options: FakeCopyPortOptions): FakeCopyPort {
  const registry = options.registry ?? createPageSchemaRegistry();
  const modelUid = options.modelUid ?? 'api::page.page';
  const populateCalls: Array<Record<string, unknown>> = [];

  return {
    strapiMajor: options.strapiMajor ?? 4,
    registry,
    populateCalls,
    ...(options.sourceStatus ? { sourceStatus: options.sourceStatus } : {}),
    ...(options.mainFieldFor ? { mainFieldFor: options.mainFieldFor } : {}),
    async fetchSourceEntry(populate) {
      populateCalls.push(populate);
      if (!options.entry) {
        return null;
      }
      const clone = structuredClone(options.entry);
      const model = registry.contentTypes[modelUid];
      for (const [slotName, slotPopulate] of Object.entries(populate)) {
        const attr = model?.attributes[slotName];
        if (attr?.type !== 'dynamiczone' || !Array.isArray(clone[slotName])) {
          continue;
        }
        const on = isPlainObject(slotPopulate) && isPlainObject(slotPopulate['on'])
          ? slotPopulate['on']
          : null;
        if (!on) {
          continue;
        }
        clone[slotName] = (clone[slotName] as unknown[])
          .filter(
            (item): item is Entry =>
              isPlainObject(item) && typeof item['__component'] === 'string' && item['__component'] in on,
          )
          .map((item) => {
            const uid = item['__component'] as string;
            return on[uid] === true
              ? stripUnpopulated(item, registry.components[uid]?.attributes)
              : item;
          });
      }
      return clone;
    },
    canReadEntry(entry) {
      return options.canReadEntry ? options.canReadEntry(entry) : true;
    },
    async sanitizeOutput(entry) {
      return options.sanitizeOutput ? options.sanitizeOutput(entry) : entry;
    },
  };
}
