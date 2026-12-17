export type SlotKind = 'single' | 'repeatable' | 'dynamiczone';

export type StrapiMajor = 4 | 5;

export type DocumentStatus = 'draft' | 'published';

export type RelationTargetStatus = 'draft' | 'published' | 'modified';

export type RelationType = 'oneToOne' | 'oneToMany' | 'manyToOne' | 'manyToMany';

export interface BaseAttributeSchema {
  type: string;
  private?: boolean;
  required?: boolean;
}

export interface ComponentAttributeSchema extends BaseAttributeSchema {
  type: 'component';
  component: string;
  repeatable?: boolean;
  min?: number;
  max?: number;
}

export interface DynamicZoneAttributeSchema extends BaseAttributeSchema {
  type: 'dynamiczone';
  components: string[];
  min?: number;
  max?: number;
}

export interface MediaAttributeSchema extends BaseAttributeSchema {
  type: 'media';
  multiple?: boolean;
  allowedTypes?: string[];
}

export interface RelationAttributeSchema extends BaseAttributeSchema {
  type: 'relation';
  relation: string;
  target?: string;
}

export interface EnumerationAttributeSchema extends BaseAttributeSchema {
  type: 'enumeration';
  enum: string[];
}

export interface CustomFieldAttributeSchema extends BaseAttributeSchema {
  type: 'customField';
  customField: string;
  options?: Record<string, unknown>;
}

export interface ScalarAttributeSchema extends BaseAttributeSchema {
  type:
    | 'string'
    | 'text'
    | 'richtext'
    | 'blocks'
    | 'email'
    | 'password'
    | 'integer'
    | 'biginteger'
    | 'float'
    | 'decimal'
    | 'date'
    | 'time'
    | 'datetime'
    | 'timestamp'
    | 'boolean'
    | 'json'
    | 'uid';
}

export type AttributeSchema =
  | ComponentAttributeSchema
  | DynamicZoneAttributeSchema
  | MediaAttributeSchema
  | RelationAttributeSchema
  | EnumerationAttributeSchema
  | CustomFieldAttributeSchema
  | ScalarAttributeSchema;

export interface ContentTypeSchema {
  uid: string;
  attributes: Record<string, AttributeSchema>;
  mainField?: string;
  options?: {
    draftAndPublish?: boolean;
  };
  pluginOptions?: {
    i18n?: {
      localized?: boolean;
    };
  };
}

export interface ComponentSchema {
  uid: string;
  attributes: Record<string, AttributeSchema>;
  info?: {
    displayName?: string;
  };
}

export interface SchemaRegistry {
  contentTypes: Record<string, ContentTypeSchema>;
  components: Record<string, ComponentSchema>;
}

export interface ComponentSlotInfo {
  name: string;
  kind: SlotKind;
  componentUids: string[];
  min?: number;
  max?: number;
  required?: boolean;
}

export interface MediaAssetMetadata {
  id: number;
  name: string;
  url: string;
  mime?: string;
  width?: number | null;
  height?: number | null;
  formats?: Record<string, unknown> | null;
  alternativeText?: string | null;
  caption?: string | null;
}

export interface ExternalMediaRef {
  kind: 'media';
  path: string;
  multiple: boolean;
  ids: number[];
  metadata: MediaAssetMetadata[];
}

export interface RelationTargetRefItem {
  id?: number;
  documentId?: string;
  mainField?: string;
  publishedAt?: string | null;
  locale?: string | null;
  status?: RelationTargetStatus;
}

export interface ExternalRelationRef {
  kind: 'relation';
  path: string;
  targetUid: string;
  relationType: RelationType;
  isLocalizedTarget: boolean;
  mainFieldName?: string;
  items: RelationTargetRefItem[];
}

export type ExternalRef = ExternalMediaRef | ExternalRelationRef;

export interface ClipboardItemV1 {
  schemaVersion: 1;
  clipId: string;
  copiedAt: string;
  strapiMajor: StrapiMajor;
  sourceOrigin: string;
  sourceModelUid: string;
  sourceSlot: string;
  sourceSlotKind: SlotKind;
  sourceLocale: string | null;
  sourceStatus?: DocumentStatus;
  componentUid: string;
  previewLabel: string;
  counts: {
    nested: number;
    media: number;
    relations: number;
  };
  data: Record<string, unknown>;
  externalRefs: ExternalRef[];
}

export type CopierWarningCode =
  | 'STRIPPED_SENSITIVE_FIELD'
  | 'MAX_DEPTH_REACHED'
  | 'CYCLE_DETECTED'
  | 'SCHEMA_DRIFT_UNKNOWN_FIELD'
  | 'SCHEMA_DRIFT_TYPE_MISMATCH'
  | 'CROSS_ORIGIN_REFS_STRIPPED'
  | 'MISSING_MEDIA_ASSET'
  | 'MISSING_RELATION_TARGET'
  | 'MISSING_LOCALE_TARGET'
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'UNSAVED_SOURCE_CHANGES';

export interface CopierWarning {
  code: CopierWarningCode;
  message: string;
  path?: string;
  field?: string;
  count?: number;
  details?: Record<string, unknown>;
}

export const DEFAULT_MAX_DEPTH = 10;
export const DEFAULT_MAX_HISTORY_ITEMS = 10;
export const CLIPBOARD_STORAGE_KEY = 'strapi-plugin-component-copier:history:v1';

export const MEDIA_POPULATE_FIELDS = [
  'id',
  'name',
  'url',
  'mime',
  'width',
  'height',
  'formats',
  'alternativeText',
  'caption',
] as const;

export function getComponentSlots(contentType: ContentTypeSchema): ComponentSlotInfo[] {
  const slots: ComponentSlotInfo[] = [];
  for (const [name, attr] of Object.entries(contentType.attributes)) {
    if (attr.type === 'component') {
      slots.push({
        name,
        kind: attr.repeatable ? 'repeatable' : 'single',
        componentUids: [attr.component],
        min: attr.min,
        max: attr.max,
        required: attr.required,
      });
    } else if (attr.type === 'dynamiczone') {
      slots.push({
        name,
        kind: 'dynamiczone',
        componentUids: [...attr.components],
        min: attr.min,
        max: attr.max,
        required: attr.required,
      });
    }
  }
  return slots;
}
