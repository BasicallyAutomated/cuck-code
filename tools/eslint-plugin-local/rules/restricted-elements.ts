/**
 * local/restricted-elements — native elements and interaction wiring belong to the UI library, so
 * changing one primitive (Pressable, LinkBase, FieldBase) changes every button, link and field.
 *
 * `scope` is set per path by eslint.config.js:
 *  - 'primitives' (packages/ui/src/primitives/**): everything allowed;
 *  - 'library'    (rest of packages/ui/src/**): content elements and string-tag createElement allowed, but no
 *                  interactive elements or interaction props on intrinsic elements;
 *  - 'app'        (everything else in src): neither.
 *
 * Interaction props on intrinsic elements: an interactive `role`, `contentEditable`, the pointer/key
 * handlers below, and `tabIndex` other than -1 (a programmatic focus target such as the page h1 is not
 * interactive; with type information a pass-through prop typed `-1 | undefined` is accepted too).
 * Focus wiring that components need — a keyboard-scrollable `role=region` (CodeBlock, ScrollArea), a
 * roving tab stop with arrow-key handling (VirtualList, sidebar) — is therefore a primitive the
 * components compose, never `tabIndex` / `onKeyDown` written in the component itself.
 *
 * What counts as an intrinsic element: a lowercase tag, AND a capitalised or member tag whose value is a
 * string — `const Tag = 'button'`, `const C = p.as ?? 'button'`, `({ as: Tag = 'div' })`, or with type
 * information any tag whose type is a string literal (union). Attributes include the properties of
 * object literals spread onto the element. `role` and `tabIndex` must be statically known (literals,
 * consts, or literal-typed values) so the check can see them.
 */
import {
  attributeName,
  calleeName,
  intrinsicTagName,
  is,
  nameOf,
  staticString,
  unwrapTs,
  type CallExpression,
  type JSXOpeningElement,
  type Node,
} from '../ast.ts';
import {
  defineRule,
  expressionType,
  findVariable,
  literalValues,
  stringLiterals,
  typeInfo,
  words,
  type RuleContext,
  type ScopeDefinition,
} from '../rule.ts';

export const INTERACTIVE_ELEMENTS: ReadonlySet<string> = new Set(
  words(`button input select textarea dialog a details summary label option optgroup form fieldset legend datalist
    output`),
);
export const CONTENT_ELEMENTS: ReadonlySet<string> = new Set(
  words(`img svg picture video audio canvas iframe hr h1 h2 h3 h4 h5 h6 kbd table thead tbody tfoot tr th td caption
    colgroup col progress meter`),
);
// ARIA widget roles: an element with one of these must behave like the widget, which only the
// primitives (built on Base UI) implement correctly.
const INTERACTIVE_ROLES: ReadonlySet<string> = new Set(
  words(`button link checkbox radio switch tab menuitem menuitemcheckbox menuitemradio option slider textbox searchbox
    spinbutton combobox gridcell treeitem`),
);
const INTERACTION_HANDLER = /^on(?:Click|KeyDown|KeyUp|PointerDown|PointerUp|MouseDown)(?:Capture)?$/;
const CONTENT_EDITABLE = new Set(['contentEditable', 'contenteditable']);
const TAB_INDEX = new Set(['tabIndex', 'tabindex']);

const ELEMENT_FACTORIES = new Set(['createElement', 'jsx', 'jsxs', 'jsxDEV']);
const REACT_MODULES = new Set(['react', 'react/jsx-runtime', 'react/jsx-dev-runtime']);

type Scope = 'primitives' | 'library' | 'app';
type Options = readonly [{ readonly scope: Scope }];

interface StaticValues {
  readonly values: readonly string[];
  /** Some branch could not be resolved statically. */
  readonly dynamic: boolean;
}

/** One attribute as the element receives it: a JSX attribute or a property of a spread object literal. */
interface ElementAttribute {
  readonly name: string;
  /** JSX attribute value (Literal / JSXExpressionContainer / null for `<div contentEditable />`) or expression. */
  readonly value: Node | null;
  readonly node: Node;
}

const isReactImport = (def: ScopeDefinition): boolean =>
  def.type === 'ImportBinding' &&
  is(def.parent, 'ImportDeclaration') &&
  REACT_MODULES.has(String(def.parent.source.value));

export default defineRule<Options>({
  meta: {
    type: 'problem',
    docs: { description: 'Native interactive/content elements and interaction props only inside the UI library.' },
    schema: [
      {
        type: 'object',
        properties: { scope: { enum: ['primitives', 'library', 'app'] } },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ scope: 'app' }],
    messages: {
      interactiveElement:
        '<{{tag}}> is rendered only by the UI primitives (packages/ui/src/primitives). Use the packages/ui/src component (Button, Link, TextField, Dialog, …).',
      contentElement:
        '<{{tag}}> is rendered only by the UI library (packages/ui/src). Use Icon, Heading, Divider, Kbd, Table, …',
      dynamicTag:
        'This tag is typed as an arbitrary string, so it can render any native element; type it as a union of allowed tag names.',
      interactionProp:
        '`{{prop}}` makes a native element interactive; only packages/ui/src/primitives may do that. Use a packages/ui/src component.',
      tabIndex:
        '`tabIndex` other than -1 makes a native element focusable/interactive; only packages/ui/src/primitives may do that.',
      interactiveRole:
        'role="{{role}}" turns a native element into a widget; only packages/ui/src/primitives may do that.',
      dynamicRole:
        'This `role` is not statically known, so it may be a widget role; use a literal or a literal-typed value.',
      stringTag:
        'Creating elements from a string tag bypasses the element rules; outside packages/ui/src render packages/ui/src components.',
    },
  },
  create(context: RuleContext<Options>) {
    const [{ scope }] = context.options;
    if (scope === 'primitives') return {};
    const types = typeInfo(context);

    const variableOf = (identifier: Node & { readonly name: string }) =>
      findVariable(context.sourceCode.getScope(identifier), identifier.name);

    /** The expressions a binding can hold: a declarator's init, or a destructuring default. */
    const definitionValues = (def: ScopeDefinition): Node[] => {
      const values: Node[] = [];
      if (is(def.node, 'VariableDeclarator') && def.node.id === def.name && def.node.init) values.push(def.node.init);
      if (is(def.name.parent, 'AssignmentPattern') && def.name.parent.left === def.name)
        values.push(def.name.parent.right);
      return values;
    };

    /**
     * Every string an expression can statically evaluate to — through literals, `?:`, `&&` / `||` / `??`,
     * casts and const-like bindings — plus whether some branch stayed unknown. With type information an
     * unknown branch counts through its type's string literals.
     */
    const staticValues = (node: Node | null | undefined): StaticValues => {
      const values: string[] = [];
      let dynamic = false;
      const visit = (current: Node | null | undefined, depth: number): void => {
        if (!current) return;
        const value = unwrapTs(current);
        // `undefined` (attribute omitted) is not a value: `tabIndex={heading ? -1 : undefined}` stays -1-only.
        if (is(value, 'Identifier') && value.name === 'undefined') return;
        if (is(value, 'JSXExpressionContainer')) {
          visit(value.expression, depth);
          return;
        }
        if (is(value, 'ConditionalExpression')) {
          visit(value.consequent, depth);
          visit(value.alternate, depth);
          return;
        }
        if (is(value, 'LogicalExpression')) {
          visit(value.left, depth);
          visit(value.right, depth);
          return;
        }
        if (is(value, 'UnaryExpression') && value.operator === '-' && is(value.argument, 'Literal')) {
          values.push(`-${String(value.argument.value)}`);
          return;
        }
        if (is(value, 'Literal')) {
          values.push(String(value.value));
          return;
        }
        const text = staticString(value);
        if (text !== undefined) {
          values.push(text);
          return;
        }
        if (is(value, 'Identifier') && depth < 4) {
          const defs = variableOf(value)?.defs ?? [];
          const initial = defs.flatMap(definitionValues);
          if (initial.length > 0) {
            for (const init of initial) visit(init, depth + 1);
            // A parameter default is only one of the values; the caller may pass anything.
            if (defs.every((def) => def.type === 'Variable')) return;
          }
        }
        const type = types && expressionType(types, value);
        if (type) {
          const literals = literalValues(type);
          values.push(...literals.values);
          dynamic ||= literals.open;
          return;
        }
        dynamic = true;
      };
      visit(node, 0);
      return { values, dynamic };
    };

    /** Intrinsic tags an element renders, and whether its tag is typed as an arbitrary string. */
    const renderedTags = (opening: JSXOpeningElement): { readonly tags: readonly string[]; readonly open: boolean } => {
      const intrinsic = intrinsicTagName(opening);
      if (intrinsic !== undefined) return { tags: [intrinsic], open: false };
      const { name } = opening;
      if (!is(name, 'JSXIdentifier') && !is(name, 'JSXMemberExpression')) return { tags: [], open: false };
      const tags = new Set<string>();
      if (is(name, 'JSXIdentifier')) {
        for (const def of variableOf(name)?.defs ?? []) {
          for (const init of definitionValues(def)) for (const value of staticValues(init).values) tags.add(value);
        }
      }
      let open = false;
      const type = types && expressionType(types, name);
      if (type) {
        const literals = stringLiterals(type);
        for (const value of literals.values) tags.add(value);
        open = literals.open;
      }
      return { tags: [...tags].filter((tag) => /^[a-z][\w-]*$/.test(tag)), open };
    };

    /** JSX attributes plus the properties of object literals spread onto the element. */
    const elementAttributes = (opening: JSXOpeningElement): ElementAttribute[] => {
      const attributes: ElementAttribute[] = [];
      for (const attribute of opening.attributes) {
        if (is(attribute, 'JSXAttribute')) {
          attributes.push({ name: attributeName(attribute), value: attribute.value, node: attribute });
          continue;
        }
        if (!is(attribute, 'JSXSpreadAttribute')) continue;
        let spread = unwrapTs(attribute.argument);
        if (is(spread, 'Identifier')) {
          const def = variableOf(spread)?.defs.find((candidate) => candidate.type === 'Variable');
          const [init] = def ? definitionValues(def) : [];
          if (init) spread = unwrapTs(init);
        }
        if (!is(spread, 'ObjectExpression')) continue;
        for (const property of spread.properties) {
          if (!is(property, 'Property')) continue;
          const name = property.computed ? staticString(property.key) : nameOf(property.key);
          if (name !== undefined) attributes.push({ name, value: property.value, node: property });
        }
      }
      return attributes;
    };

    const checkAttributes = (opening: JSXOpeningElement): void => {
      for (const { name: prop, value, node } of elementAttributes(opening)) {
        if (INTERACTION_HANDLER.test(prop) || CONTENT_EDITABLE.has(prop)) {
          context.report({ node, messageId: 'interactionProp', data: { prop } });
        } else if (TAB_INDEX.has(prop)) {
          // With type information a pass-through typed `-1 | undefined` resolves to ['-1'] here.
          const { values, dynamic } = staticValues(value);
          const minusOneOnly = !dynamic && values.length > 0 && values.every((candidate) => candidate === '-1');
          if (!minusOneOnly) context.report({ node, messageId: 'tabIndex' });
        } else if (prop === 'role') {
          const { values, dynamic } = staticValues(value);
          const role = values.flatMap((candidate) => candidate.split(/\s+/)).find((r) => INTERACTIVE_ROLES.has(r));
          if (role !== undefined) context.report({ node, messageId: 'interactiveRole', data: { role } });
          else if (dynamic) context.report({ node, messageId: 'dynamicRole' });
        }
      }
    };

    /** `createElement(…)`, `React.createElement(…)`, `jsx(…)` — including renamed imports (`createElement as h`). */
    const isReactFactory = (call: CallExpression): boolean => {
      const { callee } = call;
      if (is(callee, 'Identifier')) {
        return (variableOf(callee)?.defs ?? []).some(
          (def) =>
            isReactImport(def) &&
            is(def.node, 'ImportSpecifier') &&
            ELEMENT_FACTORIES.has(nameOf(def.node.imported) ?? ''),
        );
      }
      if (!is(callee, 'MemberExpression') || !is(callee.object, 'Identifier')) return false;
      if (!ELEMENT_FACTORIES.has(calleeName(callee) ?? '')) return false;
      const variable = variableOf(callee.object);
      if (!variable) return callee.object.name === 'React'; // UMD global
      return variable.defs.some(
        (def) =>
          isReactImport(def) &&
          (def.node.type === 'ImportDefaultSpecifier' || def.node.type === 'ImportNamespaceSpecifier'),
      );
    };

    return {
      JSXOpeningElement(node) {
        const { tags, open } = renderedTags(node);
        if (tags.length === 0 && !open) return;
        const interactive = tags.find((tag) => INTERACTIVE_ELEMENTS.has(tag));
        const content = tags.find((tag) => CONTENT_ELEMENTS.has(tag));
        if (interactive !== undefined) {
          context.report({ node, messageId: 'interactiveElement', data: { tag: interactive } });
        } else if (scope === 'app' && content !== undefined) {
          context.report({ node, messageId: 'contentElement', data: { tag: content } });
        } else if (open) {
          context.report({ node: node.name, messageId: 'dynamicTag' });
        }
        checkAttributes(node);
      },
      CallExpression(node) {
        if (scope !== 'app') return;
        const [tag] = node.arguments;
        if (staticString(tag) !== undefined && isReactFactory(node)) context.report({ node, messageId: 'stringTag' });
      },
    };
  },
});
