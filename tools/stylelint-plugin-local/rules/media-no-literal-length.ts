/**
 * local/media-no-literal-length — no literal lengths in @media/@container conditions outside the generated
 * stylesheet. var() cannot appear in media conditions, so a literal breakpoint here would be a second, silently
 * drifting copy of brand.breakpoints. Layout switches go through `:global([data-layout='…']) &` (LayoutController
 * sets data-layout from the brand) and JS through useLayout(). Non-length features (hover, pointer, prefers-*,
 * forced-colors, resolution, aspect-ratio) are unaffected.
 */
import { createLocalRule, report, ruleMessages, validateOptions, type AtRule } from '../utils.ts';
import { LENGTH_UNITS, parseDimension, parseValue, walkValue } from '../value-parser.ts';

export const ruleName = 'local/media-no-literal-length';

export const messages = ruleMessages(ruleName, {
  rejected: (length: string, atRule: string) =>
    `Unexpected literal length "${length}" in @${atRule}: use :global([data-layout='…']) & (breakpoints come from the brand)`,
});

const CONDITION_AT_RULES = new Set(['media', 'container']);

/** Offset of the params inside the at-rule's source string. */
const paramsIndex = (atRule: AtRule): number => 1 + atRule.name.length + (atRule.raws.afterName ?? ' ').length;

export default createLocalRule<boolean, undefined, typeof messages>(
  {
    name: ruleName,
    messages,
    validate: (result, primary) => validateOptions(result, ruleName, { actual: primary, possible: [true] }),
    lint(root, result) {
      root.walkAtRules((atRule) => {
        const name = atRule.name.toLowerCase();
        if (!CONDITION_AT_RULES.has(name)) return;
        const raw = (atRule.raws.params as { raw?: string } | undefined)?.raw ?? atRule.params;
        // Range/feature syntax separators become spaces (same length, so offsets survive): `(min-width:40rem)`.
        const nodes = parseValue(raw.replace(/[:<>=]/g, ' '));
        const offset = paramsIndex(atRule);
        walkValue(nodes, (node) => {
          if (node.type !== 'word') return;
          const dim = parseDimension(node.value);
          if (dim === undefined || dim.number === 0 || !LENGTH_UNITS.has(dim.unit)) return;
          report({
            ruleName,
            result,
            node: atRule,
            message: messages.rejected(node.value, name),
            index: offset + node.start,
            endIndex: offset + node.end,
          });
        });
      });
    },
  },
  import.meta.url,
);
