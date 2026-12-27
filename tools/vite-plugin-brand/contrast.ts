/**
 * The brand's WCAG contrast policy and its evaluation, as pure functions: no zod, no Node APIs. The brand schema
 * (brand/brand.schema.ts, build/sync time) fails a brand on these rows, and the dev gallery's tuning panel runs
 * the same rows in the browser against tuned values, so the two can never disagree about a pair.
 */
import { schemeColorOf } from '../../brand/color-refs.ts';
import { CHART_SERIES, type ChartSeries } from '../../brand/chart-series.ts';
import { SYNTAX_SCOPES, type SyntaxScope } from '../../brand/syntax-scopes.ts';
import type { BrandConfig, ColorRole } from '../../brand/types.ts';
import { composite, contrastRatio, parseColor, toHex, type Rgba } from './color.ts';
import { DERIVED_SHADE_ROLES } from './roles.ts';
import {
  derivedShade,
  INTERACTION_STATES,
  shadeAmount,
  type DerivedShadeRole,
  type InteractionState,
} from './shades.ts';

/**
 * A role, a syntax scope (`syntax.keyword`), a chart series (`chart.1`) or a derived interaction shade
 * (`surface:hover`, `accent:active`).
 */
export type ContrastColorRef =
  ColorRole | `syntax.${SyntaxScope}` | `chart.${ChartSeries}` | `${DerivedShadeRole}:${InteractionState}`;
export type ContrastRule = 'text' | 'status-text' | 'text-on-fill' | 'indicator' | 'selected' | 'syntax' | 'chart';
/** `error` fails validation (build, brand:check); `warning` is reported without failing. */
export type ContrastLevel = 'error' | 'warning';

export interface ContrastPair {
  readonly fg: ContrastColorRef;
  readonly bg: ContrastColorRef;
  /** WCAG 2.x minimum: 4.5 for text (1.4.3), 3 for UI components and focus indicators (1.4.11). */
  readonly min: number;
  readonly rule: ContrastRule;
  readonly level: ContrastLevel;
}

export interface ContrastRow extends ContrastPair {
  readonly scheme: 'light' | 'dark';
  /** Effective (composited) colors as hex, for the brand:check table. */
  readonly fgHex: string;
  readonly bgHex: string;
  readonly ratio: number;
  readonly pass: boolean;
}

/**
 * Level for pairs on derived hover/pressed shades. The shades are not chosen per pair: they follow from
 * derive.hoverMix/activeMix, so a palette that passes every base pair can still miss here, and fixing a miss
 * means retuning the mix or the base colors rather than one value. Misses are therefore reported (one build
 * warning, every row in the brand:check table) without failing; set 'error' to enforce them.
 */
export const INTERACTION_STATE_LEVEL: ContrastLevel = 'error';

const TEXT_SURFACES = ['bg', 'surface', 'surfaceRaised', 'surfaceSunken', 'messageAssistant', 'messageUser'] as const;
const STATUS_SURFACES = ['bg', 'surface', 'surfaceRaised', 'surfaceSunken', 'messageAssistant'] as const;
const ALL_SURFACES = [...TEXT_SURFACES, 'codeBg'] as const;

function pairs(
  fgs: readonly ContrastColorRef[],
  bgs: readonly ContrastColorRef[],
  min: number,
  rule: ContrastRule,
): ContrastPair[] {
  return fgs.flatMap((fg) => bgs.map((bg) => ({ fg, bg, min, rule, level: 'error' as const })));
}

/**
 * `motif` is the brand's thread: the one detail of a brand glyph that says what it does, the mark's iris, the
 * watcher's line and the wordmark's second word (large, heavy text). Each is a graphical object or large text a user
 * must see, so it needs 3:1 against every surface it can sit on (WCAG 1.4.11 and 1.4.3's large-text minimum).
 */
const BASE_PAIRS: readonly ContrastPair[] = [
  ...pairs(['fg', 'fgMuted', 'fgSubtle'], TEXT_SURFACES, 4.5, 'text'),
  ...pairs(['danger', 'success', 'warning', 'accent'], STATUS_SURFACES, 4.5, 'status-text'),
  ...pairs(['accentFg'], ['accent'], 4.5, 'text-on-fill'),
  ...pairs(['dangerFg'], ['danger'], 4.5, 'text-on-fill'),
  ...pairs(['messageUserFg'], ['messageUser'], 4.5, 'text-on-fill'),
  ...pairs(['codeFg'], ['codeBg'], 4.5, 'text-on-fill'),
  ...pairs(['focusRing', 'borderStrong', 'motif'], ALL_SURFACES, 3, 'indicator'),
  ...pairs(['accent'], ['accentSubtle'], 3, 'selected'),
  // Tinted panels (badges, toned dashboard tiles, callouts): text in the regular inks, the icon in the tone's ink.
  ...pairs(
    ['fg', 'fgMuted', 'fgSubtle'],
    ['accentSubtle', 'successSubtle', 'warningSubtle', 'dangerSubtle'],
    4.5,
    'text',
  ),
  ...pairs(['success'], ['successSubtle'], 3, 'indicator'),
  ...pairs(['warning'], ['warningSubtle'], 3, 'indicator'),
  ...pairs(['danger'], ['dangerSubtle'], 3, 'indicator'),
  ...pairs(
    SYNTAX_SCOPES.map((scope): ContrastColorRef => `syntax.${scope}`),
    ['codeBg'],
    4.5,
    'syntax',
  ),
  // Chart marks (lines, bars, slices) on the surfaces charts are drawn on: dashboard tiles and the page.
  ...pairs(
    CHART_SERIES.map((slot): ContrastColorRef => `chart.${slot}`),
    ['surfaceRaised', 'surface', 'bg'],
    3,
    'chart',
  ),
];

const isDerivedShadeRole = (ref: ContrastColorRef): ref is DerivedShadeRole =>
  (DERIVED_SHADE_ROLES as readonly string[]).includes(ref);

/**
 * The declarative contrast policy, evaluated for both schemes: the base pairs, then every base pair whose
 * background has hover/pressed shades again on each shade (text on a hovered row, a label on a pressed
 * button, a checkbox border inside a hovered list item).
 */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  ...BASE_PAIRS,
  ...BASE_PAIRS.flatMap((pair) => {
    const { bg } = pair;
    return isDerivedShadeRole(bg)
      ? INTERACTION_STATES.map((state): ContrastPair => ({
          ...pair,
          bg: `${bg}:${state}`,
          level: INTERACTION_STATE_LEVEL,
        }))
      : [];
  }),
];

function parsed(value: string): Rgba | null {
  const result = parseColor(value);
  return result.ok ? result.color : null;
}

/** The painted color a reference names, or null when it cannot be computed (the schema reports why). */
function colorAt(brand: BrandConfig, ref: ContrastColorRef, scheme: 'light' | 'dark'): Rgba | null {
  if (ref.startsWith('syntax.')) {
    return parsed(schemeColorOf(brand.color, brand.color.syntax[ref.slice('syntax.'.length) as SyntaxScope])[scheme]);
  }
  if (ref.startsWith('chart.')) {
    return parsed(schemeColorOf(brand.color, brand.color.chart[ref.slice('chart.'.length) as ChartSeries])[scheme]);
  }
  const [role, state] = ref.split(':') as [ColorRole, InteractionState | undefined];
  if (state === undefined) return parsed(brand.color[role][scheme]);
  const shadeRole = role as DerivedShadeRole;
  const computable =
    parsed(brand.color[shadeRole][scheme]) !== null &&
    parsed(brand.color.fg[scheme]) !== null &&
    Number.isFinite(shadeAmount(brand, state));
  return computable ? derivedShade(brand, shadeRole, state, scheme) : null;
}

/**
 * WCAG contrast for every CONTRAST_PAIRS entry in both schemes. Non-opaque colors are composited first:
 * a background over the scheme's bg, a foreground over the background it sits on (what is painted).
 * Pairs whose colors do not parse are omitted (the schema reports those).
 */
export function contrastReport(
  brand: BrandConfig,
  /**
   * A higher bar per rule (the derived high-contrast set, config/personalize.ts › HIGH_CONTRAST_BAR); a rule it
   * leaves out keeps the policy's minimum. Never lowers a minimum.
   */
  bar: Partial<Readonly<Record<ContrastRule, number>>> = {},
): readonly ContrastRow[] {
  const rows: ContrastRow[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    const base = parsed(brand.color.bg[scheme]);
    if (!base) continue;
    const page = composite(base, { r: 1, g: 1, b: 1, a: 1 });
    for (const policy of CONTRAST_PAIRS) {
      const pair = { ...policy, min: Math.max(policy.min, bar[policy.rule] ?? 0) };
      const fg = colorAt(brand, pair.fg, scheme);
      const bg = colorAt(brand, pair.bg, scheme);
      if (!fg || !bg) continue;
      const backdrop = composite(bg, page);
      const ink = composite(fg, backdrop);
      const ratio = contrastRatio(ink, backdrop);
      rows.push({ ...pair, scheme, fgHex: toHex(ink), bgHex: toHex(backdrop), ratio, pass: ratio >= pair.min });
    }
  }
  return rows;
}

/** One line per miss: `contrast (light): fgSubtle #… on surface:active #… is 3.75:1, needs ≥ 4.5:1 (text)`. */
export function contrastMessage(row: ContrastRow): string {
  return `contrast (${row.scheme}): ${row.fg} ${row.fgHex} on ${row.bg} ${row.bgHex} is ${row.ratio.toFixed(2)}:1, needs ≥ ${String(row.min)}:1 (${row.rule})`;
}
