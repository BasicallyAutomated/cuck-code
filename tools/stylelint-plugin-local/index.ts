/**
 * Local Stylelint plugin (`local/*` rules). Imported directly by stylelint.config.js through Node's native type
 * stripping, so everything under this directory is erasable TypeScript with explicit `.ts` imports.
 *
 *   local/known-token              var(--x) must be a generated token, a Base UI runtime var, or a local --_x
 *   local/token-math               nothing raw reaches a strict property via calc/min/max/clamp, fallbacks or --_x
 *   local/scrollbar-gate           scrollbar theming only in the global scrollbars file, behind @supports
 *   local/layer-by-path            every rule and @import inside the cascade layer its directory owns
 *   local/logical-css              flow-relative properties/values wherever a logical equivalent exists (RTL)
 *   local/feature-module           feature/app modules: every compound names a module class; data-layout hook only
 *   local/media-no-literal-length  no literal lengths in @media/@container (breakpoints come from the brand)
 *   local/shorthand-tokens         font shorthand and transition/animation lists (declaration-strict-value's blind spots)
 *
 * strict-values.ts holds the strict property list shared by stylelint.config.js and local/token-math.
 */
import type { Plugin } from 'stylelint';
import featureModule from './rules/feature-module.ts';
import knownToken from './rules/known-token.ts';
import layerByPath from './rules/layer-by-path.ts';
import logicalCss from './rules/logical-css.ts';
import mediaNoLiteralLength from './rules/media-no-literal-length.ts';
import scrollbarGate from './rules/scrollbar-gate.ts';
import shorthandTokens from './rules/shorthand-tokens.ts';
import tokenMath from './rules/token-math.ts';

const plugins: readonly Plugin[] = [
  knownToken,
  tokenMath,
  scrollbarGate,
  layerByPath,
  logicalCss,
  featureModule,
  mediaNoLiteralLength,
  shorthandTokens,
];

export default plugins;
