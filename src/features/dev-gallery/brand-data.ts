/**
 * Data for the gallery's Brand sections (dev and e2e builds only), derived from the ACTIVE brand (active-brand.ts)
 * with the same pure modules the build and `pnpm brand:check` use, so nothing here is typed in and nothing can
 * drift:
 *  - token names: tools/vite-plugin-brand/roles.ts (`tokenSegment`, the generator's naming contract);
 *  - values: the brand object, normalized like the generator does (hex), plus oklch for reading;
 *  - contrast: tools/vite-plugin-brand/contrast.ts (`contrastReport`, the policy brand:check enforces);
 *  - "use for" notes: scripts/lib/design-bible-usage.ts (the notes the design bible's tables are generated from).
 * The colour groups below are the one registry the colour sections render from: a new role goes in one group (the
 * unit test fails until it does).
 */
// eslint-disable-next-line local/no-path-imports -- brand-independent helpers and slot vocabulary (BRAND_FILE swaps only brand.config.ts; '#brand' exposes neither), like packages/ui/src/Chart/series.ts.
import { echoedRole, schemeColorOf } from '../../../brand/color-refs.ts';
// eslint-disable-next-line local/no-path-imports -- the chart slot vocabulary, brand-independent (see above).
import { CHART_SERIES, type ChartSeries } from '../../../brand/chart-series.ts';
// eslint-disable-next-line local/no-path-imports -- the syntax scope vocabulary, brand-independent (see above).
import { SYNTAX_SCOPES, syntaxClass, type SyntaxScope } from '../../../brand/syntax-scopes.ts';
import type {
  BrandConfig,
  ColorRole,
  DurationStep,
  EasingStep,
  RadiusRole,
  SchemeColor,
  SchemeColorOrRole,
  ShadowStep,
  TypeScaleStep,
} from '../../../brand/types.ts';
import { COLOR_ROLE_USAGE } from '../../../scripts/lib/design-bible-usage.ts';
import { parseColor, toCssColor, toOklch } from '../../../tools/vite-plugin-brand/color.ts';
import { contrastReport, type ContrastColorRef } from '../../../tools/vite-plugin-brand/contrast.ts';
import { tokenSegment } from '../../../tools/vite-plugin-brand/roles.ts';
import type { ContrastItem } from '@cuckcode/ui/internal/types.ts';

export type Scheme = keyof SchemeColor;
export const SCHEMES = ['light', 'dark'] as const satisfies readonly Scheme[];
export type Token = `--${string}`;

/** The colour roles by job, in the order the sections show them (each role in exactly one group). */
export const COLOR_GROUPS = [
  { id: 'surfaces', roles: ['bg', 'surface', 'surfaceRaised', 'surfaceSunken'] },
  { id: 'inks', roles: ['fg', 'fgMuted', 'fgSubtle'] },
  { id: 'accent', roles: ['accent', 'accentFg', 'accentSubtle'] },
  {
    id: 'tones',
    roles: ['danger', 'dangerFg', 'dangerSubtle', 'success', 'successSubtle', 'warning', 'warningSubtle'],
  },
  { id: 'edges', roles: ['border', 'borderStrong', 'focusRing', 'selection'] },
  { id: 'messages', roles: ['messageUser', 'messageUserFg', 'messageAssistant', 'codeBg', 'codeFg'] },
  { id: 'chrome', roles: ['overlay', 'scrollbarThumb', 'scrollbarThumbHover', 'scrollbarTrack', 'motif'] },
] as const satisfies readonly { readonly id: string; readonly roles: readonly ColorRole[] }[];

export type ColorGroupId = (typeof COLOR_GROUPS)[number]['id'];

/** Which gallery section shows which colour groups (each section stays short enough for one screenshot). */
export const COLOR_SECTIONS = {
  'brand-colors': ['surfaces', 'inks'],
  'brand-accents': ['accent', 'edges'],
  'brand-tones': ['tones'],
  'brand-ui-colors': ['messages', 'chrome'],
} as const satisfies Readonly<Record<string, readonly ColorGroupId[]>>;

/** Token names, by the generator's naming contract (tools/vite-plugin-brand/tokens.ts). */
export const colorToken = (role: ColorRole): Token => `--color-${tokenSegment(role)}`;
export const chartToken = (slot: ChartSeries): Token => `--color-chart-${slot}`;
export const syntaxToken = (scope: SyntaxScope): Token => `--color-syntax-${tokenSegment(scope)}`;
export const fontToken = (role: 'sans' | 'display' | 'mono'): Token => `--font-${role}`;
export const fontSizeToken = (step: TypeScaleStep): Token => `--font-size-${step}`;
export const fontWeightToken = (name: keyof BrandConfig['typography']['weight']): Token => `--font-weight-${name}`;
export const spaceToken = (step: string): Token => `--space-${tokenSegment(step)}`;
export const radiusToken = (role: RadiusRole): Token => `--radius-${role}`;
export const shadowToken = (step: ShadowStep): Token => `--shadow-${step}`;
export const durationToken = (step: DurationStep): Token => `--duration-${step}`;
export const easingToken = (step: EasingStep): Token => `--easing-${step}`;
export const loopToken = (name: keyof BrandConfig['motion']['loop']): Token => `--loop-${name}`;

/** Contrast-policy references for a chart slot and a syntax scope (tools/vite-plugin-brand/contrast.ts). */
export const chartRef = (slot: ChartSeries): ContrastColorRef => `chart.${slot}`;
export const syntaxRef = (scope: SyntaxScope): ContrastColorRef => `syntax.${scope}`;

export { CHART_SERIES, SYNTAX_SCOPES, syntaxClass, type ChartSeries, type SyntaxScope };

/** A colour as the generated stylesheet writes it (hex, or `transparent`), then as oklch; [] if it does not parse. */
export function colorValues(value: string): string[] {
  const parsed = parseColor(value);
  if (!parsed.ok) return [];
  const css = toCssColor(parsed.color);
  return css === 'transparent' ? [css] : [css, toOklch(parsed.color)];
}

/** The pair a role, syntax scope or chart slot paints with. */
export const pairOf = (brand: BrandConfig, value: SchemeColorOrRole): SchemeColor => schemeColorOf(brand.color, value);

/** The role a syntax scope or chart slot echoes (`'accent'`), if it does. */
export { echoedRole };

/** The role's "use for" note from the design bible, without its Markdown code marks. */
export const roleUsage = (role: ColorRole): string => COLOR_ROLE_USAGE[role].replaceAll('`', '');

/**
 * Every pair the contrast policy checks, indexed by the colour it involves: as the ink (`fg`) or as the background
 * (`bg`, its hover and pressed shades included). Built once per brand.
 */
export interface ContrastIndex {
  readonly pairsFor: (ref: ContrastColorRef, scheme: Scheme) => readonly ContrastItem[];
}

export function contrastIndex(brand: BrandConfig): ContrastIndex {
  const byRef = new Map<string, ContrastItem[]>();
  const add = (key: string, item: ContrastItem): void => {
    const list = byRef.get(key);
    if (list === undefined) byRef.set(key, [item]);
    else list.push(item);
  };
  for (const row of contrastReport(brand)) {
    const item: ContrastItem = { id: `${row.fg} ${row.bg}`, fg: row.fg, bg: row.bg, ratio: row.ratio, min: row.min };
    const [bgBase = row.bg] = row.bg.split(':');
    add(`${row.scheme} ${row.fg}`, item);
    if (bgBase !== row.fg) add(`${row.scheme} ${bgBase}`, item);
  }
  return { pairsFor: (ref, scheme) => byRef.get(`${scheme} ${ref}`) ?? [] };
}

/** Space steps in scale order (numeric: JS orders `'0.5'` after the integer keys). */
export const spaceSteps = (brand: BrandConfig): string[] =>
  Object.keys(brand.space).sort((a, b) => Number(a) - Number(b));
