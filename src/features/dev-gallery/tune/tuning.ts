/**
 * The tuning panel's model (dev and e2e builds only): a small, serializable set of adjustments on top of the active
 * brand, and the brand they produce. Everything visible is derived from that tuned brand with the same pure brand
 * modules the build uses, so the panel cannot drift from `brand:check` or the generated stylesheet:
 *  - the token stylesheet (tools/vite-plugin-brand/tokens.ts), applied on top of the built one;
 *  - the contrast rows (tools/vite-plugin-brand/contrast.ts), the policy `brand:check` enforces;
 *  - the config fragment and the variant file (tools/vite-plugin-brand/config-source.ts).
 */
import type { BrandConfig, ColorRole, FontRole, RadiusRole, RadiusStep, SchemeColor } from '../../../../brand/types.ts';
import { parseColor, toHex } from '../../../../tools/vite-plugin-brand/color.ts';
import { configFragment, variantSource } from '../../../../tools/vite-plugin-brand/config-source.ts';
import { contrastReport, type ContrastRow } from '../../../../tools/vite-plugin-brand/contrast.ts';
import { COLOR_ROLES, RADIUS_ROLES } from '../../../../tools/vite-plugin-brand/roles.ts';
import { generateTokensCss } from '../../../../tools/vite-plugin-brand/tokens.ts';

export type Scheme = keyof SchemeColor;
export type FontSlot = 'sans' | 'display';

/** Every corner step, smallest first (a radius role's slider moves along this list). */
export const RADIUS_STEPS = ['none', 'sm', 'md', 'lg', 'xl', 'full'] as const satisfies readonly RadiusStep[];

/** One adjustment set. `1` is "as the brand has it" for every multiplier. */
export interface TuneState {
  /** Per role and scheme, an opaque `#rrggbb`. */
  readonly colors: Readonly<Partial<Record<ColorRole, Readonly<Partial<SchemeColor>>>>>;
  /** Which loaded family draws body text and headings (the family name of one of the brand's font roles). */
  readonly fonts: Readonly<Partial<Record<FontSlot, string>>>;
  /** Every type step's size and line height, times this. */
  readonly typeSize: number;
  /** How far the steps spread from `md`: below 1 they move together, above 1 apart. */
  readonly typeRatio: number;
  readonly spaceScale: number;
  /** The `sm`…`xl` radius steps, times this (`none` and `full` stay). */
  readonly radiusScale: number;
  readonly radiusRoles: Readonly<Partial<Record<RadiusRole, RadiusStep>>>;
  /** Every shadow's opacities, times this. */
  readonly shadowStrength: number;
  /** 2 = everything moves twice as fast (durations and loops halve). */
  readonly motionSpeed: number;
  readonly iconStroke?: number;
  readonly glyphs?: BrandConfig['icon']['glyphs'];
}

export const NEUTRAL_TUNE: TuneState = {
  colors: {},
  fonts: {},
  typeSize: 1,
  typeRatio: 1,
  spaceScale: 1,
  radiusScale: 1,
  radiusRoles: {},
  shadowStrength: 1,
  motionSpeed: 1,
};

/** Slider bounds, shared by the panel and the stored-state check. */
export const TUNE_RANGES = {
  typeSize: { min: 0.8, max: 1.3, step: 0.05 },
  typeRatio: { min: 0.5, max: 1.5, step: 0.05 },
  spaceScale: { min: 0.5, max: 1.5, step: 0.05 },
  radiusScale: { min: 0, max: 2, step: 0.1 },
  shadowStrength: { min: 0, max: 3, step: 0.1 },
  motionSpeed: { min: 0.25, max: 4, step: 0.25 },
  iconStroke: { min: 1, max: 2.5, step: 0.1 },
} as const;

/** An opaque sRGB color as lowercase `#rrggbb`, or undefined for anything else (transparent, translucent, invalid). */
export function opaqueHex(value: string): string | undefined {
  const parsed = parseColor(value);
  if (!parsed.ok || parsed.color.a !== 1) return undefined;
  return toHex(parsed.color);
}

/** The roles a colour picker can edit: opaque in both schemes (the overlay scrim and transparent tracks are not). */
export function tunableRoles(brand: BrandConfig): ColorRole[] {
  return COLOR_ROLES.filter(
    (role) => opaqueHex(brand.color[role].light) !== undefined && opaqueHex(brand.color[role].dark) !== undefined,
  );
}

/** The families the brand already loads (its three font roles), each once, in role order. */
export function loadedFamilies(brand: BrandConfig): FontRole[] {
  const { sans, display, mono } = brand.typography.fonts;
  const seen = new Set<string>();
  return [sans, display, mono].filter((role) => {
    if (seen.has(role.family)) return false;
    seen.add(role.family);
    return true;
  });
}

const LENGTH_RE = /^(-?\d*\.?\d+)(rem|px|em)$/;

/** A CSS length times `factor`, rounded to 0.001 of its unit; `0` and non-lengths are left alone. */
export function scaleLength(value: string, factor: number): string {
  const match = LENGTH_RE.exec(value);
  if (!match || factor === 1) return value;
  const scaled = Math.round(Number(match[1]) * factor * 1000) / 1000;
  return scaled === 0 ? '0' : `${String(scaled)}${match[2] ?? ''}`;
}

const DURATION_RE = /^(\d*\.?\d+)(ms|s)$/;

/** A CSS time divided by `speed` (ms rounded to whole, s to 0.01). */
export function scaleDuration(value: string, speed: number): string {
  const match = DURATION_RE.exec(value);
  if (!match || speed === 1) return value;
  const unit = match[2] ?? 'ms';
  const scaled = Number(match[1]) / speed;
  return unit === 'ms' ? `${String(Math.round(scaled))}ms` : `${String(Math.round(scaled * 100) / 100)}s`;
}

const ALPHA_RE = /\/\s*(\d*\.?\d+)\s*\)/g;

/** Every `/ alpha)` in a shadow (the `rgb(r g b / a)` colors) times `strength`, kept within 0…1. */
export function scaleShadow(value: string, strength: number): string {
  if (strength === 1) return value;
  return value.replace(ALPHA_RE, (_, alpha: string) => {
    const scaled = Math.min(1, Math.max(0, Math.round(Number(alpha) * strength * 1000) / 1000));
    return `/ ${String(scaled)})`;
  });
}

function mapValues<K extends string, V, R>(record: Readonly<Record<K, V>>, map: (value: V, key: K) => R): Record<K, R> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value as V, key as K)])) as Record<
    K,
    R
  >;
}

function tunedScale(
  scale: BrandConfig['typography']['scale'],
  size: number,
  ratio: number,
): BrandConfig['typography']['scale'] {
  if (size === 1 && ratio === 1) return scale;
  const md = LENGTH_RE.exec(scale.md.size);
  const mdSize = md ? Number(md[1]) : 0;
  return mapValues(scale, (step) => {
    const own = LENGTH_RE.exec(step.size);
    if (!own || mdSize <= 0 || Number(own[1]) <= 0) return step;
    const current = Number(own[1]);
    // The step's ratio to md, raised to `ratio`, then everything times `size`; line heights keep their proportion.
    const factor = ((mdSize * (current / mdSize) ** ratio) / current) * size;
    return { size: scaleLength(step.size, factor), lineHeight: scaleLength(step.lineHeight, factor) };
  });
}

/** The brand with `state` applied. Values are written the way a brand file writes them, so they diff cleanly. */
export function tunedBrand(base: BrandConfig, state: TuneState): BrandConfig {
  const color = { ...base.color };
  for (const role of COLOR_ROLES) {
    const override = state.colors[role];
    if (override === undefined) continue;
    const pick = (scheme: Scheme): string => {
      const own = base.color[role][scheme];
      const hex = override[scheme];
      if (hex === undefined) return own;
      // Written in the brand file's own letter case, so a fragment reads like the file it goes into.
      return /^#[0-9A-F]{6}$/.test(own) ? hex.toUpperCase() : hex;
    };
    color[role] = { light: pick('light'), dark: pick('dark') };
  }
  const families = loadedFamilies(base);
  const fontFor = (slot: FontSlot): FontRole =>
    families.find((role) => role.family === state.fonts[slot]) ?? base.typography.fonts[slot];
  const radius =
    state.radiusScale === 1
      ? base.radius
      : mapValues(base.radius, (value, step: RadiusStep) =>
          step === 'none' || step === 'full' ? value : scaleLength(value, state.radiusScale),
        );
  const speed = (value: string): string => scaleDuration(value, state.motionSpeed);
  return {
    ...base,
    color,
    typography: {
      ...base.typography,
      fonts: { ...base.typography.fonts, sans: fontFor('sans'), display: fontFor('display') },
      scale: tunedScale(base.typography.scale, state.typeSize, state.typeRatio),
    },
    space: state.spaceScale === 1 ? base.space : mapValues(base.space, (value) => scaleLength(value, state.spaceScale)),
    radius,
    radiusRoles: { ...base.radiusRoles, ...state.radiusRoles },
    shadow:
      state.shadowStrength === 1
        ? base.shadow
        : mapValues(base.shadow, (pair) => ({
            light: scaleShadow(pair.light, state.shadowStrength),
            dark: scaleShadow(pair.dark, state.shadowStrength),
          })),
    motion:
      state.motionSpeed === 1
        ? base.motion
        : {
            ...base.motion,
            duration: mapValues(base.motion.duration, speed),
            loop: mapValues(base.motion.loop, speed),
          },
    icon: {
      ...base.icon,
      strokeWidth: state.iconStroke ?? base.icon.strokeWidth,
      glyphs: state.glyphs ?? base.icon.glyphs,
    },
  };
}

/** `record` without `key` (a new object). */
function without<K extends string, V>(record: Readonly<Partial<Record<K, V>>>, key: K): Partial<Record<K, V>> {
  return Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key)) as Partial<Record<K, V>>;
}

/** Sets one role's color in one scheme; picking the brand's own value again drops the override. */
export function withColor(
  base: BrandConfig,
  state: TuneState,
  role: ColorRole,
  scheme: Scheme,
  hex: string,
): TuneState {
  const own = { ...state.colors[role], [scheme]: hex };
  const pair = opaqueHex(base.color[role][scheme]) === hex ? without(own, scheme) : own;
  const rest = without(state.colors, role);
  return {
    ...state,
    colors: pair.light === undefined && pair.dark === undefined ? rest : { ...rest, [role]: pair },
  };
}

/** Maps one corner role to a step; the brand's own step drops the override. */
export function withRadiusRole(base: BrandConfig, state: TuneState, role: RadiusRole, step: RadiusStep): TuneState {
  const rest = without(state.radiusRoles, role);
  return { ...state, radiusRoles: base.radiusRoles[role] === step ? rest : { ...rest, [role]: step } };
}

/** True when `state` changes nothing. */
export function isNeutral(base: BrandConfig, state: TuneState): boolean {
  return configFragment(base, tunedBrand(base, state)) === '';
}

/**
 * The stylesheet that repaints the page with the tuned brand: the generated token stylesheet itself, so per-scheme
 * values (light-dark() colors, dark shadows), reduced motion and forced colors behave exactly as built. Adopted
 * after the built one, its `@layer tokens` rules win within the same layer.
 */
export function tunedTokensCss(tuned: BrandConfig): string {
  return generateTokensCss(tuned);
}

export interface ContrastCheck {
  /** Every pair checked (both schemes). */
  readonly total: number;
  /** The pairs `brand:check` would refuse, worst first (furthest below their minimum). */
  readonly failing: readonly ContrastRow[];
}

export function contrastCheck(tuned: BrandConfig): ContrastCheck {
  const rows = contrastReport(tuned);
  const failing = rows.filter((row) => !row.pass).sort((a, b) => a.ratio / a.min - b.ratio / b.min);
  return { total: rows.length, failing };
}

/** "Copy as config": the changed fields as a brand-config fragment. */
export function tunedFragment(base: BrandConfig, tuned: BrandConfig): string {
  return configFragment(base, tuned);
}

/** "Download as variant": a complete brand/variants/<name>.ts. */
export function tunedVariant(name: string, base: BrandConfig, tuned: BrandConfig): string {
  return variantSource(name, base, tuned);
}

/** A free-typed name as a variant name (kebab-case), or '' when nothing usable is left. */
export function variantNameFrom(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
}

// ── Stored state (sessionStorage is untrusted: every field is checked and clamped) ───────────────────────────

const inRange = (value: unknown, range: { readonly min: number; readonly max: number }): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= range.min && value <= range.max;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Rebuilds a TuneState from stored data, keeping only what is valid; undefined when nothing is. */
export function readTuneState(data: unknown): TuneState | undefined {
  if (!isRecord(data)) return undefined;
  const colors: Partial<Record<ColorRole, Partial<SchemeColor>>> = {};
  if (isRecord(data['colors'])) {
    for (const role of COLOR_ROLES) {
      const pair = data['colors'][role];
      if (!isRecord(pair)) continue;
      const entry: { light?: string; dark?: string } = {};
      for (const scheme of ['light', 'dark'] as const) {
        const value = pair[scheme];
        const hex = typeof value === 'string' ? opaqueHex(value) : undefined;
        if (hex !== undefined) entry[scheme] = hex;
      }
      if (entry.light !== undefined || entry.dark !== undefined) colors[role] = entry;
    }
  }
  const fonts: Partial<Record<FontSlot, string>> = {};
  if (isRecord(data['fonts'])) {
    for (const slot of ['sans', 'display'] as const) {
      const family = data['fonts'][slot];
      if (typeof family === 'string') fonts[slot] = family;
    }
  }
  const radiusRoles: Partial<Record<RadiusRole, RadiusStep>> = {};
  if (isRecord(data['radiusRoles'])) {
    for (const role of RADIUS_ROLES) {
      const step = data['radiusRoles'][role];
      if ((RADIUS_STEPS as readonly unknown[]).includes(step)) radiusRoles[role] = step as RadiusStep;
    }
  }
  const number = (key: keyof typeof TUNE_RANGES & keyof TuneState): number => {
    const value = data[key];
    return inRange(value, TUNE_RANGES[key]) ? value : 1;
  };
  const glyphs = data['glyphs'];
  return {
    colors,
    fonts,
    radiusRoles,
    typeSize: number('typeSize'),
    typeRatio: number('typeRatio'),
    spaceScale: number('spaceScale'),
    radiusScale: number('radiusScale'),
    shadowStrength: number('shadowStrength'),
    motionSpeed: number('motionSpeed'),
    ...(inRange(data['iconStroke'], TUNE_RANGES.iconStroke) ? { iconStroke: data['iconStroke'] } : {}),
    ...(glyphs === 'brand' || glyphs === 'base' ? { glyphs } : {}),
  };
}
