/**
 * Brand → CSS custom properties (served as `virtual:brand-tokens.css`). THE only place literal colors,
 * font families and sizes reach CSS; everything else consumes `var(--…)`. Names follow the token
 * naming contract (see `tokenNames`), which the stylelint known-token rule and the UI library share.
 *
 * Design notes:
 *  - Colors are unregistered custom properties holding `light-dark(L, D)` so a subtree with its own
 *    `color-scheme` flips automatically; `[data-theme]` only switches `color-scheme`.
 *  - Every color is normalized to sRGB hex (identical pixels across engines; no brand string reaches CSS
 *    verbatim). Hover/active shades are precomputed per scheme in OKLab rather than emitted as
 *    `color-mix()` over `var()` (nested light-dark() inside color-mix() has had engine bugs).
 *  - Values that are not colors but differ per scheme (shadows) use the media-query + [data-theme] pair.
 */
import type { BrandConfig, ColorRole, SchemeColor } from '../../brand/types.ts';
import { schemeColorOf } from '../../brand/color-refs.ts';
import { CHART_SERIES } from '../../brand/chart-series.ts';
import { SYNTAX_SCOPES, syntaxClass } from '../../brand/syntax-scopes.ts';
import { mustParseColor, toCssColor } from './color.ts';
import { COLOR_ROLES, DERIVED_SHADE_ROLES, LAYOUT_LENGTH_FIELDS, RADIUS_ROLES, tokenSegment } from './roles.ts';
import { derivedShade, INTERACTION_STATES, type DerivedShadeRole, type InteractionState } from './shades.ts';
import { PERSONALIZE_ATTRIBUTES } from '../../config/personalize.ts';
import { accessibilityBlocks, themeBlocks, type PersonalizeTokenOptions, type TokenWriters } from './personalize.ts';

/** Cascade layer order. The generated stylesheet's first statement; stylelint's layer-by-path rule uses it too. */
export const LAYER_ORDER = ['reset', 'tokens', 'base', 'features', 'components', 'utilities'] as const;

export const LAYER_STATEMENT = `@layer ${LAYER_ORDER.join(', ')};`;

/** Root element ids the HTML transform emits and the generated base rules style. */
export const BOOT_ERROR_ID = 'app-boot-error';

export type Declaration = readonly [name: string, value: string];
type Scheme = keyof SchemeColor;

/**
 * Font names CSS treats as keywords, keyed by their ASCII-lowercase form (keywords are case-insensitive, so
 * a brand may write 'Sans-Serif'). Quoting one would turn it into a family name that does not exist and
 * silently drop the generic fallback; each is emitted unquoted in its canonical spelling.
 */
const UNQUOTED_FAMILIES: ReadonlyMap<string, string> = new Map(
  [
    'serif',
    'sans-serif',
    'monospace',
    'cursive',
    'fantasy',
    'system-ui',
    'ui-serif',
    'ui-sans-serif',
    'ui-monospace',
    'ui-rounded',
    'emoji',
    'math',
    'fangsong',
    '-apple-system',
    'BlinkMacSystemFont',
  ].map((name) => [name.toLowerCase(), name]),
);

/**
 * Forced-colors (Windows contrast themes; Firefox "override colors") remap onto CSS system colors.
 * Most author colors are forced by the UA anyway; this matters for `forced-color-adjust: none` regions,
 * SVG fills/strokes and custom-drawn selected/current indicators. Mark/MarkText are deliberately unused:
 * no semantic role means "marked text", and MarkText on Canvas is unreadable in dark contrast themes.
 */
const FORCED_COLORS: Readonly<Record<ColorRole, string>> = {
  bg: 'Canvas',
  surface: 'Canvas',
  surfaceRaised: 'Canvas',
  surfaceSunken: 'Canvas',
  border: 'GrayText',
  borderStrong: 'ButtonBorder',
  fg: 'CanvasText',
  fgMuted: 'CanvasText',
  fgSubtle: 'CanvasText',
  accent: 'Highlight',
  accentFg: 'HighlightText',
  accentSubtle: 'Canvas',
  danger: 'CanvasText',
  dangerFg: 'Canvas',
  dangerSubtle: 'Canvas',
  success: 'CanvasText',
  successSubtle: 'Canvas',
  warning: 'CanvasText',
  warningSubtle: 'Canvas',
  focusRing: 'Highlight',
  selection: 'Highlight',
  overlay: 'Canvas',
  scrollbarThumb: 'ButtonText',
  scrollbarThumbHover: 'Highlight',
  scrollbarTrack: 'Canvas',
  messageUser: 'Canvas',
  messageUserFg: 'CanvasText',
  messageAssistant: 'Canvas',
  codeBg: 'Canvas',
  codeFg: 'CanvasText',
  motif: 'GrayText',
};

/** Forced-colors value for a derived interaction shade: fills that act like buttons become ButtonFace. */
function forcedShade(role: DerivedShadeRole): string {
  return role === 'accent' ? 'Highlight' : role === 'danger' ? 'CanvasText' : 'ButtonFace';
}

const colorVar = (role: string): string => `--color-${tokenSegment(role)}`;
const syntaxVar = (scope: string): string => `--color-syntax-${tokenSegment(scope)}`;
const chartVar = (slot: string): string => `--color-chart-${slot}`;

function lightDark(color: SchemeColor): string {
  return `light-dark(${toCssColor(mustParseColor(color.light))}, ${toCssColor(mustParseColor(color.dark))})`;
}

function shadeToken(brand: BrandConfig, role: DerivedShadeRole, state: InteractionState): string {
  const shade = (scheme: Scheme): string => toCssColor(derivedShade(brand, role, state, scheme));
  return `light-dark(${shade('light')}, ${shade('dark')})`;
}

/** Family + fallback as a `font-family` list: names quoted, generic keywords bare and canonical, duplicates dropped. */
export function fontFamilyList(family: string, fallback: readonly string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of [family, ...fallback]) {
    // Family names match ASCII case-insensitively too, so 'Acme Sans' and 'acme sans' are one entry.
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(UNQUOTED_FAMILIES.get(key) ?? `'${name}'`);
  }
  return out.join(', ');
}

/** Every colour token (roles, syntax scopes, chart series, interaction shades), in contract order. */
export function colorDeclarations(brand: BrandConfig): Declaration[] {
  const out: Declaration[] = [];
  for (const role of COLOR_ROLES) out.push([colorVar(role), lightDark(brand.color[role])]);
  // Echoes (`keyword: 'accent'`) resolve to the role's pair: the same declaration as writing the pair out.
  for (const scope of SYNTAX_SCOPES) {
    out.push([syntaxVar(scope), lightDark(schemeColorOf(brand.color, brand.color.syntax[scope]))]);
  }
  for (const slot of CHART_SERIES)
    out.push([chartVar(slot), lightDark(schemeColorOf(brand.color, brand.color.chart[slot]))]);
  for (const role of DERIVED_SHADE_ROLES) {
    for (const state of INTERACTION_STATES) out.push([`${colorVar(role)}-${state}`, shadeToken(brand, role, state)]);
  }
  return out;
}

/** Scheme-independent and light-scheme declarations on `:root`, in contract order. */
export function rootDeclarations(brand: BrandConfig): Declaration[] {
  const out: Declaration[] = colorDeclarations(brand);

  const { fonts, scale, weight, letterSpacing } = brand.typography;
  out.push(['--font-sans', fontFamilyList(fonts.sans.family, fonts.sans.fallback)]);
  out.push(['--font-mono', fontFamilyList(fonts.mono.family, fonts.mono.fallback)]);
  out.push(['--font-display', fontFamilyList(fonts.display.family, fonts.display.fallback)]);
  for (const [step, value] of Object.entries(scale)) out.push([`--font-size-${step}`, value.size]);
  for (const [step, value] of Object.entries(scale)) out.push([`--line-height-${step}`, value.lineHeight]);
  // `heavy` (the wordmark's weight) is optional in the brand file, but every brand declares the same vocabulary:
  // without it the token is `bold`, as brand/types.ts says.
  const weights = { ...weight, heavy: weight.heavy ?? weight.bold };
  for (const [name, value] of Object.entries(weights)) out.push([`--font-weight-${name}`, String(value)]);
  for (const [name, value] of Object.entries(letterSpacing)) out.push([`--letter-spacing-${name}`, value]);

  // JS orders integer-like keys before '0.5'/'1.5'; sort numerically so the output reads as a scale.
  const space = Object.entries(brand.space).sort(([a], [b]) => Number(a) - Number(b));
  for (const [step, value] of space) out.push([`--space-${tokenSegment(step)}`, value]);
  for (const [step, value] of Object.entries(brand.radius)) out.push([`--radius-${step}`, value]);
  // Roles alias a step, so retuning a step moves every role on it and remapping a role moves only that role.
  for (const role of RADIUS_ROLES) out.push([`--radius-${role}`, `var(--radius-${brand.radiusRoles[role]})`]);
  for (const [step, value] of Object.entries(brand.shadow)) out.push([`--shadow-${step}`, value.light]);
  for (const [step, value] of Object.entries(brand.motion.duration)) out.push([`--duration-${step}`, value]);
  for (const [step, value] of Object.entries(brand.motion.easing)) out.push([`--easing-${step}`, value]);
  for (const [name, value] of Object.entries(brand.motion.loop)) out.push([`--loop-${name}`, value]);
  for (const [layer, value] of Object.entries(brand.zIndex)) out.push([`--z-${layer}`, String(value)]);
  for (const [size, value] of Object.entries(brand.icon.size)) out.push([`--icon-size-${size}`, value]);
  out.push(['--icon-stroke', String(brand.icon.strokeWidth)]);
  out.push(['--focus-ring-width', brand.focusRing.width]);
  out.push(['--focus-ring-offset', brand.focusRing.offset]);
  out.push(['--focus-ring-color', 'var(--color-focus-ring)']);
  out.push(['--scrollbar-size', brand.scrollbar.size]);
  for (const field of LAYOUT_LENGTH_FIELDS) out.push([`--layout-${tokenSegment(field)}`, brand.layout[field]]);
  out.push(['--layout-min-row', `${String(brand.layout.minRowEstimatePx)}px`]);
  return out;
}

/**
 * Every custom property the generated stylesheet declares, in declaration order. The stylelint
 * known-token rule treats this as the complete `var(--…)` vocabulary.
 */
export function tokenNames(brand: BrandConfig): string[] {
  return rootDeclarations(brand).map(([name]) => name);
}

export function block(selector: string, declarations: readonly (readonly [string, string])[], indent: string): string {
  const body = declarations.map(([name, value]) => `${indent}  ${name}: ${value};`).join('\n');
  return `${indent}${selector} {\n${body}\n${indent}}`;
}

export function media(query: string, selector: string, declarations: readonly Declaration[]): string {
  return `  @media ${query} {\n${block(selector, declarations, '    ')}\n  }`;
}

/** The dark scheme's shadows (shadows are not colours, so they switch with the scheme blocks). */
export function darkShadowDeclarations(brand: BrandConfig): Declaration[] {
  return Object.entries(brand.shadow).map(([step, value]): Declaration => [`--shadow-${step}`, value.dark]);
}

const WRITERS: TokenWriters = {
  colorDeclarations,
  rootDeclarations,
  darkShadows: darkShadowDeclarations,
  block,
  media,
  fontFamilyList,
};

/**
 * The complete generated stylesheet. Its first statement is the cascade-layer order. `personalize` adds the theme,
 * high-contrast, text-size, focus and reading-font blocks (./personalize.ts); without it, only the main brand.
 */
export function generateTokensCss(brand: BrandConfig, personalize?: PersonalizeTokenOptions): string {
  const darkShadows = darkShadowDeclarations(brand);
  const options: PersonalizeTokenOptions = personalize ?? { themes: [], accessibility: false, readingFont: false };
  // Every duration and the motion loop stop; `--loop-breath` stays: it is the opacity-only stand-in for motion.
  const reducedMotion: Declaration[] = [
    ...Object.keys(brand.motion.duration).map((step): Declaration => [`--duration-${step}`, '0ms']),
    ['--loop-drift', '0ms'],
  ];
  // prefers-contrast: more strengthens the two low-emphasis families; the schema checks borderStrong and fg
  // against every surface, so the remapped values meet the same contrast bars.
  const moreContrast: Declaration[] = [
    [colorVar('border'), `var(${colorVar('borderStrong')})`],
    [colorVar('fgMuted'), `var(${colorVar('fg')})`],
    [colorVar('fgSubtle'), `var(${colorVar('fg')})`],
  ];
  const forced: Declaration[] = [
    ...COLOR_ROLES.map((role): Declaration => [colorVar(role), FORCED_COLORS[role]]),
    ...SYNTAX_SCOPES.map((scope): Declaration => [syntaxVar(scope), scope === 'link' ? 'LinkText' : 'CanvasText']),
    // One ink for every series: charts then lean on their legend order, labels and data table, not hue.
    ...CHART_SERIES.map((slot): Declaration => [chartVar(slot), 'CanvasText']),
    ...DERIVED_SHADE_ROLES.flatMap((role) =>
      INTERACTION_STATES.map((state): Declaration => [`${colorVar(role)}-${state}`, forcedShade(role)]),
    ),
  ];

  // The UI kit (@cuckcode/ui) reads `--cc-*` only (A1.11). Until brand/derive.ts writes the kit's own default theme
  // (packages/ui/src/theme/default.css, A1.14), each kit token is an alias of the app's token of the same name, so every
  // theme block, media query and forced-colors remap below reaches the kit through var().
  const kitAliases: Declaration[] = rootDeclarations(brand).map(([name]): Declaration => [
    `--cc-${name.slice(2)}`,
    `var(${name})`,
  ]);

  const motionAttr = PERSONALIZE_ATTRIBUTES.motion;
  const contrastAttr = PERSONALIZE_ATTRIBUTES.contrast;
  const tokens = [
    block(':root', [['color-scheme', 'light dark'], ...rootDeclarations(brand), ...kitAliases], '  '),
    block(":root[data-theme='light']", [['color-scheme', 'light']], '  '),
    block(":root[data-theme='dark']", [['color-scheme', 'dark'], ...darkShadows], '  '),
    media('(prefers-color-scheme: dark)', ":root:not([data-theme='light'])", darkShadows),
    // User-selectable themes (brand.personalization.themes): after the main brand, before what overrides them.
    ...themeBlocks(options, WRITERS),
    // Reduced motion: theme-boot resolves the person's choice and the OS into the root attribute; the media query
    // only applies where no script set it (a page without theme-boot).
    block(`:root[${motionAttr}='true']`, reducedMotion, '  '),
    media('(prefers-reduced-motion: reduce)', `:root:not([${motionAttr}])`, reducedMotion),
    // More contrast from the OS while the high-contrast choice is not offered (no attribute); never under forced
    // colors, which must win.
    media('(prefers-contrast: more) and (forced-colors: none)', `:root:not([${contrastAttr}])`, moreContrast),
    ...accessibilityBlocks(options, WRITERS),
    // Last, so it wins over prefers-contrast (Windows contrast themes match both).
    media('(forced-colors: active)', ':root', forced),
  ].join('\n\n');

  const syntaxRules = SYNTAX_SCOPES.map(
    (scope) => `  .${syntaxClass(scope)} {\n    color: var(${syntaxVar(scope)});\n  }`,
  );
  // The static boot-error block (index.html) stays hidden until main.tsx or theme-boot flags a failed start.
  const bootError = [
    `  #${BOOT_ERROR_ID} {\n    display: none;\n  }`,
    `  :root[data-boot-error] #${BOOT_ERROR_ID} {\n    display: block;\n    margin: var(--space-6);\n    font-family: var(--font-sans);\n    font-size: var(--font-size-md);\n    line-height: var(--line-height-md);\n    color: var(--color-fg);\n  }`,
  ];

  return (
    [
      LAYER_STATEMENT,
      '/* GENERATED by tools/vite-plugin-brand from the active brand file. Do not edit; edit the brand instead. */',
      `@layer tokens {\n${tokens}\n}`,
      `@layer base {\n${[...syntaxRules, ...bootError].join('\n\n')}\n}`,
    ].join('\n\n') + '\n'
  );
}
