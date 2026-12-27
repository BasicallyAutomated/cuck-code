/**
 * local/logical-css — physical left/right styling does not mirror for right-to-left text (model output and
 * conversation titles are often RTL), so wherever a flow-relative equivalent exists it is required:
 *  - physical properties (margin-left, left, border-right-color, border-top-left-radius, …) → logical ones;
 *  - `text-align`/`text-align-last` left|right → start|end; `float`/`clear` left|right → inline-start|inline-end;
 *  - `left`/`right` anywhere in justify-content/-items/-self and place-content/-items/-self → start|end;
 *  - 4-value margin/padding/inset/scroll-margin/scroll-padding/border-{width,style,color} shorthands whose
 *    right and left values differ, and border-radius shorthands that are not left/right symmetric → use the
 *    `-inline`/`-block` (or `border-*-*-radius`) longhands instead.
 * Not covered, because no logical equivalent ships in the target engines: position keywords of
 * background-position, object-position, transform-origin and similar.
 * Top/bottom are not reported: block-direction physical values do not change with text direction.
 * Autofixes the property and keyword cases (one-to-one replacements; not `legacy left`, which has no logical form).
 */
import {
  createLocalRule,
  declarationValueIndex,
  rawDeclarationValue,
  report,
  ruleMessages,
  validateOptions,
  type Declaration,
} from '../utils.ts';
import { parseValue, type ValueNode } from '../value-parser.ts';

export const ruleName = 'local/logical-css';

export const messages = ruleMessages(ruleName, {
  property: (physical: string, logical: string) => `Unexpected physical property "${physical}": use "${logical}"`,
  value: (prop: string, physical: string, logical: string) =>
    `Unexpected physical value "${prop}: ${physical}": use "${logical}"`,
  shorthand: (prop: string) =>
    `Unexpected left/right-asymmetric "${prop}" shorthand: use the -inline/-block longhands (or logical corner radii)`,
});

const SIDES = { left: 'inline-start', right: 'inline-end' } as const;

/** Physical property → logical replacement. */
export const PHYSICAL_PROPERTIES: ReadonlyMap<string, string> = new Map([
  ...(['left', 'right'] as const).flatMap((side) => [
    [`margin-${side}`, `margin-${SIDES[side]}`],
    [`padding-${side}`, `padding-${SIDES[side]}`],
    [`scroll-margin-${side}`, `scroll-margin-${SIDES[side]}`],
    [`scroll-padding-${side}`, `scroll-padding-${SIDES[side]}`],
    [side, `inset-${SIDES[side]}`],
    [`border-${side}`, `border-${SIDES[side]}`],
    [`border-${side}-width`, `border-${SIDES[side]}-width`],
    [`border-${side}-style`, `border-${SIDES[side]}-style`],
    [`border-${side}-color`, `border-${SIDES[side]}-color`],
  ]),
  ['border-top-left-radius', 'border-start-start-radius'],
  ['border-top-right-radius', 'border-start-end-radius'],
  ['border-bottom-left-radius', 'border-end-start-radius'],
  ['border-bottom-right-radius', 'border-end-end-radius'],
] as [string, string][]);

const PHYSICAL_VALUES: ReadonlyMap<string, Readonly<Record<string, string>>> = new Map([
  ['text-align', { left: 'start', right: 'end' }],
  ['text-align-last', { left: 'start', right: 'end' }],
  ['float', SIDES],
  ['clear', SIDES],
]);

/** Box-alignment properties whose justify axis takes left/right (place-*'s align half never does). */
const ALIGNMENT_PROPERTIES = new Set([
  'justify-content',
  'justify-items',
  'justify-self',
  'place-content',
  'place-items',
  'place-self',
]);
const ALIGNMENT_SIDES: Readonly<Record<string, string>> = { left: 'start', right: 'end' };

/** Words of an alignment value that are physical sides. */
const physicalAlignmentWords = (value: string): ValueNode[] =>
  parseValue(value).filter((node) => node.type === 'word' && ALIGNMENT_SIDES[node.value.toLowerCase()] !== undefined);

/** Shorthands in top-right-bottom-left order. */
const BOX_SHORTHANDS = new Set([
  'margin',
  'padding',
  'inset',
  'scroll-margin',
  'scroll-padding',
  'border-width',
  'border-style',
  'border-color',
]);

/** Source text of a node, so `var(--a)` and `var(--b)` compare by what was written. */
const source = (value: string, node: ValueNode): string => value.slice(node.start, node.end).toLowerCase();

function isAsymmetric(decl: Declaration, prop: string): boolean {
  const value = decl.value;
  const nodes = parseValue(value);
  if (nodes.some((node) => node.type === 'div' && node.value === ',')) return false; // not a box value
  if (BOX_SHORTHANDS.has(prop)) {
    const parts = nodes.map((node) => source(value, node));
    return parts.length === 4 && parts[1] !== parts[3];
  }
  if (prop === 'border-radius') {
    // Each side of an optional `/` lists corners as tl tr br bl (1–4 values); mirroring swaps tl↔tr and bl↔br.
    const halves: string[][] = [[]];
    for (const node of nodes) {
      if (node.type === 'div' && node.value === '/') halves.push([]);
      else halves[halves.length - 1]?.push(source(value, node));
    }
    return halves.some(([tl, tr = tl, br = tl, bl = tr]) => tl !== tr || bl !== br);
  }
  return false;
}

export default createLocalRule<boolean, undefined, typeof messages>(
  {
    name: ruleName,
    messages,
    fixable: true,
    validate: (result, primary) => validateOptions(result, ruleName, { actual: primary, possible: [true] }),
    lint(root, result) {
      root.walkDecls((decl) => {
        const prop = decl.prop.toLowerCase();
        const logical = PHYSICAL_PROPERTIES.get(prop);
        if (logical !== undefined) {
          report({
            ruleName,
            result,
            node: decl,
            message: messages.property(decl.prop, logical),
            index: 0,
            endIndex: decl.prop.length,
            fix: () => {
              decl.prop = logical;
            },
          });
          return;
        }

        const keywordMap = PHYSICAL_VALUES.get(prop);
        const keyword = decl.value.trim().toLowerCase();
        const replacement = keywordMap?.[keyword];
        if (replacement !== undefined) {
          report({
            ruleName,
            result,
            node: decl,
            message: messages.value(decl.prop, keyword, replacement),
            word: decl.value.trim(),
            fix: () => {
              decl.value = replacement;
            },
          });
          return;
        }

        if (ALIGNMENT_PROPERTIES.has(prop)) {
          const sides = physicalAlignmentWords(rawDeclarationValue(decl));
          // `legacy left|right` (justify-items) has no logical form, so it is reported without a fix.
          const fixable = !/\blegacy\b/i.test(decl.value);
          const fix = () => {
            let value = decl.value;
            for (const word of physicalAlignmentWords(value).reverse()) {
              const physical = value.slice(word.start, word.end).toLowerCase();
              value = `${value.slice(0, word.start)}${ALIGNMENT_SIDES[physical] ?? physical}${value.slice(word.end)}`;
            }
            decl.value = value;
          };
          const valueIndex = declarationValueIndex(decl);
          for (const word of sides) {
            const physical = word.type === 'word' ? word.value.toLowerCase() : '';
            report({
              ruleName,
              result,
              node: decl,
              message: messages.value(decl.prop, physical, ALIGNMENT_SIDES[physical] ?? physical),
              index: valueIndex + word.start,
              endIndex: valueIndex + word.end,
              ...(fixable ? { fix } : {}),
            });
          }
          return;
        }

        if (isAsymmetric(decl, prop)) {
          report({
            ruleName,
            result,
            node: decl,
            message: messages.shorthand(decl.prop),
            index: 0,
            endIndex: decl.prop.length,
          });
        }
      });
    },
  },
  import.meta.url,
);
