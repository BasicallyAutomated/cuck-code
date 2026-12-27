/**
 * local/feature-module — feature/app CSS modules lay out their own elements and nothing else (applied through a
 * config override for src/features/** and src/app/**, next to selector-max-type/-attribute/-universal/-id: 0):
 *  - every compound selector includes a class of this module (or `&`, which stands for one): CSS Modules "pure"
 *    semantics, stricter in that pseudo-only compounds such as `.list > :nth-child(odd)`, `.panel :disabled` or
 *    `:root` are rejected too — selector-max-universal does not see their implicit `*`, and they would reach into
 *    UI-library internals or style the whole app;
 *  - `:global` only as `:global([data-layout='<layout>'])`, the one global hook (set on <html> by LayoutController
 *    from the brand breakpoints, since media queries cannot read tokens), and only as the leading ancestor
 *    qualifier: `:global([data-layout='compact']) &`. As the subject it would style <html> itself;
 *  - `[data-layout]` only inside that `:global(…)` (selector-max-attribute ignores it so this rule owns it).
 * `composes` is not handled here: stylelint.config.js bans it everywhere, because Lightning CSS rejects it inside
 * the @layer blocks local/layer-by-path requires.
 *
 * Primary option: { layouts: ['compact', 'medium', 'expanded'] }.
 */
import {
  createLocalRule,
  isPlainObject,
  isStringArray,
  report,
  ruleMessages,
  validateOptions,
  type AtRule,
} from '../utils.ts';

export const ruleName = 'local/feature-module';

export interface FeatureModuleOptions {
  readonly layouts: readonly string[];
}

export const messages = ruleMessages(ruleName, {
  global: (example: string) => `Unexpected :global: the only allowed form is ${example}`,
  layoutAttribute: (example: string) => `Unexpected [data-layout] outside :global(): use ${example}`,
  layoutSubject: (example: string) =>
    `Unexpected data-layout hook as the styled element: it only qualifies an ancestor, as in ${example}`,
  unowned: (compound: string) =>
    `Expected "${compound}" to include a class of this module: without one it styles elements this module does not own`,
});

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** First character of a class name after `.`: ident start, non-ASCII or an escape. */
const IDENT_START = /[-_a-zA-Z\u0080-￿\\]/;

export interface Compound {
  /** Source text (comments inside a compound are kept). */
  readonly text: string;
  /** Offset in the selector. */
  readonly start: number;
  /** Has a class, `&` or `:local(…)` at its top level (pseudo-class arguments do not count). */
  readonly local: boolean;
}

/**
 * Splits a selector list into complex selectors, each as its compound selectors (combinators dropped). Strings,
 * escapes, comments, attribute brackets and pseudo-class arguments are respected. postcss-selector-parser is only
 * a transitive dependency (not resolvable from tools/ under pnpm), and this is all the rule needs.
 */
export function complexSelectors(selector: string): Compound[][] {
  const list: Compound[][] = [];
  let current: Compound[] = [];
  let start = -1;
  let local = false;
  let depth = 0;
  const begin = (i: number): void => {
    if (start === -1) start = i;
  };
  const end = (i: number): void => {
    if (start !== -1) current.push({ text: selector.slice(start, i), start, local });
    start = -1;
    local = false;
  };

  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector.charAt(i);
    if (ch === '\\') {
      begin(i);
      i += 1;
    } else if (ch === '"' || ch === "'") {
      begin(i);
      for (i += 1; i < selector.length && selector.charAt(i) !== ch; i += selector.charAt(i) === '\\' ? 2 : 1);
    } else if (selector.startsWith('/*', i)) {
      const close = selector.indexOf('*/', i + 2);
      i = close === -1 ? selector.length : close + 1;
    } else if (ch === '(' || ch === '[') {
      begin(i);
      depth += 1;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
    } else if (depth > 0) {
      // inside an attribute selector or a pseudo-class argument
    } else if (ch === ',') {
      end(i);
      list.push(current);
      current = [];
    } else if (/\s/.test(ch) || ch === '>' || ch === '+' || ch === '~') {
      end(i);
    } else {
      begin(i);
      if (ch === '&' || (ch === '.' && IDENT_START.test(selector.charAt(i + 1)))) local = true;
      else if (ch === ':' && /^:local\(/i.test(selector.slice(i, i + 7))) local = true;
    }
  }
  end(selector.length);
  list.push(current);
  return list;
}

const isInsideKeyframes = (parent: { type: string } | undefined): boolean =>
  parent?.type === 'atrule' && /^(?:-\w+-)?keyframes$/i.test((parent as AtRule).name);

export default createLocalRule<FeatureModuleOptions, undefined, typeof messages>(
  {
    name: ruleName,
    messages,
    validate: (result, primary) =>
      validateOptions(result, ruleName, {
        actual: primary,
        possible: (value: unknown) => isPlainObject(value) && isStringArray(value['layouts']),
      }),
    lint(root, result, { layouts }) {
      const example = `:global([data-layout='${layouts[0] ?? 'compact'}']) &`;
      const hook = `:global\\(\\s*\\[\\s*data-layout\\s*=\\s*(['"])(?:${layouts.map(escape).join('|')})\\1\\s*\\]\\s*\\)`;
      const allowedGlobal = new RegExp(hook, 'giu');
      const isHook = new RegExp(`^${hook}$`, 'iu');

      root.walkRules((rule) => {
        if (isInsideKeyframes(rule.parent)) return;
        const selector = rule.selector;
        const rest = selector.replace(allowedGlobal, (match) => ' '.repeat(match.length));
        const strayGlobal = /:global\b/iu.exec(rest);
        if (strayGlobal !== null) {
          report({
            ruleName,
            result,
            node: rule,
            message: messages.global(example),
            index: strayGlobal.index,
            endIndex: strayGlobal.index + ':global'.length,
          });
        }
        const strayLayout = /\[\s*data-layout\b/iu.exec(rest);
        if (strayLayout !== null && strayGlobal === null) {
          const end = selector.indexOf(']', strayLayout.index) + 1 || selector.length;
          report({
            ruleName,
            result,
            node: rule,
            message: messages.layoutAttribute(example),
            index: strayLayout.index,
            endIndex: end,
          });
        }

        for (const compounds of complexSelectors(selector)) {
          compounds.forEach((compound, position) => {
            if (compound.local) return;
            const where = { index: compound.start, endIndex: compound.start + compound.text.length };
            if (isHook.test(compound.text)) {
              // Leading and followed by the styled compound: an ancestor qualifier, the one allowed use.
              if (position === 0 && compounds.length > 1) return;
              report({ ruleName, result, node: rule, message: messages.layoutSubject(example), ...where });
            } else if (!/:global\b/iu.test(compound.text)) {
              // (other :global compounds are already reported above)
              report({ ruleName, result, node: rule, message: messages.unowned(compound.text), ...where });
            }
          });
        }
      });
    },
  },
  import.meta.url,
);
