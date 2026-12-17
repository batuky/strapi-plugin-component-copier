export * from './types';
export * from './utils';
export * from './populate';
export * from './permission-populate';
export * from './sanitizer';
export * from './clipboard';
export * from './compatibility';
// Resolution planning and reconcile stay internal to core's Reference Resolution flow.
export {
  appliesLocaleResolution,
  applyExternalRefsToData,
  applyOriginGuard,
  isSameOrigin,
  type ApplyOriginGuardOptions,
  type ExternalRefFormatters,
  type MissingLocalizationKeys,
  type OriginGuardResult,
} from './references';
export * from './placement';
export * from './controller';
export * from './slot-copy';
export * from './reference-resolution';
