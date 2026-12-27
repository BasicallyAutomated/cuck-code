/**
 * local/layer-by-path — every style rule sits in the cascade layer its location owns, so the UI library
 * (`components`) always beats feature/app modules (`features`) whatever their specificity, and nothing
 * unlayered can beat both.
 *
 * Primary option: { '<repo-relative directory prefix>/': ['allowed', 'layers'], … }; the longest matching prefix
 * wins. A linted file matching no prefix is reported, so a new CSS location needs a conscious mapping.
 *  - A rule must have an enclosing `@layer <name>` block whose outermost name (first dotted segment) is allowed.
 *  - `@layer a, b;` statements and anonymous `@layer {}` blocks are reported: the layer order is declared once,
 *    by the generated tokens stylesheet, and must not be extended or reordered from a module.
 *  - `@import` must name an allowed layer: `@import url(…) layer(<allowed>)`. An unlayered import would beat every
 *    layer, an anonymous one (`layer`) would land after all named layers, and `layer(components)` from a feature
 *    module would smuggle feature CSS into the library's layer.
 * Keyframe selectors are exempt: they are not style rules in the cascade.
 */
import { parseValue } from '../value-parser.ts';
import {
  ancestors,
  createLocalRule,
  enclosingAtRules,
  isPlainObject,
  isStringArray,
  report,
  repoRelativePath,
  ruleMessages,
  validateOptions,
  type AtRule,
  type ChildNode,
  type StyleRule,
} from '../utils.ts';

export const ruleName = 'local/layer-by-path';

export const messages = ruleMessages(ruleName, {
  unmapped: (file: string) => `No cascade-layer mapping for "${file}": add its directory to ${ruleName}`,
  bare: (allowed: string) => `Expected rule to be inside @layer ${allowed}`,
  wrongLayer: (name: string, allowed: string) => `Unexpected @layer ${name} here: expected @layer ${allowed}`,
  statement: () => 'Unexpected @layer statement: the layer order is declared only by the generated tokens stylesheet',
  anonymous: (allowed: string) => `Unexpected anonymous @layer: expected @layer ${allowed}`,
  importUnlayered: (allowed: string) => `Expected @import to name its layer: … layer(${allowed})`,
  importAnonymous: (allowed: string) => `Unexpected anonymous layer in @import: expected layer(${allowed})`,
  importWrongLayer: (name: string, allowed: string) =>
    `Unexpected layer(${name}) in @import here: expected layer(${allowed})`,
});

export type LayerMap = Readonly<Record<string, readonly string[]>>;

function layersFor(map: LayerMap, file: string): readonly string[] | undefined {
  let best: string | undefined;
  for (const prefix of Object.keys(map)) {
    if (file.startsWith(prefix) && (best === undefined || prefix.length > best.length)) best = prefix;
  }
  return best === undefined ? undefined : map[best];
}

/** Outermost enclosing @layer block (the one that decides the top-level layer). */
function outermostLayer(node: ChildNode): AtRule | undefined {
  let found: AtRule | undefined;
  for (const atRule of enclosingAtRules(node)) if (atRule.name.toLowerCase() === 'layer') found = atRule;
  return found;
}

function hasEnclosingRule(node: ChildNode): boolean {
  for (const parent of ancestors(node)) if (parent.type === 'rule') return true;
  return false;
}

const isInsideKeyframes = (rule: StyleRule): boolean =>
  rule.parent?.type === 'atrule' && /^(?:-\w+-)?keyframes$/i.test((rule.parent as AtRule).name);

const topLevelLayer = (name: string): string => name.trim().split('.')[0]?.trim().toLowerCase() ?? '';
const layerName = (atRule: AtRule): string => topLevelLayer(atRule.params);

/** The layer an @import names: a name, '' for the anonymous `layer` keyword, undefined when unlayered. */
function importLayer(params: string): string | undefined {
  for (const node of parseValue(params)) {
    if (node.type === 'word' && node.value.toLowerCase() === 'layer') return '';
    if (node.type === 'function' && node.name.toLowerCase() === 'layer') {
      return node.nodes.map((child) => (child.type === 'word' ? child.value : '')).join('');
    }
  }
  return undefined;
}

export default createLocalRule<LayerMap, undefined, typeof messages>(
  {
    name: ruleName,
    messages,
    validate: (result, primary) =>
      validateOptions(result, ruleName, {
        actual: primary,
        possible: (value: unknown) => isPlainObject(value) && Object.values(value).every(isStringArray),
      }),
    lint(root, result, map) {
      const file = repoRelativePath(root);
      if (file === undefined) return;
      const allowed = layersFor(map, file);
      if (allowed === undefined) {
        const first = root.first;
        if (first !== undefined) report({ ruleName, result, node: first, message: messages.unmapped(file) });
        return;
      }
      const expected = allowed.join(' | ');

      root.walkAtRules((atRule) => {
        const name = atRule.name.toLowerCase();
        if (name === 'import') {
          const layer = importLayer(atRule.params);
          if (layer === undefined) {
            report({ ruleName, result, node: atRule, message: messages.importUnlayered(expected) });
          } else if (layer === '') {
            report({ ruleName, result, node: atRule, message: messages.importAnonymous(expected) });
          } else if (!allowed.includes(topLevelLayer(layer))) {
            report({ ruleName, result, node: atRule, message: messages.importWrongLayer(layer, expected) });
          }
          return;
        }
        if (name !== 'layer') return;
        if (atRule.nodes === undefined) {
          report({ ruleName, result, node: atRule, message: messages.statement() });
        } else if (atRule.params.trim() === '') {
          report({ ruleName, result, node: atRule, message: messages.anonymous(expected) });
        } else if (outermostLayer(atRule) === undefined && !allowed.includes(layerName(atRule))) {
          report({ ruleName, result, node: atRule, message: messages.wrongLayer(atRule.params.trim(), expected) });
        }
      });

      root.walkRules((rule) => {
        // Nested rules inherit their parent's placement; report only the outermost rule of a nest.
        if (hasEnclosingRule(rule) || isInsideKeyframes(rule)) return;
        if (outermostLayer(rule) === undefined) {
          report({ ruleName, result, node: rule, message: messages.bare(expected) });
        }
      });
    },
  },
  import.meta.url,
);
