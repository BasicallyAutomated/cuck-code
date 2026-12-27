/**
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 *  THE BRAND FILE — the only file you edit to rebrand the app.
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 *  Everything user-visible that identifies the product is derived from this file: window titles,
 *  installers and package names, icons (generated from `color.accent` unless `assets.iconSvg` is set),
 *  colors (light + dark), typography, spacing, motion, layout and breakpoints.
 *
 *  After editing:  pnpm brand:sync   (regenerates Tauri config, icons, Linux packaging files)
 *                  pnpm brand:check  (fails on drift, low contrast, or leftover old-brand strings)
 *  See docs/rebranding.md — especially the "sticky identity" list (identifier, upgradeCode) that
 *  must never change after a release.
 *
 *  Rules: plain data only, erasable TypeScript (Node runs this file directly), relative `.ts` imports.
 */
import { defineBrand } from './types.ts';

export const brand = defineBrand({
  app: {
    name: 'Cuck Code',
    identifier: 'app.cuckcode.desktop',
    publisher: 'The Cuck Code authors',
    copyright: 'Copyright © 2026 The Cuck Code authors',
    category: 'DeveloperTool',
    description: {
      short: 'An open-source coding harness: watch AI write your code.',
      long:
        'An open-source coding harness. Agents write, run and test your code in your own folder or a sandbox ' +
        'while you watch, on the desktop, in the browser and in the terminal.',
    },
    // The project's public home: the site, its download page (`<homepage>/download`, the desktop app's "Update
    // required" screen opens it when its updater cannot help) and the docs.
    homepage: 'https://cuckcode.dev',
    locale: 'en',
    // The legal documents' entity and privacy contact (legal/*.md). A deployment replaces both with its operator's.
    legal: { entity: 'The Cuck Code authors', contactEmail: 'privacy@cuckcode.invalid' },
    // The command people type is `cuck`; the npm package sits in the project's scope. Every project keeps ONE folder
    // of the app's (L.14, the A1.14 decision): its rules and written tools AND its plans, knowledge, lanes and
    // scratch, named after the product as the app folder is (`appFolderOf`), not after the command.
    cli: { command: 'cuck', package: '@cuckcode/cli', projectFolder: '.cuckcode' },
    windows: {
      // Regenerate per brand (any v4 UUID) and never change it after the first release.
      upgradeCode: '6dc21420-b7b1-4c4a-bb9c-9fc203432e26',
    },
  },

  // Art (relative to brand/assets/): the tag eye, an eye whose corners are the code tag's < and > around a red iris
  // (the faint lids were dropped 2026-11-20, owner). The in-app logo is one ink baked per scheme (the eye in `fg`, the
  // iris in the red thread); the app icon is one image for both schemes (the eye in white on a near-black tile, the
  // iris in the night red).
  assets: { iconSvg: 'icon.svg', logoSvg: 'logo.svg', logoDarkSvg: 'logo-dark.svg' },

  // How the wordmark ('Cuck' + 'CODE', CODE in the red thread) is set: on large appearances (the boot splash, the
  // welcome screen, About) the eye stands in for the O of CODE.
  wordmark: { eyeO: 'large' },

  // The command line's tones, chosen for a terminal's own background (an app surface painted there reads as a block).
  // Red is the only colour accent, as in the app: the mark's iris, the permission thread and removals. `unknown` is
  // the mid-tone set for a terminal that does not say what its background is: it reads on black and on white (the
  // accent 3.6:1 and 4.6:1), and nothing is filled.
  terminal: {
    dark: {
      accent: '#F0646A',
      muted: '#A3A3A3',
      faint: '#525252',
      success: '#34D399',
      danger: '#F87171',
      warning: '#FBBF24',
      tints: {
        panel: '#1A1A1A',
        input: '#1A1A1A',
        status: '#141414',
        ask: '#1A1A1A',
        diffAdd: '#102A1E',
        diffDel: '#2E1416',
      },
    },
    light: {
      accent: '#BA1A20',
      muted: '#575E6C',
      faint: '#C9CDD3',
      success: '#047857',
      danger: '#C81E1E',
      warning: '#A64E06',
      tints: {
        panel: '#F3F4F6',
        input: '#F3F4F6',
        status: '#F3F4F6',
        ask: '#F3F4F6',
        diffAdd: '#E6F4EC',
        diffDel: '#FCE8E8',
      },
    },
    unknown: { accent: '#D9363C', muted: '#808080', success: '#2E9E6B', danger: '#D9534F', warning: '#B07812' },
  },

  // AutoHUB's sibling (the Architectural Editorial): cool white and grey tonal layers by day, near-black layers by
  // night, near-black (night: near-white) primaries. Red is the THREAD only: active navigation, the mark's iris, the
  // CODE of the wordmark, the permission thread, and destructive actions (`danger`). Nothing else is red, and
  // nothing draws a 1px line: `border` is the sunken tone, `borderStrong` the hub's control edge for form controls.
  color: {
    bg: { light: '#F3F4F6', dark: '#0F0F0F' },
    surface: { light: '#FFFFFF', dark: '#171717' },
    surfaceRaised: { light: '#F9FAFB', dark: '#1E1E1E' },
    surfaceSunken: { light: '#E5E7EB', dark: '#0A0A0A' },
    border: { light: '#E5E7EB', dark: '#0A0A0A' },
    borderStrong: { light: '#767C8A', dark: '#858B97' },
    // Three ink steps: fg, then fgMuted between it and the muted ink, then fgSubtle (the hub's muted grey).
    fg: { light: '#111827', dark: '#F5F5F5' },
    fgMuted: { light: '#374151', dark: '#D4D4D4' },
    fgSubtle: { light: '#575E6C', dark: '#A3A3A3' },
    accent: { light: '#111827', dark: '#F5F5F5' },
    accentFg: { light: '#FFFFFF', dark: '#0F0F0F' },
    accentSubtle: { light: '#E9EBEF', dark: '#262626' },
    danger: { light: '#BA1A20', dark: '#F87171' },
    dangerFg: { light: '#FFFFFF', dark: '#0F0F0F' },
    dangerSubtle: { light: '#FCE8E8', dark: '#2E1416' },
    success: { light: '#036C4F', dark: '#34D399' },
    successSubtle: { light: '#E6F4EC', dark: '#102A1E' },
    warning: { light: '#9A4805', dark: '#FBBF24' },
    warningSubtle: { light: '#FDF1E2', dark: '#2A2110' },
    focusRing: { light: '#2563EB', dark: '#60A5FA' },
    // The hub's link blue as a tint: selection reads as selection, never as the thread.
    selection: { light: '#DBE6FD', dark: '#1E3A5F' },
    overlay: { light: 'rgb(17 24 39 / 0.4)', dark: 'rgb(0 0 0 / 0.64)' },
    scrollbarThumb: { light: '#C9CDD3', dark: '#3A3A3A' },
    scrollbarThumbHover: { light: '#9CA3AF', dark: '#525252' },
    scrollbarTrack: { light: 'transparent', dark: 'transparent' },
    // The user's message is a tonal grey card, the assistant's sits on the page.
    messageUser: { light: '#E9EBEF', dark: '#262626' },
    messageUserFg: { light: '#111827', dark: '#F5F5F5' },
    messageAssistant: { light: '#F3F4F6', dark: '#0F0F0F' },
    codeBg: { light: '#F3F4F6', dark: '#0A0A0A' },
    codeFg: { light: '#111827', dark: '#E5E5E5' },
    // Decorative line art draws in the thread.
    motif: { light: '#BA1A20', dark: '#F87171' },
    // Calm and cool: keywords and sections in the ink (an echo: they follow `accent`), link-blue functions, violet
    // types, green strings, burnt-orange literals, grey comments. No red except deletions.
    syntax: {
      keyword: 'accent',
      builtIn: { light: '#5B3FA0', dark: '#C4B5FD' },
      type: { light: '#5B3FA0', dark: '#C4B5FD' },
      literal: { light: '#9A3412', dark: '#FDBA74' },
      number: { light: '#9A3412', dark: '#FDBA74' },
      string: { light: '#166534', dark: '#86EFAC' },
      regexp: { light: '#166534', dark: '#86EFAC' },
      symbol: { light: '#9A3412', dark: '#FDBA74' },
      function: { light: '#1D4ED8', dark: '#93C5FD' },
      title: { light: '#1D4ED8', dark: '#93C5FD' },
      params: { light: '#111827', dark: '#E5E5E5' },
      variable: { light: '#374151', dark: '#D4D4D4' },
      attr: { light: '#1E40AF', dark: '#A5B4FC' },
      property: { light: '#1E40AF', dark: '#A5B4FC' },
      tag: { light: '#5B3FA0', dark: '#C4B5FD' },
      selector: { light: '#9A3412', dark: '#FDBA74' },
      comment: { light: '#575E6C', dark: '#A3A3A3' },
      meta: { light: '#575E6C', dark: '#A3A3A3' },
      punctuation: { light: '#4B5563', dark: '#A3A3A3' },
      operator: { light: '#4B5563', dark: '#A3A3A3' },
      addition: { light: '#036C4F', dark: '#34D399' },
      deletion: { light: '#BA1A20', dark: '#F87171' },
      section: 'accent',
      link: { light: '#1D4ED8', dark: '#93C5FD' },
    },
    // Charts: the ink first (an echo: it follows `accent`), then link blue, green, amber, violet and cyan. Never the
    // thread red, so a series never reads as an alarm.
    chart: {
      '1': 'accent',
      '2': { light: '#1D4ED8', dark: '#93C5FD' },
      '3': { light: '#036C4F', dark: '#34D399' },
      '4': { light: '#9A4805', dark: '#FBBF24' },
      '5': { light: '#6D4FC2', dark: '#C4B5FD' },
      '6': { light: '#0E7490', dark: '#67E8F9' },
    },
  },

  // Gentle shades: the sunken well is already the hub's border grey, so hover and press darken it only a little.
  derive: { hoverMix: 3, activeMix: 5 },

  typography: {
    // One family, as in AutoHUB: Manrope for body, UI and titles, Red Hat Mono for code.
    fonts: {
      sans: {
        family: 'Manrope Variable',
        fallback: [
          'system-ui',
          '-apple-system',
          'Segoe UI Variable Text',
          'Segoe UI',
          'Roboto',
          'Noto Sans',
          'Ubuntu',
          'Cantarell',
          'Arimo',
          'Liberation Sans',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
          'Apple Color Emoji',
          'Segoe UI Emoji',
          'Noto Color Emoji',
        ],
        source: { kind: 'fontsource', package: '@fontsource-variable/manrope', entry: 'index.css' },
      },
      mono: {
        family: 'Red Hat Mono Variable',
        fallback: [
          'ui-monospace',
          'SF Mono',
          'Cascadia Code',
          'Cascadia Mono',
          'Menlo',
          'Consolas',
          'DejaVu Sans Mono',
          'Liberation Mono',
          'monospace',
        ],
        source: { kind: 'fontsource', package: '@fontsource-variable/red-hat-mono', entry: 'index.css' },
      },
      // The sans role's values: a single-family brand.
      display: {
        family: 'Manrope Variable',
        fallback: [
          'system-ui',
          '-apple-system',
          'Segoe UI Variable Text',
          'Segoe UI',
          'Roboto',
          'Noto Sans',
          'Ubuntu',
          'Cantarell',
          'Arimo',
          'Liberation Sans',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
          'Apple Color Emoji',
          'Segoe UI Emoji',
          'Noto Color Emoji',
        ],
        source: { kind: 'fontsource', package: '@fontsource-variable/manrope', entry: 'index.css' },
      },
    },
    scale: {
      xs: { size: '0.75rem', lineHeight: '1.125rem' },
      sm: { size: '0.8125rem', lineHeight: '1.25rem' },
      // Body: 14px on 22px, AutoHUB's density.
      md: { size: '0.875rem', lineHeight: '1.375rem' },
      lg: { size: '1.0625rem', lineHeight: '1.625rem' },
      xl: { size: '1.25rem', lineHeight: '1.75rem' },
      '2xl': { size: '1.5rem', lineHeight: '2rem' },
      '3xl': { size: '1.875rem', lineHeight: '2.375rem' },
    },
    // `heavy` sets the wordmark (Manrope 800, as AutoHUB's).
    weight: { regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800 },
    // `wide` is the tracked-caps label (the hub's table headers run at 0.3em on 10px; labels here are larger).
    letterSpacing: { tight: '-0.01em', normal: '0', wide: '0.2em' },
  },

  space: {
    '0': '0',
    '0.5': '0.125rem',
    '1': '0.25rem',
    '1.5': '0.375rem',
    '2': '0.5rem',
    '3': '0.75rem',
    '4': '1rem',
    '5': '1.25rem',
    '6': '1.5rem',
    '8': '2rem',
    '10': '2.5rem',
    '12': '3rem',
    '16': '4rem',
  },

  radius: { none: '0', sm: '4px', md: '4px', lg: '4px', xl: '4px', full: '9999px' },
  // Squared, never soft: 4px on every corner (marks, controls, fields, cards, messages, menus, panels). Only pills
  // (badges, chips, toggles) are fully round, and avatars and switch tracks keep --radius-full as geometry.
  radiusRoles: {
    inline: 'sm',
    control: 'sm',
    field: 'sm',
    container: 'sm',
    message: 'sm',
    overlay: 'sm',
    panel: 'sm',
    pill: 'full',
  },

  // Tonal layers carry the structure, and one short contact shadow lifts what floats: the same 3px everywhere, a
  // touch darker on raised cards; floating panels add one soft lift so a dialog separates from the page.
  shadow: {
    sm: {
      light: '0 1px 3px rgb(17 24 39 / 0.08)',
      dark: '0 1px 3px rgb(0 0 0 / 0.5)',
    },
    md: {
      light: '0 1px 3px rgb(17 24 39 / 0.1)',
      dark: '0 1px 3px rgb(0 0 0 / 0.5)',
    },
    lg: {
      light: '0 1px 3px rgb(17 24 39 / 0.1), 0 12px 32px -12px rgb(17 24 39 / 0.18)',
      dark: '0 1px 3px rgb(0 0 0 / 0.5), 0 12px 32px -12px rgb(0 0 0 / 0.6)',
    },
  },

  // Quick and exact: standard easing everywhere, no overshoot. `glide` is the standard curve (things arrive and
  // stop, they never bounce), and the brand draws no decorative loop; the loop periods remain only for the mascot
  // scenes' timelines until those are retired.
  motion: {
    duration: { fast: '120ms', base: '180ms', slow: '280ms' },
    easing: {
      standard: 'cubic-bezier(0.2, 0, 0, 1)',
      emphasized: 'cubic-bezier(0.3, 0, 0, 1)',
      exit: 'cubic-bezier(0.3, 0, 1, 1)',
      glide: 'cubic-bezier(0.2, 0, 0, 1)',
    },
    loop: { drift: '2.8s', breath: '5.5s' },
  },

  zIndex: { sticky: 10, drawer: 100, overlay: 200, popover: 300, toast: 400, tooltip: 500 },

  // 2px line icons on a 24 grid, straight lines and squared corners (round caps, which the icon grammar requires),
  // drawn with the same pen as the logo. `glyphs: 'brand'` draws the brand's own glyphs where a name has one; 'base'
  // switches every icon to the base set in one line.
  icon: { size: { sm: '1rem', md: '1.25rem', lg: '1.5rem' }, strokeWidth: 2, glyphs: 'brand' },

  focusRing: { width: '2px', offset: '2px' },

  scrollbar: { size: '10px', legacyStrategy: 'webkit-pseudo' },

  layout: {
    navRailWidth: '4.5rem',
    sidebarWidth: '18rem',
    contentMaxWidth: '48rem',
    headerHeight: '3.5rem',
    bottomTabsHeight: '4rem',
    composerMaxHeight: '16rem',
    historyLoaderHeight: '3rem',
    minRowEstimatePx: 48,
    touchTarget: '2.75rem',
    panelGap: '0.75rem',
  },

  breakpoints: { medium: 600, expanded: 1024 },

  // What people may change for themselves: two of the saved variants as themes (Settings › Appearance), and a
  // typeface drawn for legibility as the reading font (Settings › Accessibility; loaded only when chosen).
  personalization: {
    themes: ['dusk', 'high-contrast'],
    // The naming style until a person picks one (brand/vocabulary.ts): the joke is on by default.
    namingStyle: 'cuck',
    readingFont: {
      family: 'Atkinson Hyperlegible Next Variable',
      fallback: ['system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      source: { kind: 'fontsource', package: '@fontsource-variable/atkinson-hyperlegible-next', entry: 'index.css' },
    },
  },
});

export type Brand = typeof brand;
