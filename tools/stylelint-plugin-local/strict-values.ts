/**
 * The design-bearing ("strict") properties and the values they accept besides var(--token) — the single source
 * for both `scale-unlimited/declaration-strict-value` (wired in stylelint.config.js) and local/token-math, which
 * applies the same acceptance to what that plugin cannot see: var() fallbacks and component-private `--_x` values
 * consumed by strict properties. Keeping one list means indirection can never accept more than the property would.
 *
 * Patterns use Stylelint's string form ('/regex/flags' or an exact property name). declaration-strict-value
 * checks each pattern separately and looks ignoreValues up by the exact pattern string (no merging with a
 * catch-all), so a value must be accepted by EVERY pattern that matches its property; acceptsWord() mirrors that.
 *
 * Not strict on purpose: sizing (inline-size, block-size, min/max-*, flex-basis, grid templates) and transforms.
 * They are layout geometry (`65ch`, `minmax(0, 1fr)`, `-50%`) rather than brand decisions, and the brand defines
 * no scale for them; px is still banned there by unit-disallowed-list, and layout sizes that ARE brand decisions
 * have --layout-* tokens.
 */

/** Values that are never a design decision, accepted by every strict property. */
export const NEUTRAL_VALUES: readonly string[] = [
  '0',
  'auto',
  'none',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'currentcolor',
  'currentColor',
  'transparent',
  '100%',
  'normal',
  // A token reference that ends a list item: values are split on spaces, so the comma stays attached.
  '/^-?var\\(\\s*--.*\\),$/',
  // Math passes here because local/token-math checks every leaf (tokens, unitless numbers, percentages).
  '/^(?:calc|min|max|clamp)\\(/i',
  // Device safe areas (notch, home indicator): environment geometry, not brand values.
  '/^env\\(\\s*safe-area-inset-(?:top|right|bottom|left)\\s*(?:,.*)?\\)$/i',
];

/**
 * Transition/animation parts that are not timing: property names, animation names, iteration/fill/direction
 * keywords, and `linear` — constant rate is the absence of easing (spinners, shimmer, progress), not a brand
 * curve, so it needs no token. Durations, delays and the other easing keywords are excluded and must come from
 * the --duration-* and --easing-* tokens.
 */
export const NON_TIMING_IDENT =
  '/^(?!(?:ease|ease-in|ease-out|ease-in-out|step-start|step-end),?$)-?[a-z][a-z0-9-]*,?$/i';

/** Any percentage: a share of the containing block is geometry (centering at 50%), not a brand value. */
export const PERCENTAGE = '/^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)%$/';

/**
 * Strict properties → extra accepted keywords. Every extra is a geometry/behaviour keyword, never a size, color,
 * font, duration or depth; declaration-property-value-no-unknown rejects a keyword used on a longhand that does
 * not accept it.
 */
export const STRICT_PROPERTIES: Readonly<Record<string, readonly string[]>> = {
  '/color$/': [],
  '/^background/': [
    ...['no-repeat', 'repeat', 'repeat-x', 'repeat-y', 'space', 'round', 'cover', 'contain'],
    ...['center', 'top', 'bottom', 'left', 'right', 'border-box', 'padding-box', 'content-box', 'text'],
    ...['scroll', 'fixed', 'local'],
  ],
  // `thin` = the engines' hairline (forced-colors indicators, dividers): px is banned and the brand defines no
  // border-width token; anything thicker uses a token (e.g. --focus-ring-width).
  '/^border/': ['solid', 'dashed', 'dotted', 'double', 'hidden', 'thin', 'collapse', 'separate'],
  '/^outline/': ['solid', 'dashed', 'dotted', 'double', 'thin'],
  fill: [],
  stroke: [],
  // Font *feature* switches (style, numeric/ligature variants, synthesis); families/sizes/weights stay tokens.
  '/^font/': [
    ...['italic', 'oblique', 'small-caps', 'all-small-caps', 'tabular-nums', 'proportional-nums', 'lining-nums'],
    ...['oldstyle-nums', 'slashed-zero', 'ordinal', 'diagonal-fractions', 'stacked-fractions'],
    ...['common-ligatures', 'no-common-ligatures', 'contextual', 'no-contextual', 'weight', 'style', 'position'],
  ],
  // `1` = line box equal to the font size (icon-sized boxes, single-line controls), not a scale step.
  'line-height': ['1'],
  'letter-spacing': [],
  '/^(margin|padding|gap|row-gap|column-gap)/': [],
  // Offsets (split from the spacing pattern above only to accept percentages): `inset-inline-start: 50%`.
  '/^inset/': [PERCENTAGE],
  '/^(top|right|bottom|left)$/': [PERCENTAGE],
  '/radius$/': [],
  // `inset` = inner shadow (the inset focus ring inside scrollers).
  '/shadow$/': ['inset'],
  'z-index': [],
  '/^(transition|animation)/': [NON_TIMING_IDENT],
  opacity: ['1'],
  // drop-shadow() is a shadow and blur() takes a raw length: both are brand decisions.
  '/^(backdrop-)?filter$/': [],
  'text-underline-offset': [],
  'text-decoration-thickness': ['from-font'],
  // The brand defines icon.strokeWidth (--icon-stroke).
  'stroke-width': [],
};

const REGEX_FORM = /^\/(.*)\/([a-z]*)$/is;

/** Stylelint's string-or-regex option form → a matcher (plain strings match exactly, case-sensitively). */
function toMatcher(pattern: string): (text: string) => boolean {
  const regex = REGEX_FORM.exec(pattern);
  if (regex === null) return (text) => text === pattern;
  const compiled = new RegExp(regex[1] ?? '', regex[2] ?? '');
  return (text) => compiled.test(text);
}

interface CompiledPattern {
  readonly pattern: string;
  readonly matchesProperty: (prop: string) => boolean;
  readonly accepts: readonly ((word: string) => boolean)[];
}

const NEUTRAL_MATCHERS = NEUTRAL_VALUES.map(toMatcher);

const COMPILED: readonly CompiledPattern[] = Object.entries(STRICT_PROPERTIES).map(([pattern, extra]) => ({
  pattern,
  matchesProperty: toMatcher(pattern),
  accepts: [...NEUTRAL_MATCHERS, ...extra.map(toMatcher)],
}));

/** The ignoreValues option for declaration-strict-value: one complete list per pattern. */
export function strictIgnoreValues(): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(STRICT_PROPERTIES).map(([pattern, extra]) => [pattern, [...NEUTRAL_VALUES, ...extra]]),
  );
}

/**
 * Patterns that apply to `prop`. Shorthands are matched directly (`border` by /^border/), not expanded: that is
 * what decides their non-color words, and raw colors are banned everywhere by the color rules anyway. Custom
 * properties are never strict themselves (declaration-strict-value skips them).
 */
function patternsFor(prop: string): readonly CompiledPattern[] {
  const name = prop.toLowerCase();
  if (name.startsWith('--')) return [];
  return COMPILED.filter((entry) => entry.matchesProperty(name));
}

export const isStrictProperty = (prop: string): boolean => patternsFor(prop).length > 0;

/** True when a single value word is acceptable for `prop` under every strict pattern matching it. */
export function acceptsWord(prop: string, word: string): boolean {
  return patternsFor(prop).every((entry) => entry.accepts.some((accept) => accept(word)));
}

/** True when a word is accepted by every strict property (the neutral values alone). */
export const isNeutralWord = (word: string): boolean => NEUTRAL_MATCHERS.some((accept) => accept(word));
