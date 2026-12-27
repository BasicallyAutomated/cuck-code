/**
 * Shape of brand/brand.config.ts. Plain data only — no logic, no environment APIs.
 * Validated at build/sync time by brand.schema.ts (zod + WCAG contrast); never validated in the
 * app bundle (zod stays off the main-thread bundle).
 */
import type { ChartSeries } from './chart-series.ts';
import type { SyntaxScope } from './syntax-scopes.ts';

/** A color pair for the two schemes. Values must be strict CSS colors (hex/rgb/hsl/oklch). */
export interface SchemeColor {
  readonly light: string;
  readonly dark: string;
}

/** Semantic color roles. Components may only use these (via generated CSS custom properties). */
export interface BrandColors {
  /** App background behind everything. Also the native window background (both schemes). */
  readonly bg: SchemeColor;
  readonly surface: SchemeColor;
  readonly surfaceRaised: SchemeColor;
  readonly surfaceSunken: SchemeColor;
  readonly border: SchemeColor;
  readonly borderStrong: SchemeColor;
  readonly fg: SchemeColor;
  readonly fgMuted: SchemeColor;
  readonly fgSubtle: SchemeColor;
  readonly accent: SchemeColor;
  readonly accentFg: SchemeColor;
  readonly accentSubtle: SchemeColor;
  readonly danger: SchemeColor;
  readonly dangerFg: SchemeColor;
  readonly dangerSubtle: SchemeColor;
  readonly success: SchemeColor;
  readonly successSubtle: SchemeColor;
  readonly warning: SchemeColor;
  readonly warningSubtle: SchemeColor;
  readonly focusRing: SchemeColor;
  readonly selection: SchemeColor;
  readonly overlay: SchemeColor;
  readonly scrollbarThumb: SchemeColor;
  readonly scrollbarThumbHover: SchemeColor;
  readonly scrollbarTrack: SchemeColor;
  readonly messageUser: SchemeColor;
  readonly messageUserFg: SchemeColor;
  readonly messageAssistant: SchemeColor;
  readonly codeBg: SchemeColor;
  readonly codeFg: SchemeColor;
  /**
   * The brand's thread: the one accent detail of each brand glyph, the mark's iris (the watcher's pupil), the
   * wordmark's second word, the spot illustrations' iris and the voice mode's waves. A user must see it, so it holds
   * 3:1 against every surface (brand:check, rule `indicator`); it is never body text.
   */
  readonly motif: SchemeColor;
  /**
   * Code colours, one per scope (brand/syntax-scopes.ts). A scope may name a role instead of a pair
   * (`keyword: 'accent'`): it then IS that role's pair, so it follows the role through a rebrand or a variant.
   */
  readonly syntax: Readonly<Record<SyntaxScope, SchemeColorOrRole>>;
  /**
   * Data-visualisation series, in order (brand/chart-series.ts): the n-th line, bar group or donut slice of a
   * chart takes slot n. Each is a graphical object a user must tell apart, so each needs 3:1 against the
   * surfaces charts sit on (WCAG 1.4.11); keep neighbours apart in hue and lightness. A slot may name a role
   * (`'1': 'accent'`), like a syntax scope.
   */
  readonly chart: Readonly<Record<ChartSeries, SchemeColorOrRole>>;
}

export type ColorRole = Exclude<keyof BrandColors, 'syntax' | 'chart'>;

/**
 * A syntax scope's or chart slot's colour: its own pair, or the name of a role whose pair it echoes (`'accent'`).
 * Resolve it with `schemeColorOf` (brand/color-refs.ts); never read `.light`/`.dark` off it directly.
 */
export type SchemeColorOrRole = SchemeColor | ColorRole;

/** How derived interaction shades are computed per scheme (precomputed by the generator). */
export interface DerivedShadeRecipe {
  /** Percentage of `fg` mixed into a base color for hover. */
  readonly hoverMix: number;
  /** Percentage of `fg` mixed into a base color for active/pressed. */
  readonly activeMix: number;
}

export type FontSource =
  | {
      readonly kind: 'fontsource';
      readonly package: string;
      /**
       * CSS file(s) inside the package, imported in order: `index.css`, or several to add faces, e.g. the
       * optical-size axis plus its italics (`['opsz.css', 'opsz-italic.css']`). Each must declare `family`.
       */
      readonly entry: string | readonly string[];
    }
  | {
      readonly kind: 'local';
      /** Paths relative to brand/assets/fonts/. */
      readonly files: readonly {
        readonly file: string;
        readonly weight: string;
        readonly style: 'normal' | 'italic';
      }[];
    }
  | { readonly kind: 'system' };

export interface FontRole {
  /** The exact CSS family name the source declares (checked against the package CSS by brand:check). */
  readonly family: string;
  /** System fallback stack (per-OS faces), appended after the family. */
  readonly fallback: readonly string[];
  readonly source: FontSource;
}

export interface TypeStep {
  readonly size: string;
  readonly lineHeight: string;
}

export type TypeScaleStep = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl';

export interface BrandTypography {
  /**
   * `sans`: body and UI text. `mono`: code. `display`: headings and titles (every h1–h6, the empty-state
   * title); give it the sans role's values for a single-family brand.
   */
  readonly fonts: { readonly sans: FontRole; readonly mono: FontRole; readonly display: FontRole };
  readonly scale: Readonly<Record<TypeScaleStep, TypeStep>>;
  readonly weight: {
    readonly regular: number;
    readonly medium: number;
    readonly semibold: number;
    readonly bold: number;
    /** The wordmark's weight (`--font-weight-heavy`). Optional: without it the wordmark is set in `bold`. */
    readonly heavy?: number;
  };
  /**
   * Tracking: `normal` is body text (inherited by controls) and small headings, `tight` is display headings (xl and
   * up), `wide` is uppercase labels (the conversation list's group labels).
   */
  readonly letterSpacing: { readonly tight: string; readonly normal: string; readonly wide: string };
}

export type SpaceStep = '0' | '0.5' | '1' | '1.5' | '2' | '3' | '4' | '5' | '6' | '8' | '10' | '12' | '16';
export type RadiusStep = 'none' | 'sm' | 'md' | 'lg' | 'xl' | 'full';
/**
 * What a corner belongs to, so buttons, fields, panels and pills can be retuned independently:
 *  - `inline`: small marks inside text and controls (keycaps, inline code, checkboxes, tooltips, link focus);
 *  - `control`: buttons, icon buttons, segmented controls, menu items, navigation items;
 *  - `field`: text fields, text areas and selects;
 *  - `container`: blocks inside content (cards, code blocks, tables, settings sections, skeleton blocks);
 *  - `message`: the user's message bubble;
 *  - `overlay`: small floating surfaces (menus, popovers, toasts);
 *  - `panel`: large surfaces (the floating shell panels, dialogs, drawers);
 *  - `pill`: fully rounded elements (badges, chips, the round composer action, pill selections).
 * Circles that are geometry rather than style (avatars, spinners, switch tracks) keep `--radius-full`.
 */
export type RadiusRole = 'inline' | 'control' | 'field' | 'container' | 'message' | 'overlay' | 'panel' | 'pill';
export type ShadowStep = 'sm' | 'md' | 'lg';
export type DurationStep = 'fast' | 'base' | 'slow';
export type EasingStep = 'standard' | 'emphasized' | 'exit' | 'glide';
export type ZLayer = 'sticky' | 'drawer' | 'overlay' | 'popover' | 'toast' | 'tooltip';
export type IconSize = 'sm' | 'md' | 'lg';
/**
 * Which family draws the icons: `brand` = the custom brand glyphs (packages/ui/src/Icon/glyphs) where a name has one, the base
 * set (lucide) for the rest; `base` = the base set for every name (a rebrand that does not want this brand's art).
 */
export type IconGlyphFamily = 'brand' | 'base';

export interface BrandLayout {
  readonly navRailWidth: string;
  readonly sidebarWidth: string;
  readonly contentMaxWidth: string;
  readonly headerHeight: string;
  readonly bottomTabsHeight: string;
  readonly composerMaxHeight: string;
  /** Constant height of the history loader at the top of the thread (never changes → no jumps). */
  readonly historyLoaderHeight: string;
  /** Minimum rendered message row height in px; drives page sizing ("last screenful") and DOM bounds. */
  readonly minRowEstimatePx: number;
  /** Minimum interactive target size (WCAG 2.5.8 / mobile). */
  readonly touchTarget: string;
  /**
   * The strip of `surfaceSunken` "sky" around and between the floating shell panels (sidebar, main; the nav
   * rail sits on the sky itself) on medium and expanded layouts; the compact layout is full-bleed.
   */
  readonly panelGap: string;
}

export interface BrandConfig {
  readonly app: {
    /** Display name everywhere (title, window, installers). Printable, ≤ 64 chars; warn > 15 (macOS). */
    readonly name: string;
    /** Reverse-DNS, ≥ 3 lowercase segments, never ending in `.app` (Flatpak/Android/macOS safe). */
    readonly identifier: string;
    readonly publisher: string;
    readonly copyright: string;
    /** Tauri bundle category (e.g. 'Productivity'). */
    readonly category: string;
    readonly description: { readonly short: string; readonly long: string };
    readonly homepage: string;
    /** BCP-47 tag for <html lang> and date/number formatting. */
    readonly locale: string;
    /**
     * Who the legal documents speak for (legal/*.md: `{legalEntity}`, `{contactEmail}`; capability
     * `privacy.legalPages`): the company's registered name and the address for privacy requests. Default: the
     * publisher, and no address.
     */
    readonly legal?: { readonly entity: string; readonly contactEmail: string };
    /**
     * The command-line tool's names: `command` is what people type (the bin, the config folder `.<command>`, the
     * `<COMMAND>_*` environment variables) and `package` is its npm package name (scoped or not). Default: both are
     * the slug of `name`. `projectFolder` is the dot-folder every project keeps its plans, knowledge, lane trees and
     * sync bundles in; default `.<command>` (`projectFolderOf` in brand/derive.ts), so a rebrand renames it.
     */
    readonly cli?: { readonly command: string; readonly package: string; readonly projectFolder?: string };
    readonly windows: {
      /** WiX upgrade code — generate a fresh UUID per brand and never change it after release. */
      readonly upgradeCode: string;
    };
  };
  /**
   * Optional art overrides (paths relative to brand/assets/). Defaults are generated from colors.
   *  - `iconSvg`: the app icon (OS icons, favicon, web manifest): one image for both schemes.
   *  - `logoSvg`: the in-app mark (BrandMark) on light surfaces, and on dark ones too unless `logoDarkSvg` is set.
   *  - `logoDarkSvg`: the in-app mark on dark surfaces (the generated logo has a dark variant built in).
   */
  readonly assets: { readonly iconSvg?: string; readonly logoSvg?: string; readonly logoDarkSvg?: string };
  /** How the wordmark is set (BrandWordmark). Optional: without it, `eyeO` is `'large'`. */
  readonly wordmark?: BrandWordmark;
  /**
   * The command line's own tones (BrandTerminal). Optional: without it the CLI paints the app's colour roles (the dark
   * value on a dark terminal, the light one on a light terminal, the dark one when it cannot tell, with no tints).
   */
  readonly terminal?: BrandTerminal;
  readonly color: BrandColors;
  readonly derive: DerivedShadeRecipe;
  readonly typography: BrandTypography;
  readonly space: Readonly<Record<SpaceStep, string>>;
  readonly radius: Readonly<Record<RadiusStep, string>>;
  /** Each corner role → a step of `radius` (`--radius-<role>` aliases `--radius-<step>`). See RadiusRole. */
  readonly radiusRoles: Readonly<Record<RadiusRole, RadiusStep>>;
  readonly shadow: Readonly<Record<ShadowStep, SchemeColor>>;
  readonly motion: {
    readonly duration: Readonly<Record<DurationStep, string>>;
    /**
     * `standard` for most transitions, `emphasized` for dialogs and drawers entering, `exit` for any popup leaving,
     * `glide` for things that arrive and settle (a new message gliding in, the streaming swell). `glide` may
     * overshoot (a cubic-bezier y above 1).
     */
    readonly easing: Readonly<Record<EasingStep, string>>;
    /** Periods of endless decorative loops (`--loop-*`). */
    readonly loop: {
      /** One cycle of a decorative motion loop (the streaming swell). Zeroed under prefers-reduced-motion. */
      readonly drift: string;
      /**
       * One cycle of the opacity-only pulse that replaces motion loops under prefers-reduced-motion. NOT zeroed
       * there, so it must only ever animate opacity.
       */
      readonly breath: string;
    };
  };
  /** Stacking layers, low to high. In-flow content takes no layer: it stacks by document order. */
  readonly zIndex: Readonly<Record<ZLayer, number>>;
  readonly icon: {
    readonly size: Readonly<Record<IconSize, string>>;
    readonly strokeWidth: number;
    readonly glyphs: IconGlyphFamily;
  };
  readonly focusRing: { readonly width: string; readonly offset: string };
  readonly scrollbar: {
    /**
     * Scrollbar thickness, for engines without `scrollbar-color` under the 'webkit-pseudo' strategy only
     * (`::-webkit-scrollbar`). Engines with it (Chromium 121+, Firefox, Safari 26.2+, WebKitGTK 2.52.3+) draw
     * their own `scrollbar-width: thin` bar, whose thickness CSS cannot set.
     */
    readonly size: string;
    /**
     * Engines without `scrollbar-color` (WebKitGTK < 2.52.3, Safari < 26.2):
     *  'webkit-pseudo' = brand-colored classic scrollbars; 'native' = untinted OS overlay scrollbars.
     */
    readonly legacyStrategy: 'webkit-pseudo' | 'native';
  };
  readonly layout: BrandLayout;
  /** Layout breakpoints in CSS px (min-width). Below `medium` = compact. */
  readonly breakpoints: { readonly medium: number; readonly expanded: number };
  /**
   * What people may change about the look for themselves (capability group `personalize`;
   * docs/recipes/add-a-user-selectable-theme.md, docs/recipes/accessibility-settings.md). Optional: without it the
   * app offers the main brand only and no reading font.
   */
  readonly personalization?: BrandPersonalization;
}

/**
 * Where the mark stands in for the O of the wordmark's second word (Cuck C◉DE):
 *  - `large`: only on large appearances (the boot splash, the welcome screen, About), where the eye reads as an O;
 *  - `always`: on every wordmark, the small header lockups too;
 *  - `never`: the wordmark is always plain letters.
 */
export type WordmarkEyeO = 'large' | 'always' | 'never';

export interface BrandWordmark {
  /** Default `'large'` (`wordmarkEyeOOf` in brand/derive.ts). */
  readonly eyeO?: WordmarkEyeO;
}

export interface BrandPersonalization {
  /**
   * Design variants people may pick in Settings › Appearance, besides the main brand: file names in
   * brand/variants/ (`'dusk'` is brand/variants/dusk.ts), in card order. Each must pass `pnpm brand:check`. A theme
   * changes colour, shadows, corners, the focus ring, icon stroke and motion speed; type, spacing, layout and art
   * stay the main brand's (they are not swapped at run time).
   */
  readonly themes?: readonly string[];
  /**
   * The reading font of Settings › Accessibility (a typeface designed for legibility, offered to people with
   * dyslexia or low vision). It replaces `sans` and `display` while chosen, and loads only then. Must be an
   * OFL/permissive font (docs/licensing.md).
   */
  readonly readingFont?: FontRole;
  /**
   * The naming style people get until they choose one in Settings › Appearance (A1.14; brand/vocabulary.ts holds
   * both styles' words): `cuck` (the joke, the default when unset) or `standard` (plain wording for work use).
   */
  readonly namingStyle?: 'cuck' | 'standard';
}

/** Identity helper: gives brand.config.ts full typing without pulling validation into the app bundle. */
export function defineBrand<const T extends BrandConfig>(config: T): T {
  return config;
}

/**
 * One terminal background's tones (packages/cli/src/terminal/colors.ts). A terminal draws on its own background, so
 * these are chosen for that background, not for the app's surfaces: an app surface painted on a terminal reads as a
 * block. Hex or rgb() colours (the CLI reads the RGB; alpha is ignored).
 */
export interface TerminalTones {
  /** The one accent: the mark's iris and the permission thread. Never body text. */
  readonly accent: string;
  /** Secondary text: verbs, labels, the header's facts, placeholders. */
  readonly muted: string;
  /** Decoration only (a diff's gutter). Optional: without it the terminal's own dim attribute is used. */
  readonly faint?: string;
  readonly success: string;
  readonly danger: string;
  readonly warning: string;
  /**
   * Background fills (24-bit and 256-colour terminals only; the diff fills at 24-bit only). Optional: without them
   * nothing is filled and panels fall back to a left bar. The `unknown` background never has them.
   */
  readonly tints?: TerminalTints;
}

export interface TerminalTints {
  /** An edit's diff rows that did not change, and other filled panels. */
  readonly panel: string;
  /** The prompt bar. */
  readonly input: string;
  /** The status bar. */
  readonly status: string;
  /** The permission question (neutral: the accent thread down its left edge carries the urgency). */
  readonly ask: string;
  /** An added diff line. */
  readonly diffAdd: string;
  /** A removed diff line. */
  readonly diffDel: string;
}

/**
 * The CLI's tones by terminal background: `dark` and `light` once the background is known (the `theme` setting, the
 * terminal's answer to an OSC 11 query, else `COLORFGBG`), `unknown` (mid tones that read on either, and no fills)
 * when it is not.
 */
export interface BrandTerminal {
  readonly dark: TerminalTones;
  readonly light: TerminalTones;
  readonly unknown: Omit<TerminalTones, 'tints'>;
}
