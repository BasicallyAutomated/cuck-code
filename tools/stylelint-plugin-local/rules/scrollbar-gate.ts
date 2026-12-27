/**
 * local/scrollbar-gate — scrollbars are themed once, globally, so every scroller in the app looks the same:
 *  - `scrollbar-color` / `scrollbar-width` only in the configured file, inside `@supports (scrollbar-color: auto)`
 *    (WebKitGTK < 2.52.3 and Safari < 26.2 lack them; the gate also keeps them away from the legacy path);
 *  - `::-webkit-scrollbar*` selectors only in that file, inside `@supports not (scrollbar-color: auto)`, so engines
 *    with the standard properties never also apply the legacy pseudo-elements.
 * `scrollbar-gutter` is deliberately allowed anywhere: it reserves layout space (a scroller's width stays stable
 * when content starts overflowing) and does not paint the scrollbar, so it is per-component layout, not theming.
 *
 * Primary option: { file: 'packages/ui/src/styles/scrollbars.css' } (repo-relative).
 */
import {
  createLocalRule,
  hasEnclosingAtRule,
  isPlainObject,
  normalizeParams,
  report,
  repoRelativePath,
  ruleMessages,
  validateOptions,
  type AtRule,
} from '../utils.ts';

export const ruleName = 'local/scrollbar-gate';

const SUPPORTED = '(scrollbar-color: auto)';
const UNSUPPORTED = 'not (scrollbar-color: auto)';
const GATED_PROPERTIES = new Set(['scrollbar-color', 'scrollbar-width']);
const WEBKIT_SCROLLBAR = /::-webkit-scrollbar/i;

export const messages = ruleMessages(ruleName, {
  propertyFile: (prop: string, file: string) => `Unexpected "${prop}" outside ${file}: scrollbars are themed globally`,
  propertySupports: (prop: string) => `Expected "${prop}" inside @supports ${SUPPORTED}`,
  selectorFile: (file: string) => `Unexpected ::-webkit-scrollbar selector outside ${file}`,
  selectorSupports: () => `Expected ::-webkit-scrollbar selectors inside @supports ${UNSUPPORTED}`,
});

export interface ScrollbarGateOptions {
  readonly file: string;
}

const supportsIs =
  (condition: string) =>
  (atRule: AtRule): boolean =>
    atRule.name.toLowerCase() === 'supports' && normalizeParams(atRule.params) === condition;

export default createLocalRule<ScrollbarGateOptions, undefined, typeof messages>(
  {
    name: ruleName,
    messages,
    validate: (result, primary) =>
      validateOptions(result, ruleName, {
        actual: primary,
        possible: (value: unknown) => isPlainObject(value) && typeof value['file'] === 'string',
      }),
    lint(root, result, { file }) {
      const inThemeFile = repoRelativePath(root) === file;

      root.walkDecls((decl) => {
        const prop = decl.prop.toLowerCase();
        if (!GATED_PROPERTIES.has(prop)) return;
        if (!inThemeFile) {
          report({ ruleName, result, node: decl, message: messages.propertyFile(prop, file), word: decl.prop });
        } else if (!hasEnclosingAtRule(decl, supportsIs(SUPPORTED))) {
          report({ ruleName, result, node: decl, message: messages.propertySupports(prop), word: decl.prop });
        }
      });

      root.walkRules((rule) => {
        if (!WEBKIT_SCROLLBAR.test(rule.selector)) return;
        if (!inThemeFile) {
          report({ ruleName, result, node: rule, message: messages.selectorFile(file), word: rule.selector });
        } else if (!hasEnclosingAtRule(rule, supportsIs(UNSUPPORTED))) {
          report({ ruleName, result, node: rule, message: messages.selectorSupports(), word: rule.selector });
        }
      });
    },
  },
  import.meta.url,
);
