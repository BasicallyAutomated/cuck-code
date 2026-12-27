/**
 * Brand validation (build/sync time only — never bundled into the app). Three layers:
 *  1. Shape + syntax (zod): strict objects (typos fail), strict CSS colors, safe strings for every value
 *     that reaches HTML, CSS, JSON, .desktop entries or file paths.
 *  2. Identity rules: reverse-DNS identifier, derived slug (Debian/RPM/Windows-safe), WiX upgrade code.
 *  3. WCAG contrast for both schemes (also covers the prefers-contrast remap: border → borderStrong and
 *     fgMuted/fgSubtle → fg are pairs checked here). The policy itself is tools/vite-plugin-brand/contrast.ts.
 *
 * Used by the Vite brand plugin (buildStart), scripts/brand-sync.ts (`brand:check`) and tests.
 * Erasable TS only: Node runs this file directly.
 */
import { z } from 'zod';
import { parseColor, rgbToOklab, toHex } from '../tools/vite-plugin-brand/color.ts';
import { contrastMessage, contrastReport, type ContrastRow } from '../tools/vite-plugin-brand/contrast.ts';
import { COLOR_ROLES } from '../tools/vite-plugin-brand/roles.ts';
import { slugOf, WORDMARK_EYE_O } from './derive.ts';
import { CHART_SERIES, type ChartSeries } from './chart-series.ts';
import { SYNTAX_SCOPES, type SyntaxScope } from './syntax-scopes.ts';
import type { BrandConfig, ColorRole } from './types.ts';

// The contrast policy lives in a zod-free module (the dev gallery's tuning panel runs it in the browser); it is
// re-exported here so validation keeps one entry point.
export {
  CONTRAST_PAIRS,
  contrastMessage,
  contrastReport,
  INTERACTION_STATE_LEVEL,
  type ContrastColorRef,
  type ContrastLevel,
  type ContrastPair,
  type ContrastRow,
  type ContrastRule,
} from '../tools/vite-plugin-brand/contrast.ts';

// ── Primitive validators ─────────────────────────────────────────────────────────────────────────

/**
 * Not printable: control, format (bidi/zero-width — Trojan Source), lone surrogates (JSON writers emit them as
 * `\ud800`, which serde_json rejects when Tauri parses tauri.conf.json), private-use, unassigned, and
 * line/paragraph separators.
 */
const NON_PRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;
/** Characters Windows, macOS or Linux reject in file and directory names (appName becomes install dirs). */
const PATH_ILLEGAL = /[/\\:*?"<>|]/;
const LENGTH = String.raw`(?:0|[+-]?(?:\d+\.?\d*|\.\d+)(?:px|rem|em|%|vh|vw|vmin|vmax|dvh|dvw|svh|svw|lvh|lvw|ch|ex|cap|lh|rlh|ic))`;
const NON_NEGATIVE_LENGTH_RE = new RegExp(`^(?!-)${LENGTH}$`);
const LENGTH_RE = new RegExp(`^${LENGTH}$`);
const NUMBER_RE = /^(?:\d+\.?\d*|\.\d+)$/;
const DURATION_RE = /^(?:\d+\.?\d*|\.\d+)(?:ms|s)$/;
const EASING_KEYWORDS = new Set(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end']);
const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
const CUBIC_BEZIER_RE = new RegExp(
  String.raw`^cubic-bezier\(\s*(${NUM})\s*,\s*(${NUM})\s*,\s*(${NUM})\s*,\s*(${NUM})\s*\)$`,
);
const STEPS_RE = /^steps\(\s*\d+\s*(?:,\s*(?:jump-start|jump-end|jump-none|jump-both|start|end)\s*)?\)$/;
const LINEAR_FN_RE = /^linear\(\s*[-\d.%\s,]+\)$/;
const FONT_NAME_RE = /^-?[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u;
const NPM_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const CSS_ENTRY_RE = /^[\w-]+(?:\/[\w-]+)*\.css$/;
/** Relative path segments: dots only between word characters, so `.` / `..` (traversal) can never appear. */
const PATH_SEGMENT = String.raw`[\w-]+(?:\.[\w-]+)*`;
const FONT_FILE_RE = new RegExp(String.raw`^${PATH_SEGMENT}(?:/${PATH_SEGMENT})*\.(?:woff2|woff|ttf|otf)$`);
const SVG_ASSET_RE = new RegExp(String.raw`^${PATH_SEGMENT}(?:/${PATH_SEGMENT})*\.svg$`);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}$/;
/** A brand/variants/ file name (kebab-case, no extension): a selectable theme's id. */
const VARIANT_NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
/** Apple bundle ids allow [A-Za-z0-9.-], Android forbids '-', Flatpak forbids leading digits: intersect them. */
const IDENTIFIER_SEGMENT_RE = /^[a-z][a-z0-9]*$/;
const JAVA_KEYWORDS = new Set([
  'abstract',
  'assert',
  'boolean',
  'break',
  'byte',
  'case',
  'catch',
  'char',
  'class',
  'const',
  'continue',
  'default',
  'do',
  'double',
  'else',
  'enum',
  'extends',
  'false',
  'final',
  'finally',
  'float',
  'for',
  'goto',
  'if',
  'implements',
  'import',
  'instanceof',
  'int',
  'interface',
  'long',
  'native',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'short',
  'static',
  'strictfp',
  'super',
  'switch',
  'synchronized',
  'this',
  'throw',
  'throws',
  'transient',
  'true',
  'try',
  'void',
  'volatile',
  'while',
]);
/** Tauri `bundle.category` values (tauri-bundler AppCategory canonical names). */
const TAURI_CATEGORIES = [
  'Business',
  'DeveloperTool',
  'Education',
  'Entertainment',
  'Finance',
  'Game',
  'ActionGame',
  'AdventureGame',
  'ArcadeGame',
  'BoardGame',
  'CardGame',
  'CasinoGame',
  'DiceGame',
  'EducationalGame',
  'FamilyGame',
  'KidsGame',
  'MusicGame',
  'PuzzleGame',
  'RacingGame',
  'RolePlayingGame',
  'SimulationGame',
  'SportsGame',
  'StrategyGame',
  'TriviaGame',
  'WordGame',
  'GraphicsAndDesign',
  'HealthcareAndFitness',
  'Lifestyle',
  'Medical',
  'Music',
  'News',
  'Photography',
  'Productivity',
  'Reference',
  'SocialNetworking',
  'Sports',
  'Travel',
  'Utility',
  'Video',
  'Weather',
] as const;

/** macOS truncates longer names in the menu bar / Finder; still valid, so only a warning. */
export const APP_NAME_WARN_LENGTH = 15;

/** Single-line human text that is safe in HTML (escaped), JSON, .desktop values and installer strings. */
function text(max: number): z.ZodString {
  return z
    .string()
    .min(1)
    .max(max)
    .refine(
      (v) => !NON_PRINTABLE.test(v),
      'must contain only printable characters (no control, bidi, zero-width, private-use, unassigned or lone surrogate code points)',
    )
    .refine((v) => v.trim() === v, 'must not start or end with whitespace');
}

const cssColor = z.string().superRefine((value, ctx) => {
  const result = parseColor(value);
  if (!result.ok) ctx.addIssue({ code: 'custom', message: result.error });
});
const schemeColor = z.strictObject({ light: cssColor, dark: cssColor });
/** brand/types.ts › TerminalTones: the CLI's tones for one terminal background. */
const terminalTones = z.strictObject({
  accent: cssColor,
  muted: cssColor,
  faint: cssColor.optional(),
  success: cssColor,
  danger: cssColor,
  warning: cssColor,
  tints: z
    .strictObject({
      panel: cssColor,
      input: cssColor,
      status: cssColor,
      ask: cssColor,
      diffAdd: cssColor,
      diffDel: cssColor,
    })
    .optional(),
});
const length = z.string().regex(LENGTH_RE, 'must be a CSS length (e.g. 0, 4px, 0.5rem)');
const nonNegativeLength = z
  .string()
  .regex(NON_NEGATIVE_LENGTH_RE, 'must be a non-negative CSS length (e.g. 0, 4px, 0.5rem)');
const lineHeight = z
  .string()
  .refine((v) => NON_NEGATIVE_LENGTH_RE.test(v) || NUMBER_RE.test(v), 'must be a CSS length or a unitless number');
const duration = z.string().regex(DURATION_RE, 'must be a CSS time (e.g. 120ms, 0.2s)');
const easing = z.string().refine((value) => {
  if (EASING_KEYWORDS.has(value) || STEPS_RE.test(value) || LINEAR_FN_RE.test(value)) return true;
  const bezier = CUBIC_BEZIER_RE.exec(value);
  // x1 and x2 must lie in [0, 1] or the timing function is invalid CSS.
  return bezier !== null && [bezier[1], bezier[3]].every((x) => Number(x) >= 0 && Number(x) <= 1);
}, 'must be a CSS easing function (keyword, cubic-bezier(), steps() or linear())');
const shadow = z.string().superRefine((value, ctx) => {
  const problem = shadowProblem(value);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});
const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const fontName = z.string().regex(FONT_NAME_RE, 'must be a plain font family name (letters, digits, space, . _ -)');

/** Splits on `separator` outside parentheses. */
function splitTopLevel(value: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of value) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (depth === 0 && separator.test(char)) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

/** `box-shadow` grammar: `none` or layers of [inset] 2–4 lengths + one strict color. */
function shadowProblem(value: string): string | null {
  if (value === 'none') return null;
  for (const layer of splitTopLevel(value, /,/)) {
    const tokens = splitTopLevel(layer.trim(), /\s/).filter(Boolean);
    const lengths = tokens.filter((token) => LENGTH_RE.test(token));
    const insets = tokens.filter((token) => token === 'inset');
    const colors = tokens.filter((token) => token !== 'inset' && !LENGTH_RE.test(token));
    if (lengths.length < 2 || lengths.length > 4) return `shadow layer "${layer.trim()}" needs 2–4 lengths`;
    if (insets.length > 1 || colors.length !== 1) return `shadow layer "${layer.trim()}" needs exactly one color`;
    const color = parseColor(colors[0] ?? '');
    if (!color.ok) return color.error;
  }
  return null;
}

// ── Schema ───────────────────────────────────────────────────────────────────────────────────────

const colorShape = Object.fromEntries(COLOR_ROLES.map((role) => [role, schemeColor])) as Record<
  ColorRole,
  typeof schemeColor
>;
/** A syntax scope or chart slot: its own pair, or the name of the role it echoes (brand/color-refs.ts). */
const schemeColorOrRole = z.union([schemeColor, z.enum(COLOR_ROLES)], {
  error: (issue) =>
    typeof issue.input === 'string'
      ? `"${issue.input}" is not a color role (name one, e.g. 'accent', or give a { light, dark } pair)`
      : 'must be a { light, dark } pair or a color role name',
});
const syntaxShape = Object.fromEntries(SYNTAX_SCOPES.map((scope) => [scope, schemeColorOrRole])) as Record<
  SyntaxScope,
  typeof schemeColorOrRole
>;
const chartShape = Object.fromEntries(CHART_SERIES.map((slot) => [slot, schemeColorOrRole])) as Record<
  ChartSeries,
  typeof schemeColorOrRole
>;

const cssEntry = z.string().regex(CSS_ENTRY_RE, 'must be a CSS file path inside the package (e.g. index.css)');

const fontRole = z.strictObject({
  family: fontName,
  fallback: z.array(fontName).min(1).readonly(),
  source: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('fontsource'),
      package: z.string().regex(NPM_NAME_RE, 'must be an npm package name'),
      entry: z.union([cssEntry, z.array(cssEntry).min(1).readonly()]),
    }),
    z.strictObject({
      kind: z.literal('local'),
      files: z
        .array(
          z.strictObject({
            file: z
              .string()
              .regex(FONT_FILE_RE, 'must be a .woff2/.woff/.ttf/.otf path relative to brand/assets/fonts/'),
            weight: z.string().regex(/^\d{1,4}(?: \d{1,4})?$/, 'must be a weight or a range like "100 900"'),
            style: z.enum(['normal', 'italic']),
          }),
        )
        .min(1)
        .readonly(),
    }),
    z.strictObject({ kind: z.literal('system') }),
  ]),
});

const typeStep = z.strictObject({ size: nonNegativeLength, lineHeight });
const radiusStep = z.enum(['none', 'sm', 'md', 'lg', 'xl', 'full']);
const svgAsset = z.string().regex(SVG_ASSET_RE, 'must be an .svg path relative to brand/assets/ (no "..")');

export const brandSchema = z.strictObject({
  app: z.strictObject({
    name: text(64)
      .refine((v) => !PATH_ILLEGAL.test(v), 'must not contain / \\ : * ? " < > |')
      // It names the install directory, the .app bundle and the .desktop file; Windows strips a trailing dot.
      .refine((v) => !v.endsWith('.'), 'must not end with "." (Windows drops it from file and directory names)'),
    identifier: z.string().min(1).max(255),
    publisher: text(128),
    copyright: text(256),
    // A refinement (not z.enum) keeps the schema input type `string`, matching BrandConfig.
    category: z.string().refine((v) => (TAURI_CATEGORIES as readonly string[]).includes(v), {
      message: `must be a Tauri bundle category (${TAURI_CATEGORIES.join(', ')})`,
    }),
    description: z.strictObject({ short: text(120), long: text(1000) }),
    homepage: z.url({ protocol: /^https?$/, error: 'must be an absolute http(s) URL' }),
    locale: z.string().refine((v) => {
      try {
        return Intl.getCanonicalLocales(v).length === 1;
      } catch {
        return false;
      }
    }, 'must be a valid BCP-47 language tag'),
    legal: z.strictObject({ entity: text(256), contactEmail: z.email() }).optional(),
    cli: z
      .strictObject({
        command: z
          .string()
          .regex(/^[a-z][a-z0-9-]{0,63}$/, 'must be a lowercase command name (a-z, 0-9 and -, starting with a letter)'),
        package: z
          .string()
          .max(214)
          .regex(
            /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/,
            'must be an npm package name (lowercase, optionally @scope/name)',
          ),
        projectFolder: z
          .string()
          .regex(/^\.[a-z0-9][a-z0-9._-]{0,62}$/, 'must be one dot-folder name (such as .acme), lowercase')
          .optional(),
      })
      .optional(),
    windows: z.strictObject({
      upgradeCode: z
        .string()
        .regex(UUID_RE, 'must be a UUID (generate one per brand, never change it after release)')
        .refine((v) => !/^[0-]+$/.test(v), 'must not be the nil UUID'),
    }),
  }),
  assets: z.strictObject({
    iconSvg: svgAsset.optional(),
    logoSvg: svgAsset.optional(),
    logoDarkSvg: svgAsset.optional(),
  }),
  wordmark: z.strictObject({ eyeO: z.enum(WORDMARK_EYE_O).optional() }).optional(),
  // The `unknown` background has no fills: an unknown background cannot be tinted against.
  terminal: z
    .strictObject({ dark: terminalTones, light: terminalTones, unknown: terminalTones.omit({ tints: true }).strict() })
    .optional(),
  color: z.strictObject({
    ...colorShape,
    // The app background is the base every other color is composited on (and the native window color).
    bg: z.strictObject({
      light: cssColor.refine((v) => !parseColor(v).ok || isOpaque(v), 'must be fully opaque'),
      dark: cssColor.refine((v) => !parseColor(v).ok || isOpaque(v), 'must be fully opaque'),
    }),
    syntax: z.strictObject(syntaxShape),
    chart: z.strictObject(chartShape),
  }),
  derive: z.strictObject({ hoverMix: z.number().min(0).max(100), activeMix: z.number().min(0).max(100) }),
  typography: z.strictObject({
    fonts: z.strictObject({ sans: fontRole, mono: fontRole, display: fontRole }),
    scale: z.strictObject({
      xs: typeStep,
      sm: typeStep,
      md: typeStep,
      lg: typeStep,
      xl: typeStep,
      '2xl': typeStep,
      '3xl': typeStep,
    }),
    weight: z.strictObject({
      regular: integer(1, 1000),
      medium: integer(1, 1000),
      semibold: integer(1, 1000),
      bold: integer(1, 1000),
      heavy: integer(1, 1000).optional(),
    }),
    letterSpacing: z.strictObject({ tight: length, normal: length, wide: length }),
  }),
  space: z.strictObject({
    '0': nonNegativeLength,
    '0.5': nonNegativeLength,
    '1': nonNegativeLength,
    '1.5': nonNegativeLength,
    '2': nonNegativeLength,
    '3': nonNegativeLength,
    '4': nonNegativeLength,
    '5': nonNegativeLength,
    '6': nonNegativeLength,
    '8': nonNegativeLength,
    '10': nonNegativeLength,
    '12': nonNegativeLength,
    '16': nonNegativeLength,
  }),
  radius: z.strictObject({
    none: nonNegativeLength,
    sm: nonNegativeLength,
    md: nonNegativeLength,
    lg: nonNegativeLength,
    xl: nonNegativeLength,
    full: nonNegativeLength,
  }),
  radiusRoles: z.strictObject({
    inline: radiusStep,
    control: radiusStep,
    field: radiusStep,
    container: radiusStep,
    message: radiusStep,
    overlay: radiusStep,
    panel: radiusStep,
    pill: radiusStep,
  }),
  shadow: z.strictObject({
    sm: z.strictObject({ light: shadow, dark: shadow }),
    md: z.strictObject({ light: shadow, dark: shadow }),
    lg: z.strictObject({ light: shadow, dark: shadow }),
  }),
  motion: z.strictObject({
    duration: z.strictObject({ fast: duration, base: duration, slow: duration }),
    easing: z.strictObject({ standard: easing, emphasized: easing, exit: easing, glide: easing }),
    loop: z.strictObject({ drift: duration, breath: duration }),
  }),
  zIndex: z.strictObject({
    sticky: integer(-1, 2147483647),
    drawer: integer(-1, 2147483647),
    overlay: integer(-1, 2147483647),
    popover: integer(-1, 2147483647),
    toast: integer(-1, 2147483647),
    tooltip: integer(-1, 2147483647),
  }),
  icon: z.strictObject({
    size: z.strictObject({ sm: nonNegativeLength, md: nonNegativeLength, lg: nonNegativeLength }),
    strokeWidth: z.number().positive().max(8),
    glyphs: z.enum(['brand', 'base']),
  }),
  focusRing: z.strictObject({ width: nonNegativeLength, offset: length }),
  scrollbar: z.strictObject({ size: nonNegativeLength, legacyStrategy: z.enum(['webkit-pseudo', 'native']) }),
  layout: z.strictObject({
    navRailWidth: nonNegativeLength,
    sidebarWidth: nonNegativeLength,
    contentMaxWidth: nonNegativeLength,
    headerHeight: nonNegativeLength,
    bottomTabsHeight: nonNegativeLength,
    composerMaxHeight: nonNegativeLength,
    historyLoaderHeight: nonNegativeLength,
    minRowEstimatePx: integer(1, 10_000),
    touchTarget: nonNegativeLength,
    panelGap: nonNegativeLength,
  }),
  breakpoints: z
    .strictObject({ medium: integer(1, 100_000), expanded: integer(1, 100_000) })
    .refine((b) => b.medium < b.expanded, { message: 'medium must be smaller than expanded', path: ['expanded'] }),
  personalization: z
    .strictObject({
      themes: z
        .array(z.string().regex(VARIANT_NAME_RE, 'must be a brand/variants/ file name without .ts (e.g. dusk)'))
        .refine((names) => new Set(names).size === names.length, 'must not repeat a theme')
        .refine((names) => !names.includes('default'), "'default' is the main brand itself; list variants only")
        .readonly()
        .optional(),
      readingFont: fontRole.optional(),
      namingStyle: z.enum(['cuck', 'standard']).optional(),
    })
    .optional(),
});

// ── Compile-time agreement with brand/types.ts ───────────────────────────────────────────────────

type Assert<T extends true> = T;
type Primitive = string | number | boolean | bigint | symbol | null | undefined;
/** For a discriminated-union member (FontSource), the member of B with the same `kind`; otherwise B itself. */
type Counterpart<A, B> = A extends { readonly kind: infer K } ? Extract<B, { readonly kind: K }> : B;
type Nested<K, D> = [D] extends [never] ? never : `${K & string}.${D & string}`;
/** Dotted paths at which A and B have different keys, at any depth (never when the shapes agree everywhere). */
type KeyDrift<A, B> = A extends Primitive
  ? never
  : A extends readonly (infer EA)[]
    ? // B's array members only: in a union field (`string | readonly string[]`) the string member is not drift.
      [Extract<B, readonly unknown[]>] extends [never]
      ? '(array vs object)'
      : KeyDrift<EA, Extract<B, readonly unknown[]>[number]>
    : // B's object members only: in a union field (a pair or a role name) the string member is not drift.
      ObjectKeyDrift<A, Counterpart<A, Exclude<B, Primitive>>>;
type ObjectKeyDrift<A, B> =
  | Exclude<keyof A, keyof B>
  | Exclude<keyof B, keyof A>
  | { [K in keyof A & keyof B]-?: Nested<K, KeyDrift<NonNullable<A[K]>, NonNullable<B[K]>>> }[keyof A & keyof B];
type NoDrift<D> = [D] extends [never] ? true : { readonly keysDifferAt: D };

/** Every BrandConfig value type-checks against the schema's input. */
export type SchemaAcceptsBrandConfig = Assert<BrandConfig extends z.input<typeof brandSchema> ? true : false>;
/**
 * Same keys at every depth. Assignability alone misses a field added to brand/types.ts but not here (extra
 * properties are assignable), which strictObject would then reject in every brand at runtime.
 */
export type SchemaKeysMatchBrandConfig = Assert<NoDrift<KeyDrift<BrandConfig, z.input<typeof brandSchema>>>>;

function isOpaque(value: string): boolean {
  const result = parseColor(value);
  return result.ok && result.color.a === 1;
}

// ── Identity rules ───────────────────────────────────────────────────────────────────────────────

/** Problems with a reverse-DNS app identifier (empty when valid). */
export function identifierProblems(identifier: string): string[] {
  const problems: string[] = [];
  const segments = identifier.split('.');
  if (segments.length < 3)
    problems.push(`app.identifier "${identifier}" needs at least 3 dot-separated segments (e.g. com.example.app)`);
  for (const segment of segments) {
    if (!IDENTIFIER_SEGMENT_RE.test(segment)) {
      problems.push(
        `app.identifier segment "${segment}" must start with a lowercase letter and contain only a-z and 0-9 (Apple, Android and Flatpak rules)`,
      );
    } else if (JAVA_KEYWORDS.has(segment)) {
      problems.push(`app.identifier segment "${segment}" is a Java keyword (invalid Android applicationId)`);
    }
  }
  if (identifier.endsWith('.app'))
    problems.push(`app.identifier must not end with ".app" (clashes with the macOS bundle extension)`);
  return problems;
}

/** Problems with the slug derived from appName (Debian/RPM package, binary and file names). */
export function slugProblems(appName: string): string[] {
  const slug = slugOf(appName);
  const problems: string[] = [];
  if (!SLUG_RE.test(slug)) {
    problems.push(
      `slug "${slug}" (derived from app.name) must match ${String(SLUG_RE)}: use ASCII letters/digits in app.name, 2–39 characters once kebab-cased`,
    );
  }
  if (WINDOWS_RESERVED_RE.test(slug))
    problems.push(`slug "${slug}" (derived from app.name) is a reserved Windows device name`);
  return problems;
}

// ── Entry point ──────────────────────────────────────────────────────────────────────────────────

export interface BrandValidation {
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

/** User-perceived characters (what macOS truncates), not UTF-16 units or code points. */
function graphemeCount(value: string): number {
  let count = 0;
  for (const _ of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)) count++;
  return count;
}

function issuePath(path: readonly PropertyKey[]): string {
  return path.map(String).join('.') || '(root)';
}

function* colorEntries(brand: BrandConfig): Generator<[string, string]> {
  for (const role of COLOR_ROLES) {
    yield [`color.${role}.light`, brand.color[role].light];
    yield [`color.${role}.dark`, brand.color[role].dark];
  }
  // An echo (`keyword: 'accent'`) is its role's pair, already listed above.
  for (const scope of SYNTAX_SCOPES) {
    const pair = brand.color.syntax[scope];
    if (typeof pair === 'string') continue;
    yield [`color.syntax.${scope}.light`, pair.light];
    yield [`color.syntax.${scope}.dark`, pair.dark];
  }
  for (const slot of CHART_SERIES) {
    const pair = brand.color.chart[slot];
    if (typeof pair === 'string') continue;
    yield [`color.chart.${slot}.light`, pair.light];
    yield [`color.chart.${slot}.dark`, pair.dark];
  }
}

/** Below these OKLCH chromas a hue means little (greys, near-white tints), so the tint check skips the pair. */
const TINT_MIN_CHROMA = { accent: 0.04, subtle: 0.012 } as const;
/** How far (degrees of OKLCH hue) a tint may stray from its accent before it looks like another colour's tint. */
export const TINT_MAX_HUE_SHIFT = 45;

/**
 * `accentSubtle` is a tint of `accent` that cannot be derived (the selected-row and badge ground needs a hand-picked
 * lightness per scheme), so after a new accent it is the one accent-echo left to retint by hand. A tint whose hue is
 * far from the accent's is most likely the old accent's: warn, per scheme.
 */
export function tintWarnings(brand: BrandConfig): string[] {
  const warnings: string[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    const accent = parseColor(brand.color.accent[scheme]);
    const subtle = parseColor(brand.color.accentSubtle[scheme]);
    if (!accent.ok || !subtle.ok) continue;
    const [a, s] = [rgbToOklab(accent.color), rgbToOklab(subtle.color)];
    const chroma = (lab: { a: number; b: number }): number => Math.hypot(lab.a, lab.b);
    if (chroma(a) < TINT_MIN_CHROMA.accent || chroma(s) < TINT_MIN_CHROMA.subtle) continue;
    const hue = (lab: { a: number; b: number }): number => (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
    const shift = Math.abs(((hue(a) - hue(s) + 540) % 360) - 180);
    if (shift <= TINT_MAX_HUE_SHIFT) continue;
    warnings.push(
      `color.accentSubtle.${scheme} ${toHex(subtle.color)} is ${String(Math.round(shift))}° of hue away from ` +
        `color.accent.${scheme} ${toHex(accent.color)}: is it still the old accent's tint? Retint it from the ` +
        'new accent (same hue, the old lightness)',
    );
  }
  return warnings;
}

/**
 * Full validation. `errors` fail the build and `brand:check`; `warnings` are printed. Accepts values
 * that violate the static type too (fixtures, hand-edited JSON) and never throws on bad input.
 */
export function validateBrand(brand: BrandConfig): BrandValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  const result = brandSchema.safeParse(brand);
  if (!result.success) {
    for (const issue of result.error.issues) errors.push(`${issuePath(issue.path)}: ${issue.message}`);
  }

  // Identity and contrast need a structurally sound brand; skip what the schema already rejected. The static
  // type is not trusted here (fixtures and hand-edited files reach this at runtime).
  const input: unknown = brand;
  const app = typeof input === 'object' && input !== null ? (input as Partial<BrandConfig>).app : undefined;
  if (typeof app?.identifier === 'string') errors.push(...identifierProblems(app.identifier));
  if (typeof app?.name === 'string') {
    errors.push(...slugProblems(app.name));
    if (graphemeCount(app.name) > APP_NAME_WARN_LENGTH) {
      warnings.push(
        `app.name "${app.name}" is longer than ${String(APP_NAME_WARN_LENGTH)} characters; macOS truncates it in the menu bar and Finder`,
      );
    }
  }

  if (result.success) {
    for (const [where, value] of colorEntries(brand)) {
      const color = parseColor(value);
      if (color.ok && !color.color.inGamut) {
        warnings.push(`${where}: ${value} is outside the sRGB gamut and will be clipped to ${toHex(color.color)}`);
      }
    }
    warnings.push(...tintWarnings(brand));
    const reported: ContrastRow[] = [];
    for (const row of contrastReport(brand)) {
      if (row.pass) continue;
      if (row.level === 'error') errors.push(contrastMessage(row));
      else reported.push(row);
    }
    // Warning-level misses come in families (one mix percentage moves dozens of rows), so they are summarized
    // here; `brand:check` prints every row.
    const worst = reported.reduce<ContrastRow | undefined>(
      (least, row) => (least === undefined || row.ratio / row.min < least.ratio / least.min ? row : least),
      undefined,
    );
    if (worst !== undefined) {
      warnings.push(
        `${String(reported.length)} contrast pair(s) on derived hover/active shades are below the WCAG minimum; worst: ${contrastMessage(worst)}. Run \`pnpm brand:check\` for every row, then darken those colors or lower derive.hoverMix/activeMix`,
      );
    }
  }

  return { errors, warnings };
}
