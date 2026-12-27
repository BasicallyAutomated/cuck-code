/**
 * Local ESLint plugin (`local/*`). Loaded by eslint.config.js straight from TypeScript — Node 24 strips
 * types from files outside node_modules — so everything here is erasable TS with `.ts` imports.
 * Which paths each rule applies to (and its per-path options) is decided in eslint.config.js.
 */
import type { ESLint } from 'eslint';
import featureBoundaries from './rules/feature-boundaries.ts';
import noInvisibleCharacters from './rules/no-invisible-characters.ts';
import noLiteralUiText from './rules/no-literal-ui-text.ts';
import noPathImports from './rules/no-path-imports.ts';
import noRawDesignValues from './rules/no-raw-design-values.ts';
import noRouteLiterals from './rules/no-route-literals.ts';
import restrictedElements from './rules/restricted-elements.ts';

export { restrictions, type Restriction } from './restrictions.ts';

const plugin = {
  meta: { name: 'eslint-plugin-local', version: '0.0.0' },
  rules: {
    'no-literal-ui-text': noLiteralUiText,
    'no-raw-design-values': noRawDesignValues,
    'restricted-elements': restrictedElements,
    'no-route-literals': noRouteLiterals,
    'no-invisible-characters': noInvisibleCharacters,
    'no-path-imports': noPathImports,
    'feature-boundaries': featureBoundaries,
  },
} satisfies ESLint.Plugin;

export default plugin;
