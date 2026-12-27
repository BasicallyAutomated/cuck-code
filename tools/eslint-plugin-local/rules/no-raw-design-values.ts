/**
 * local/no-raw-design-values — colors, lengths and font stacks live in brand/brand.config.ts and reach
 * code as CSS custom properties (`var(--color-accent)`), never as literals in TS/TSX.
 *
 * Flags string literals and template-literal text that are:
 *  - CSS colors: #rgb/#rgba/#rrggbb/#rrggbbaa (alone or as a token inside a value), color functions
 *    (rgb/rgba/hsl/hsla/hwb/lab/lch/oklab/oklch/color()), or a whole-string CSS named color
 *    (`transparent`, `currentColor` and `inherit` are keywords, not design values);
 *  - CSS lengths: `12px`, `-0.5rem`, … alone or as a whitespace/comma/paren-delimited token inside a
 *    value (`'0 4px 8px'`, `'calc(100% - 12px)'`, `'(min-width: 600px)'`);
 *  - font families: a generic family keyword or a comma-separated stack that ends in one.
 * And, unless `allowStyleAttribute` (packages/ui/src/** only), any JSX `style` attribute — features and app
 * code style through the UI library's token-typed props, never inline.
 *
 * Exempt: import sources, object keys, TS type positions, `rootMargin` (an IntersectionObserver
 * behaviour, not a visual value), and `#id` fragments in href/to attributes and DOM lookups.
 */
import { attributeName, calleeName, is, nameOf, valueConsumer, type Node } from '../ast.ts';
import { defineRule, type RuleContext } from '../rule.ts';

const HEX = String.raw`#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})`;
const WHOLE_HEX = new RegExp(`^${HEX}$`, 'i');
const EMBEDDED_HEX = new RegExp(String.raw`(?:^|[\s,(])${HEX}(?=$|[\s,)])`, 'i');
const COLOR_FUNCTION = /(?:^|[^\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;

// The spec's units plus the dynamic/small/large viewport and container-query variants.
const UNITS = 'px|rem|em|vh|vw|vmin|vmax|ch|ex|pt|dvh|dvw|svh|svw|lvh|lvw|cqw|cqh|cqi|cqb';
const LENGTH = String.raw`-?\d*\.?\d+(?:${UNITS})`;
const WHOLE_LENGTH = new RegExp(`^${LENGTH}$`);
const EMBEDDED_LENGTH = new RegExp(String.raw`(?:^|[\s,(/*+])${LENGTH}(?=$|[\s,)/*+;])`);

const GENERIC_FAMILIES =
  'serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|-apple-system|BlinkMacSystemFont';
const WHOLE_GENERIC_FAMILY = new RegExp(`^(?:${GENERIC_FAMILIES})$`);
// `"Fixture Sans", system-ui, sans-serif` — a stack is a comma list containing a generic family
// (emoji/math/fangsong count only inside a stack: alone they are ordinary words).
const FONT_STACK = new RegExp(`,\\s*(?:${GENERIC_FAMILIES}|emoji|math|fangsong)\\s*(?:,|$)`);

/** CSS named colors (CSS Color 4), excluding `transparent`. */
const NAMED_COLORS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown ' +
    'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan ' +
    'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid ' +
    'darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet ' +
    'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ' +
    'ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow ' +
    'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine ' +
    'mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise ' +
    'mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab ' +
    'orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru ' +
    'pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan ' +
    'teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);

export type RawValueKind = 'color' | 'length' | 'font';

/** Classifies a piece of static text; `whole` is false for template quasis (partial text). */
export function rawDesignValue(text: string, whole: boolean): RawValueKind | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  if (EMBEDDED_HEX.test(trimmed) || COLOR_FUNCTION.test(trimmed)) return 'color';
  if (whole && NAMED_COLORS.has(trimmed.toLowerCase())) return 'color';
  if (WHOLE_LENGTH.test(trimmed) || EMBEDDED_LENGTH.test(trimmed)) return 'length';
  if ((whole && WHOLE_GENERIC_FAMILY.test(trimmed)) || FONT_STACK.test(trimmed)) return 'font';
  return undefined;
}

const KEYED_PARENTS = new Set(['Property', 'PropertyDefinition', 'MethodDefinition', 'TSPropertySignature']);
const NON_VALUE_PARENTS = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'ImportExpression',
  'TSExternalModuleReference',
  'TSModuleDeclaration',
  'TSLiteralType',
]);
const ID_LOOKUP_CALLS = new Set(['querySelector', 'querySelectorAll', 'closest', 'matches', 'getElementById']);
const FRAGMENT_ATTRIBUTES = new Set(['href', 'to']);

function isExempt(node: Node, text: string): boolean {
  const parent = node.parent ?? null;
  if (!parent) return false;
  if (NON_VALUE_PARENTS.has(parent.type)) return true;
  if (KEYED_PARENTS.has(parent.type) && (parent as Node & { readonly key?: Node }).key === node) return true;
  if (is(parent, 'ExpressionStatement') && parent.directive !== undefined) return true;

  const { consumer, child } = valueConsumer(node);
  if (is(consumer, 'Property') && consumer.value === child && nameOf(consumer.key) === 'rootMargin') return true;
  // `#feed` is a fragment / id selector, not the hex color it happens to spell.
  if (WHOLE_HEX.test(text.trim())) {
    if (is(consumer, 'JSXAttribute') && FRAGMENT_ATTRIBUTES.has(attributeName(consumer))) return true;
    const attribute = is(consumer, 'JSXExpressionContainer') ? consumer.parent : null;
    if (is(attribute, 'JSXAttribute') && FRAGMENT_ATTRIBUTES.has(attributeName(attribute))) return true;
    if (is(consumer, 'CallExpression') && ID_LOOKUP_CALLS.has(calleeName(consumer.callee) ?? '')) return true;
  }
  return false;
}

type Options = readonly [{ readonly allowStyleAttribute: boolean }];

export default defineRule<Options>({
  meta: {
    type: 'problem',
    docs: { description: 'No raw colors, lengths or font stacks in TS/TSX; no inline style outside packages/ui/src.' },
    schema: [
      {
        type: 'object',
        properties: { allowStyleAttribute: { type: 'boolean' } },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ allowStyleAttribute: false }],
    messages: {
      color: 'Raw color "{{text}}": colors come from brand tokens (var(--color-…)), never literals.',
      length: 'Raw length "{{text}}": spacing and sizes come from brand tokens (var(--space-…), var(--layout-…)).',
      font: 'Raw font family "{{text}}": fonts come from brand tokens (var(--font-sans), var(--font-mono)).',
      style:
        'Inline `style` is reserved for the UI library (packages/ui/src). Use layout components and token-typed props instead.',
    },
  },
  create(context: RuleContext<Options>) {
    const [{ allowStyleAttribute }] = context.options;

    const check = (node: Node, text: string, whole: boolean): void => {
      const kind = rawDesignValue(text, whole);
      if (kind && !isExempt(node, text))
        context.report({ node, messageId: kind, data: { text: text.trim().slice(0, 40) } });
    };

    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value, true);
      },
      TemplateLiteral(node) {
        const whole = node.expressions.length === 0;
        for (const quasi of node.quasis) check(whole ? node : quasi, quasi.value.cooked ?? quasi.value.raw, whole);
      },
      JSXAttribute(node) {
        if (!allowStyleAttribute && attributeName(node) === 'style') context.report({ node, messageId: 'style' });
      },
    };
  },
});
