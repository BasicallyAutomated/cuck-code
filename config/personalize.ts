/**
 * Personalisation settings that are not branding (capability group `personalize`; docs/recipes/accessibility-settings.md).
 * Dependency-free: the brand plugin (tokens, theme-boot), the app and the tests all import it.
 *
 * The person's choices are one small record (`Personalization`), stored on the device as raw JSON under
 * STORAGE_KEYS.personalize (theme-boot reads it before the first paint) and, with `personalize.sync`, on the server
 * (`PATCH /v1/settings/display`). Each choice becomes one attribute on <html>, which the generated tokens
 * respond to (tools/vite-plugin-brand/personalize.ts):
 *
 * | Choice           | <html> attribute                     | What responds                                        |
 * | ---------------- | ------------------------------------ | ---------------------------------------------------- |
 * | `motion`         | `data-reduced-motion="true|false"`   | `--duration-*`, `--loop-drift`, every motion rule    |
 * | `contrast`       | `data-high-contrast="true|false"`    | every colour token (the derived high-contrast set)   |
 * | `textSize`       | `data-text-size="<step id>"`         | `--font-size-*`, `--line-height-*`                   |
 * | `font`           | `data-font="reading"`                | `--font-sans`, `--font-display`                      |
 * | `underlineLinks` | `data-underline-links="true"`        | every link                                           |
 * | `focusEmphasis`  | `data-focus-emphasis="true"`         | `--focus-ring-width`, `--focus-ring-offset`          |
 * | `theme`          | `data-brand-theme="<variant>"`       | every token a selectable brand variant changes       |
 *
 * `namingStyle` is the one choice with no attribute: it picks words, not tokens (src/copy/style.ts reads it).
 *
 * `motion` and `contrast` are RESOLVED: `system` follows the OS (prefers-reduced-motion, prefers-contrast), and the
 * attribute always says what applies, so CSS reads one selector (`:root[data-reduced-motion='true']`).
 */

/** Motion: follow the OS, always reduce, or always play (even when the OS asks to reduce). */
export const MOTION_CHOICES = ['system', 'reduce', 'full'] as const;
export type MotionChoice = (typeof MOTION_CHOICES)[number];

/** Contrast: follow the OS, always the high-contrast set, or never (even when the OS asks for more). */
export const CONTRAST_CHOICES = ['system', 'more', 'standard'] as const;
export type ContrastChoice = (typeof CONTRAST_CHOICES)[number];

/** The typefaces offered: the brand's own, or the brand's reading font (`personalization.readingFont`). */
export const FONT_CHOICES = ['brand', 'reading'] as const;
export type FontChoice = (typeof FONT_CHOICES)[number];

/**
 * Naming style (A1.14; brand/vocabulary.ts): `default` follows the brand pack's `personalization.namingStyle`; `cuck`
 * and `standard` are the person's own pick. A language without cuck wording shows standard whatever is chosen.
 */
export const NAMING_STYLE_CHOICES = ['default', 'cuck', 'standard'] as const;
export type NamingStyleChoice = (typeof NAMING_STYLE_CHOICES)[number];

/**
 * Text size steps: each multiplies every `--font-size-*` and `--line-height-*` token. The first is the brand as
 * designed. Layouts must hold at the last step (tests/e2e/shell/personalize.spec.ts reflows every tab at it), so
 * add a bigger step only after checking the pages at it. On top of the browser's own text size and zoom.
 */
export const TEXT_SIZES = [
  { id: 'default', scale: 1 },
  { id: 'large', scale: 1.125 },
  { id: 'larger', scale: 1.25 },
  { id: 'largest', scale: 1.5 },
] as const;
export type TextSizeId = (typeof TEXT_SIZES)[number]['id'];

/** The id of the main brand among the themes (every other theme id is a brand/variants/<name>.ts file name). */
export const DEFAULT_THEME = 'default';

/** Everything a person can personalise. Every field always has a value (DEFAULT_PERSONALIZATION fills gaps). */
export interface Personalization {
  /** `default` or a selectable variant's name (`brand.personalization.themes`). */
  readonly theme: string;
  readonly motion: MotionChoice;
  readonly contrast: ContrastChoice;
  readonly textSize: TextSizeId;
  readonly font: FontChoice;
  readonly underlineLinks: boolean;
  readonly focusEmphasis: boolean;
  readonly namingStyle: NamingStyleChoice;
}

export const DEFAULT_PERSONALIZATION: Personalization = {
  theme: DEFAULT_THEME,
  motion: 'system',
  contrast: 'system',
  textSize: 'default',
  font: 'brand',
  underlineLinks: false,
  focusEmphasis: false,
  namingStyle: 'default',
};

/**
 * The minimum contrast of each rule of the brand's contrast policy (tools/vite-plugin-brand/contrast.ts) that the
 * DERIVED high-contrast set must meet: WCAG AAA for text (1.4.6, 7:1) and 4.5:1 for indicators, selected states
 * and chart marks, where the brand's own bar is 3:1. The derivation pushes inks and fills apart until every pair
 * meets it, and the build fails when it cannot (tests/node/personalize-tokens.test.ts runs it for every theme).
 */
export const HIGH_CONTRAST_BAR = {
  text: 7,
  'status-text': 7,
  'text-on-fill': 7,
  syntax: 7,
  indicator: 4.5,
  selected: 4.5,
  chart: 4.5,
} as const;

/** Focus emphasis: the ring's width and offset are multiplied by this (a 2px ring becomes 4px). */
export const FOCUS_EMPHASIS_SCALE = 2;

/** Root attributes theme-boot and the runtime controller set (the table above). */
export const PERSONALIZE_ATTRIBUTES = {
  motion: 'data-reduced-motion',
  contrast: 'data-high-contrast',
  textSize: 'data-text-size',
  font: 'data-font',
  underlineLinks: 'data-underline-links',
  focusEmphasis: 'data-focus-emphasis',
  theme: 'data-brand-theme',
} as const;

/**
 * An element attribute that renders its subtree in one theme's tokens whatever the page's theme (the theme cards'
 * previews): `<div data-theme-scope="dusk">`. Pair it with a colour scheme (SchemeScope) for light and dark.
 */
export const THEME_SCOPE_ATTRIBUTE = 'data-theme-scope';

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);

/**
 * A stored or received record as a full Personalization: unknown fields are dropped, invalid ones take their default,
 * and a theme not in `themes` falls back to the main brand. Never throws.
 */
export function normalizePersonalization(value: unknown, themes: readonly string[]): Personalization {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const base = DEFAULT_PERSONALIZATION;
  const textSizes = TEXT_SIZES.map((step) => step.id);
  return {
    theme: typeof record['theme'] === 'string' && themes.includes(record['theme']) ? record['theme'] : base.theme,
    motion: isOneOf(MOTION_CHOICES, record['motion']) ? record['motion'] : base.motion,
    contrast: isOneOf(CONTRAST_CHOICES, record['contrast']) ? record['contrast'] : base.contrast,
    textSize: isOneOf(textSizes, record['textSize']) ? record['textSize'] : base.textSize,
    font: isOneOf(FONT_CHOICES, record['font']) ? record['font'] : base.font,
    underlineLinks: typeof record['underlineLinks'] === 'boolean' ? record['underlineLinks'] : base.underlineLinks,
    focusEmphasis: typeof record['focusEmphasis'] === 'boolean' ? record['focusEmphasis'] : base.focusEmphasis,
    namingStyle: isOneOf(NAMING_STYLE_CHOICES, record['namingStyle']) ? record['namingStyle'] : base.namingStyle,
  };
}
