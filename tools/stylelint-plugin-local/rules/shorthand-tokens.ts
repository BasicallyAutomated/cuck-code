/**
 * local/shorthand-tokens — covers the shorthands declaration-strict-value cannot see into (it maps values onto
 * longhands positionally and silently skips whatever it cannot map):
 *  - `font`: only a CSS-wide keyword; write the longhands (font-family/-size/-weight, line-height) so each one is
 *    checked against its tokens. `font: 1rem/1.4 x` otherwise passes unseen, and `font: var(--x)` is invalid at
 *    computed-value time because the brand generates no composite font token.
 *  - comma-separated `transition`/`animation` lists: no raw durations/delays and no easing keywords or easing
 *    functions in any segment. Durations must be tokens because the generated stylesheet zeroes --duration-*
 *    under prefers-reduced-motion; a raw `200ms` would keep animating for users who asked for less motion.
 *    The `linear` keyword is allowed (constant rate is the absence of easing, see ../strict-values.ts); the
 *    `linear()` function defines a curve and is not.
 *    Single-segment values are left to declaration-strict-value (which handles them), avoiding double reports.
 */
import {
  createLocalRule,
  declarationValueIndex,
  rawDeclarationValue,
  report,
  ruleMessages,
  validateOptions,
} from '../utils.ts';
import { parseDimension, parseValue } from '../value-parser.ts';

export const ruleName = 'local/shorthand-tokens';

export const messages = ruleMessages(ruleName, {
  font: () =>
    'Unexpected font shorthand: use a CSS-wide keyword, or font-family/font-size/font-weight/line-height with tokens',
  timing: (value: string, prop: string) =>
    `Unexpected "${value}" in ${prop}: use the --duration-* and --easing-* tokens`,
});

const CSS_WIDE = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
const EASING_KEYWORDS = new Set(['ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end']);
const EASING_FUNCTIONS = new Set(['cubic-bezier', 'steps', 'linear']);
const TIME_UNITS = new Set(['s', 'ms']);
const MOTION_SHORTHANDS = new Set(['transition', 'animation']);

export default createLocalRule<boolean, undefined, typeof messages>(
  {
    name: ruleName,
    messages,
    validate: (result, primary) => validateOptions(result, ruleName, { actual: primary, possible: [true] }),
    lint(root, result) {
      root.walkDecls((decl) => {
        const prop = decl.prop.toLowerCase();
        const nodes = parseValue(rawDeclarationValue(decl));

        if (prop === 'font') {
          const [only] = nodes;
          const ok = nodes.length === 1 && only?.type === 'word' && CSS_WIDE.has(only.value.toLowerCase());
          if (!ok) {
            report({ ruleName, result, node: decl, message: messages.font(), index: 0, endIndex: decl.prop.length });
          }
          return;
        }

        if (!MOTION_SHORTHANDS.has(prop) || !nodes.some((node) => node.type === 'div' && node.value === ',')) return;
        const valueIndex = declarationValueIndex(decl);
        for (const node of nodes) {
          let offending: string | undefined;
          if (node.type === 'word') {
            const dim = parseDimension(node.value);
            const isRawTime = dim !== undefined && TIME_UNITS.has(dim.unit) && dim.number !== 0;
            if (isRawTime || EASING_KEYWORDS.has(node.value.toLowerCase())) offending = node.value;
          } else if (node.type === 'function' && EASING_FUNCTIONS.has(node.name.toLowerCase())) {
            offending = `${node.name}()`;
          }
          if (offending === undefined) continue;
          report({
            ruleName,
            result,
            node: decl,
            message: messages.timing(offending, decl.prop),
            index: valueIndex + node.start,
            endIndex: valueIndex + node.end,
          });
        }
      });
    },
  },
  import.meta.url,
);
