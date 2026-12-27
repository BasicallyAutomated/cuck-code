/**
 * Personalisation tokens (capability group `personalize`; config/personalize.ts holds the choices and attributes):
 * the CSS that makes the root attributes theme-boot sets work, appended to `virtual:brand-tokens.css` by tokens.ts.
 *
 *  - Themes: one override block per selectable variant (`brand.personalization.themes`) on
 *    `:root[data-brand-theme='<id>']`, holding only the tokens the variant changes (colour, shadow, corners, focus
 *    ring, icon stroke, motion), plus a full colour set on `[data-theme-scope='<id>']` for previews (a theme card
 *    shows its theme whatever the page's theme).
 *  - High contrast: a colour set DERIVED from each theme (`deriveHighContrast`): inks pushed towards black (day) or
 *    white (night) and fills towards the page's extreme until every pair of the contrast policy meets
 *    HIGH_CONTRAST_BAR (7:1 text, 4.5:1 indicators). Applied on `[data-high-contrast='true']`.
 *  - Text size: every `--font-size-*` and `--line-height-*` times the step's scale (`[data-text-size='<id>']`).
 *  - Focus emphasis: the ring's width and offset times FOCUS_EMPHASIS_SCALE.
 *  - Reading font: `--font-sans` and `--font-display` set to the brand's reading font (`[data-font='reading']`).
 *
 * Colour overrides sit inside `(forced-colors: none)`: a Windows contrast theme always wins.
 */
import {
  FOCUS_EMPHASIS_SCALE,
  HIGH_CONTRAST_BAR,
  PERSONALIZE_ATTRIBUTES,
  TEXT_SIZES,
  THEME_SCOPE_ATTRIBUTE,
} from '../../config/personalize.ts';
import { schemeColorOf } from '../../brand/color-refs.ts';
import { CHART_SERIES, type ChartSeries } from '../../brand/chart-series.ts';
import { SYNTAX_SCOPES, type SyntaxScope } from '../../brand/syntax-scopes.ts';
import type { BrandColors, BrandConfig, ColorRole, SchemeColor } from '../../brand/types.ts';
import { mixOklab, mustParseColor, toHex } from './color.ts';
import { contrastMessage, contrastReport, type ContrastColorRef, type ContrastRow } from './contrast.ts';

/** A selectable theme: its id (`default` for the main brand, else the variant's file name) and its brand. */
export interface LoadedTheme {
  readonly id: string;
  readonly brand: BrandConfig;
}

type Declaration = readonly [name: string, value: string];
type Scheme = keyof SchemeColor;

/** What tokens.ts gives this module (passed in, so this file does not import the generator it extends). */
export interface TokenWriters {
  readonly colorDeclarations: (brand: BrandConfig) => Declaration[];
  readonly rootDeclarations: (brand: BrandConfig) => Declaration[];
  readonly darkShadows: (brand: BrandConfig) => Declaration[];
  readonly block: (selector: string, declarations: readonly Declaration[], indent: string) => string;
  readonly media: (query: string, selector: string, declarations: readonly Declaration[]) => string;
  readonly fontFamilyList: (family: string, fallback: readonly string[]) => string;
}

export interface PersonalizeTokenOptions {
  /** Every selectable theme, the main brand (`default`) first. Only `default`: no theme blocks. */
  readonly themes: readonly LoadedTheme[];
  /** The accessibility blocks (high contrast, text size, focus emphasis, reading font): `personalize.accessibility`. */
  readonly accessibility: boolean;
  /** The reading-font block: `personalize.readingFont` and a brand that names one. */
  readonly readingFont: boolean;
}

const attr = (name: string, value: string): string => `[${name}='${value}']`;
const themeRoot = (id: string): string =>
  id === 'default' ? ':root' : `:root${attr(PERSONALIZE_ATTRIBUTES.theme, id)}`;
const NO_FORCED_COLORS = '(forced-colors: none)';

/** Token prefixes a theme may override at run time (type, spacing, layout and art stay the main brand's). */
const THEMEABLE = [
  '--color-',
  '--shadow-',
  '--radius-',
  '--focus-ring-',
  '--icon-stroke',
  '--duration-',
  '--easing-',
  '--loop-',
];
const themeable = ([name]: Declaration): boolean => THEMEABLE.some((prefix) => name.startsWith(prefix));

function changed(base: readonly Declaration[], theme: readonly Declaration[]): Declaration[] {
  const before = new Map(base);
  return theme.filter((declaration) => before.get(declaration[0]) !== declaration[1]);
}

// ── High contrast ────────────────────────────────────────────────────────────────────────────────

/** Roles drawn ON something (text, icons, borders, rings): pushed towards the scheme's ink extreme. */
const INK_ROLES = [
  'fg',
  'fgMuted',
  'fgSubtle',
  'accent',
  'danger',
  'success',
  'warning',
  'borderStrong',
  'border',
  'focusRing',
  // The thread (the glyphs' accent detail, the mark's iris, the wordmark's second word) is an indicator too.
  'motif',
  'messageUserFg',
  'codeFg',
  'scrollbarThumb',
  'scrollbarThumbHover',
] as const satisfies readonly ColorRole[];

/** Roles things are drawn on (pages, surfaces, tinted panels, the ink on a filled button): towards the paper extreme. */
const PAPER_ROLES = [
  'bg',
  'surface',
  'surfaceRaised',
  'surfaceSunken',
  'messageAssistant',
  'messageUser',
  'codeBg',
  'accentSubtle',
  'successSubtle',
  'warningSubtle',
  'dangerSubtle',
  'accentFg',
  'dangerFg',
] as const satisfies readonly ColorRole[];

type InkRef = (typeof INK_ROLES)[number] | `syntax.${SyntaxScope}` | `chart.${ChartSeries}`;

const BLACK = { r: 0, g: 0, b: 0, a: 1 };
const WHITE = { r: 1, g: 1, b: 1, a: 1 };
const extremes = (scheme: Scheme) => (scheme === 'light' ? { ink: BLACK, paper: WHITE } : { ink: WHITE, paper: BLACK });

/** How far fills move towards the paper extreme (percent): a hint of the brand's tint stays. */
const PAPER_PUSH = 55;
/** Every ink starts this far towards the ink extreme, then moves in steps until its pairs meet the bar. */
const INK_START = 30;
const INK_STEP = 10;
const MAX_ROUNDS = 12;

const INK_REFS: readonly InkRef[] = [
  ...INK_ROLES,
  ...SYNTAX_SCOPES.map((scope) => `syntax.${scope}` as const),
  ...CHART_SERIES.map((slot) => `chart.${slot}` as const),
];

function inkPair(colors: BrandColors, ref: InkRef): SchemeColor {
  if (ref.startsWith('syntax.')) return schemeColorOf(colors, colors.syntax[ref.slice(7) as SyntaxScope]);
  if (ref.startsWith('chart.')) return schemeColorOf(colors, colors.chart[ref.slice(6) as ChartSeries]);
  return colors[ref as ColorRole];
}

function pushed(value: string, towards: typeof BLACK, amount: number): string {
  return toHex(mixOklab(mustParseColor(value), towards, amount));
}

function build(brand: BrandConfig, amounts: ReadonlyMap<string, number>): BrandConfig {
  const source = brand.color;
  const pairOf = (pair: SchemeColor, push: (scheme: Scheme, value: string) => string): SchemeColor => ({
    light: push('light', pair.light),
    dark: push('dark', pair.dark),
  });
  const ink = (ref: InkRef): SchemeColor =>
    pairOf(inkPair(source, ref), (scheme, value) =>
      pushed(value, extremes(scheme).ink, amounts.get(`${scheme}|${ref}`) ?? INK_START),
    );
  const paper = (role: ColorRole): SchemeColor =>
    pairOf(source[role], (scheme, value) => pushed(value, extremes(scheme).paper, PAPER_PUSH));

  const color: Record<string, unknown> = { ...source };
  for (const role of PAPER_ROLES) color[role] = paper(role);
  for (const role of INK_ROLES) color[role] = ink(role);
  color['syntax'] = Object.fromEntries(SYNTAX_SCOPES.map((scope) => [scope, ink(`syntax.${scope}`)]));
  color['chart'] = Object.fromEntries(CHART_SERIES.map((slot) => [slot, ink(`chart.${slot}`)]));
  return { ...brand, color: color as unknown as BrandColors };
}

/** The ink a failing pair should move: its foreground when that is an ink, else its background (a fill). */
function inkToMove(row: ContrastRow): InkRef | undefined {
  const isInk = (ref: ContrastColorRef): ref is InkRef => (INK_REFS as readonly string[]).includes(ref);
  if (isInk(row.fg)) return row.fg;
  return isInk(row.bg) ? row.bg : undefined;
}

export interface HighContrastResult {
  readonly brand: BrandConfig;
  /** Pairs still below HIGH_CONTRAST_BAR (empty when the derivation succeeded). */
  readonly misses: readonly ContrastRow[];
}

/**
 * The high-contrast version of a brand: same hues, inks and fills pushed apart until the whole contrast policy
 * passes at HIGH_CONTRAST_BAR in both schemes. Deterministic; `misses` is empty unless no push could reach the bar.
 */
export function deriveHighContrast(brand: BrandConfig): HighContrastResult {
  const amounts = new Map<string, number>();
  let candidate = build(brand, amounts);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const misses = contrastReport(candidate, HIGH_CONTRAST_BAR).filter((row) => !row.pass);
    if (misses.length === 0) return { brand: candidate, misses };
    let moved = false;
    for (const row of misses) {
      const ref = inkToMove(row);
      if (ref === undefined) continue;
      const key = `${row.scheme}|${ref}`;
      const current = amounts.get(key) ?? INK_START;
      if (current >= 100) continue;
      amounts.set(key, Math.min(100, current + INK_STEP));
      moved = true;
    }
    if (!moved) break;
    candidate = build(brand, amounts);
  }
  return { brand: candidate, misses: contrastReport(candidate, HIGH_CONTRAST_BAR).filter((row) => !row.pass) };
}

/** Build errors for a theme whose high-contrast set cannot reach the bar (none when it can). */
export function highContrastProblems(theme: LoadedTheme): string[] {
  return deriveHighContrast(theme.brand).misses.map(
    (row) => `personalization: the high-contrast set of theme '${theme.id}' misses the bar: ${contrastMessage(row)}`,
  );
}

// ── The stylesheet ───────────────────────────────────────────────────────────────────────────────

/** Theme override blocks and preview scopes. Goes right after the scheme blocks (before reduced motion). */
export function themeBlocks(options: PersonalizeTokenOptions, write: TokenWriters): string[] {
  const [main, ...variants] = options.themes;
  if (main === undefined || variants.length === 0) return [];
  const base = write.rootDeclarations(main.brand).filter(themeable);
  const baseDark = write.darkShadows(main.brand);
  const out: string[] = [];
  const colors: string[] = [];
  for (const theme of variants) {
    const root = themeRoot(theme.id);
    const light = changed(base, write.rootDeclarations(theme.brand).filter(themeable));
    const dark = changed(baseDark, write.darkShadows(theme.brand));
    const shapes = light.filter(([name]) => !name.startsWith('--color-'));
    const paints = light.filter(([name]) => name.startsWith('--color-'));
    if (shapes.length > 0) out.push(write.block(root, shapes, '  '));
    if (paints.length > 0) colors.push(write.block(root, paints, '    '));
    if (dark.length > 0) {
      out.push(write.block(`${root}[data-theme='dark']`, dark, '  '));
      out.push(write.media('(prefers-color-scheme: dark)', `${root}:not([data-theme='light'])`, dark));
    }
  }
  // Previews: every theme's full colour set on its scope attribute (SchemeScope picks the scheme).
  for (const theme of options.themes) {
    colors.push(write.block(attr(THEME_SCOPE_ATTRIBUTE, theme.id), write.colorDeclarations(theme.brand), '    '));
  }
  out.push(`  @media ${NO_FORCED_COLORS} {\n${colors.join('\n\n')}\n  }`);
  return out;
}

/** The accessibility blocks. Go after reduced motion and the prefers-contrast remap, before forced colors. */
export function accessibilityBlocks(options: PersonalizeTokenOptions, write: TokenWriters): string[] {
  const [main] = options.themes;
  if (main === undefined || !options.accessibility) return [];
  const out: string[] = [];
  const contrast = attr(PERSONALIZE_ATTRIBUTES.contrast, 'true');
  const hc = options.themes.map((theme) =>
    write.block(
      `${theme.id === 'default' ? ':root' : themeRoot(theme.id)}${contrast}`,
      write.colorDeclarations(deriveHighContrast(theme.brand).brand),
      '    ',
    ),
  );
  out.push(`  @media ${NO_FORCED_COLORS} {\n${hc.join('\n\n')}\n  }`);

  const { scale } = main.brand.typography;
  for (const step of TEXT_SIZES) {
    if (step.scale === 1) continue;
    const declarations: Declaration[] = Object.entries(scale).flatMap(([name, value]): Declaration[] => [
      [`--font-size-${name}`, `calc(${value.size} * ${String(step.scale)})`],
      [`--line-height-${name}`, `calc(${value.lineHeight} * ${String(step.scale)})`],
    ]);
    out.push(write.block(`:root${attr(PERSONALIZE_ATTRIBUTES.textSize, step.id)}`, declarations, '  '));
  }

  for (const theme of options.themes) {
    const { width, offset } = theme.brand.focusRing;
    const emphasis = attr(PERSONALIZE_ATTRIBUTES.focusEmphasis, 'true');
    out.push(
      write.block(
        `${themeRoot(theme.id)}${emphasis}`,
        [
          ['--focus-ring-width', `calc(${width} * ${String(FOCUS_EMPHASIS_SCALE)})`],
          ['--focus-ring-offset', `calc(${offset} * ${String(FOCUS_EMPHASIS_SCALE)})`],
        ],
        '  ',
      ),
    );
  }

  const reading = main.brand.personalization?.readingFont;
  if (options.readingFont && reading !== undefined) {
    const stack = write.fontFamilyList(reading.family, reading.fallback);
    out.push(
      write.block(
        `:root${attr(PERSONALIZE_ATTRIBUTES.font, 'reading')}`,
        [
          ['--font-sans', stack],
          ['--font-display', stack],
        ],
        '  ',
      ),
    );
  }
  return out;
}

// ── virtual:brand-themes ─────────────────────────────────────────────────────────────────────────

/**
 * Code for `virtual:brand-themes`: the selectable themes (id and page colours, for theme-color and the cards) and
 * `loadReadingFont()`, a dynamic import of the reading font's faces (its own lazy CSS chunk; null when the brand
 * names none or the font is not a Fontsource package — a local or system font needs no loading).
 */
export function themesModuleCode(themes: readonly LoadedTheme[], readingFont: boolean): string {
  const list = themes.map((theme) => ({
    id: theme.id,
    bg: {
      light: toHex(mustParseColor(theme.brand.color.bg.light)),
      dark: toHex(mustParseColor(theme.brand.color.bg.dark)),
    },
  }));
  const reading = themes[0]?.brand.personalization?.readingFont;
  const source = reading?.source;
  const imports =
    readingFont && source?.kind === 'fontsource'
      ? (typeof source.entry === 'string' ? [source.entry] : source.entry).map(
          (entry) => `import(${JSON.stringify(`${source.package}/${entry}`)})`,
        )
      : [];
  const loader =
    imports.length > 0
      ? `export const loadReadingFont = () => Promise.all([${imports.join(', ')}]).then(() => undefined);`
      : readingFont && reading !== undefined
        ? 'export const loadReadingFont = () => Promise.resolve();'
        : 'export const loadReadingFont = null;';
  return [
    '// GENERATED by tools/vite-plugin-brand: the selectable themes and the reading font loader.',
    `export const THEMES = ${JSON.stringify(list)};`,
    loader,
    '',
  ].join('\n');
}
