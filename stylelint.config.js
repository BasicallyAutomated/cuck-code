/**
 * Stylelint 17 — CSS can express brand decisions only through the generated brand tokens.
 *
 * The token stylesheet (virtual:brand-tokens.css, emitted by tools/vite-plugin-brand) is the only place raw
 * colors, fonts, type scale, spacing, radii, shadows, durations, easings and depths exist, and the only place
 * the cascade-layer order is declared; it never touches disk, so it is never linted here. Everything under src/
 * is checked by:
 *  - declaration-strict-value: design-bearing properties (tools/stylelint-plugin-local/strict-values.ts) take
 *    var(--token) or a neutral keyword (local/shorthand-tokens covers the shorthands it cannot see into);
 *  - local/known-token + local/token-math: those vars exist, and nothing raw reaches a design-bearing property
 *    through calc(), var() fallbacks or component-private --_x properties;
 *  - raw color bans (hex, named, color functions) everywhere, custom properties included, and a px ban.
 *    Sizing and transforms are layout geometry, not brand decisions: they may use rem/ch/%/fr/viewport units
 *    directly (brand-owned layout sizes are --layout-* tokens);
 *  - local/layer-by-path (+ no !important, which would invert the layer order), local/scrollbar-gate,
 *    local/logical-css, local/media-no-literal-length;
 *  - feature/app module restrictions (layout of their own elements only; no restyling of the UI library);
 *  - stylelint-no-unsupported-browser-features against the engine floor (config/targets.ts).
 * Suppressions need a scope and a `-- reason`; the token, layer and raw-value rules cannot be disabled at all
 * (reportDisables). Nothing under src/ is ignored.
 *
 * Programmatic callers must pass this file explicitly (configFile): Stylelint otherwise resolves configuration
 * from each linted file's directory upwards, so a nested config would replace this one for its subtree.
 *
 * The local plugin is TypeScript loaded through Node's native type stripping (no build step, no jiti).
 */
import { BROWSERSLIST } from './config/targets.ts';
import localPlugins from './tools/stylelint-plugin-local/index.ts';
import { STRICT_PROPERTIES, strictIgnoreValues } from './tools/stylelint-plugin-local/strict-values.ts';

/** Raw color syntax. color-mix()/light-dark() too: derived shades and scheme switching live in the tokens. */
const RAW_COLOR_FUNCTIONS = [
  ...['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color'],
  ...['color-mix', 'light-dark'],
];

/** The data-layout values LayoutController sets on <html> (src/app/shell) from brand.breakpoints. */
const LAYOUTS = ['compact', 'medium', 'expanded'];

const locked = { reportDisables: true };

/** @type {import('stylelint').Config} */
export default {
  extends: ['stylelint-config-standard'],
  plugins: [...localPlugins, 'stylelint-declaration-strict-value', 'stylelint-no-unsupported-browser-features'],
  reportDescriptionlessDisables: true,
  reportInvalidScopeDisables: true,
  reportNeedlessDisables: true,
  reportUnscopedDisables: true,
  // The default theme is the token stylesheet written to disk (brand-sync, scripts/brand-default-theme.ts): like
  // virtual:brand-tokens.css it is where raw values live, so it is not linted; its drift test pins the bytes.
  ignoreFiles: ['packages/ui/src/theme/default.css'],
  rules: {
    // CSS Modules syntax.
    'selector-pseudo-class-no-unknown': [true, { ignorePseudoClasses: ['global', 'local'] }],
    // `composes` is known CSS Modules syntax but banned below; ignored here so it is reported once, with the reason.
    'property-no-unknown': [true, { ignoreProperties: ['composes'] }],
    'property-disallowed-list': [
      ['composes'],
      {
        ...locked,
        message:
          'Unexpected composes: Lightning CSS rejects it inside @layer blocks, and every rule must be layered (local/layer-by-path)',
      },
    ],
    // Reduced motion is ONE root attribute, `data-reduced-motion` (theme-boot resolves the person's choice in
    // Settings › Accessibility, else the OS; config/personalize.ts): the media query would ignore the choice. Duration
    // tokens are already 0ms under it, so most motion needs no rule at all (docs/recipes/accessibility-settings.md).
    'media-feature-name-disallowed-list': [
      ['prefers-reduced-motion'],
      {
        message:
          "Unexpected prefers-reduced-motion: use :root[data-reduced-motion='true'] (the person's choice, else the OS)",
      },
    ],
    // An important declaration beats every normal one whatever its layer, so a feature module could override the
    // UI library (and the layer order, reversed for important declarations, would no longer protect it).
    'declaration-no-important': [true, locked],
    // Checked on definitions AND var() references: kebab-case, `_<digits>` for fractional token steps
    // (--space-0_5), and a leading `_` for component-private properties (local/known-token enforces it).
    'custom-property-pattern': [
      '^_?[a-z][a-z0-9]*(-[a-z0-9]+(_[0-9]+)?)*$',
      {
        message: (/** @type {string} */ name) =>
          `Expected custom property "${name}" to be kebab-case ("--_x" for private properties)`,
      },
    ],

    // Raw values.
    'scale-unlimited/declaration-strict-value': [
      Object.keys(STRICT_PROPERTIES),
      {
        expandShorthand: true,
        ignoreFunctions: false,
        ignoreValues: strictIgnoreValues(),
        // No reportDisables here: this plugin rejects unknown secondary options (and would switch itself off).
      },
    ],
    'color-no-hex': [true, locked],
    'color-named': ['never', locked],
    'function-disallowed-list': [RAW_COLOR_FUNCTIONS, locked],
    // No exception: the generated tokens are the only px source (they are not linted), hairlines use `thin`,
    // breakpoints use data-layout, and geometry uses relative units.
    'unit-disallowed-list': [['px'], locked],

    // Local rules.
    'local/known-token': [true, locked],
    'local/token-math': [true, locked],
    'local/scrollbar-gate': [{ file: 'packages/ui/src/styles/scrollbars.css' }, locked],
    'local/layer-by-path': [
      {
        'src/features/': ['features'],
        'src/app/': ['features'],
        'packages/ui/src/': ['components'],
        'packages/chat-ui/src/': ['components'],
        'packages/ui/src/styles/': ['reset', 'base', 'utilities'],
      },
      locked,
    ],
    'local/logical-css': [true, locked],
    'local/media-no-literal-length': [true, locked],
    'local/shorthand-tokens': [true, locked],

    // Engine floor. doiuse ignores @supports, so features we gate or that degrade harmlessly are listed here.
    'plugin/no-unsupported-browser-features': [
      true,
      {
        browsers: [...BROWSERSLIST],
        ignorePartialSupport: true,
        ignore: [
          // scrollbar-color/-width: only in packages/ui/src/styles/scrollbars.css under @supports (local/scrollbar-gate).
          'css-scrollbar',
          // `overflow-anchor: none` on scrollers: Safari has no scroll anchoring, so it is a no-op exactly where
          // it is unsupported (the timeline anchors itself).
          'css-overflow-anchor',
          // touch-action only matters for touch input: flagged for desktop Safari, supported on iOS.
          'css-touch-action',
          // cursor shapes only matter with a pointer: flagged for iOS Safari, which has none to style.
          'css3-cursors',
          'css3-cursors-newer',
          'css3-cursors-grab',
          // ::selection colors: iOS Safari keeps the system highlight, a harmless fallback.
          'css-selection',
          // text-size-adjust (reset): mobile text-inflation switch that other engines ignore.
          'text-size-adjust',
        ],
        // No doiuse detector exists for field-sizing (TextArea guards it with @supports + a JS fallback),
        // scrollbar-gutter or text-wrap (progressive: no-ops where unsupported).
      },
    ],
  },
  overrides: [
    {
      // The UI kits read `--cc-*` tokens only (A1.11): the generator's names under the kit prefix. An unprefixed
      // token there is unknown, so the kit stays portable to a host that maps `--cc-*` onto its own theme.
      files: ['packages/ui/src/**/*.css', 'packages/chat-ui/src/**/*.css'],
      rules: {
        'local/known-token': [true, { prefix: 'cc' }, locked],
      },
    },
    {
      // Feature/app modules lay out their own elements only: every compound names a module class
      // (local/feature-module), no element/attribute/universal/id selectors (those would restyle UI-library
      // internals), and the data-layout hook is the only global.
      files: ['src/features/**/*.css', 'src/app/**/*.css'],
      rules: {
        'selector-max-type': [0, locked],
        'selector-max-attribute': [0, { ignoreAttributes: ['data-layout'], ...locked }],
        'selector-max-universal': [0, locked],
        'selector-max-id': [0, locked],
        'local/feature-module': [{ layouts: LAYOUTS }, locked],
      },
    },
  ],
};
