/**
 * Ordered role lists shared by the token generator, the brand schema and (via tokenNames) the
 * stylelint known-token rule. Kept separate from tokens.ts so the schema can use them without pulling
 * in the generator, and so the exhaustiveness checks below fail typecheck when brand/types.ts grows.
 */
import type { BrandLayout, ColorRole, RadiusRole } from '../../brand/types.ts';

/** Every non-syntax color role, in brand/types.ts order (also the emitted CSS order). */
export const COLOR_ROLES = [
  'bg',
  'surface',
  'surfaceRaised',
  'surfaceSunken',
  'border',
  'borderStrong',
  'fg',
  'fgMuted',
  'fgSubtle',
  'accent',
  'accentFg',
  'accentSubtle',
  'danger',
  'dangerFg',
  'dangerSubtle',
  'success',
  'successSubtle',
  'warning',
  'warningSubtle',
  'focusRing',
  'selection',
  'overlay',
  'scrollbarThumb',
  'scrollbarThumbHover',
  'scrollbarTrack',
  'messageUser',
  'messageUserFg',
  'messageAssistant',
  'codeBg',
  'codeFg',
  'motif',
] as const satisfies readonly ColorRole[];

/** Roles that get precomputed `-hover` / `-active` shades (interactive fills). */
export const DERIVED_SHADE_ROLES = [
  'accent',
  'danger',
  'surface',
  'surfaceRaised',
  'surfaceSunken',
  'messageUser',
] as const satisfies readonly ColorRole[];

export type LayoutLengthField = Exclude<keyof BrandLayout, 'minRowEstimatePx'>;

/** Every string-valued BrandLayout field → `--layout-<kebab>`. */
export const LAYOUT_LENGTH_FIELDS = [
  'navRailWidth',
  'sidebarWidth',
  'contentMaxWidth',
  'headerHeight',
  'bottomTabsHeight',
  'composerMaxHeight',
  'historyLoaderHeight',
  'touchTarget',
  'panelGap',
] as const satisfies readonly LayoutLengthField[];

/** Every corner role → `--radius-<role>`, in brand/types.ts order (small to large, then pill). */
export const RADIUS_ROLES = [
  'inline',
  'control',
  'field',
  'container',
  'message',
  'overlay',
  'panel',
  'pill',
] as const satisfies readonly RadiusRole[];

// Compile-time exhaustiveness: adding a role/field to brand/types.ts without listing it here fails tsc.
type Missing<All, Listed> = [Exclude<All, Listed>] extends [never] ? true : { missing: Exclude<All, Listed> };
export const COLOR_ROLES_ARE_EXHAUSTIVE: Missing<ColorRole, (typeof COLOR_ROLES)[number]> = true;
export const LAYOUT_FIELDS_ARE_EXHAUSTIVE: Missing<LayoutLengthField, (typeof LAYOUT_LENGTH_FIELDS)[number]> = true;
export const RADIUS_ROLES_ARE_EXHAUSTIVE: Missing<RadiusRole, (typeof RADIUS_ROLES)[number]> = true;

/** camelCase / dotted step → CSS custom-property segment (`surfaceRaised` → `surface-raised`, `0.5` → `0_5`). */
export function tokenSegment(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replaceAll('.', '_');
}
