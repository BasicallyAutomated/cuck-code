/**
 * The few ESTree / TSESTree node shapes the local rules read, plus small traversal helpers.
 *
 * Why not `@typescript-eslint/utils`: it is not a direct dependency (pnpm does not hoist it), and the
 * `eslint` package's own types model plain ESTree only — no JSX or TS nodes. Declaring the shapes we
 * touch keeps the plugin dependency-free and lets Node 24 run it directly (erasable TS only).
 */

export interface Position {
  readonly line: number;
  readonly column: number;
}

export interface Node {
  readonly type: string;
  /** Set by ESLint during traversal; `null` on Program. */
  readonly parent?: Node | null;
  readonly range: readonly [number, number];
  readonly loc: { readonly start: Position; readonly end: Position };
}

export interface Program extends Node {
  readonly type: 'Program';
}
export interface Literal extends Node {
  readonly type: 'Literal';
  readonly value: unknown;
  readonly raw: string;
}
export interface TemplateElement extends Node {
  readonly type: 'TemplateElement';
  readonly value: { readonly raw: string; readonly cooked: string | null };
}
export interface TemplateLiteral extends Node {
  readonly type: 'TemplateLiteral';
  readonly quasis: readonly TemplateElement[];
  readonly expressions: readonly Node[];
}
export interface Identifier extends Node {
  readonly type: 'Identifier';
  readonly name: string;
}
export interface MemberExpression extends Node {
  readonly type: 'MemberExpression';
  readonly object: Node;
  readonly property: Node;
  readonly computed: boolean;
}
export interface CallExpression extends Node {
  readonly type: 'CallExpression';
  readonly callee: Node;
  readonly arguments: readonly Node[];
}
export interface NewExpression extends Node {
  readonly type: 'NewExpression';
  readonly callee: Node;
  readonly arguments: readonly Node[];
}
export interface ConditionalExpression extends Node {
  readonly type: 'ConditionalExpression';
  readonly test: Node;
  readonly consequent: Node;
  readonly alternate: Node;
}
export interface LogicalExpression extends Node {
  readonly type: 'LogicalExpression';
  readonly operator: string;
  readonly left: Node;
  readonly right: Node;
}
export interface BinaryExpression extends Node {
  readonly type: 'BinaryExpression';
  readonly operator: string;
  readonly left: Node;
  readonly right: Node;
}
export interface UnaryExpression extends Node {
  readonly type: 'UnaryExpression';
  readonly operator: string;
  readonly argument: Node;
}
export interface AssignmentExpression extends Node {
  readonly type: 'AssignmentExpression';
  readonly operator: string;
  readonly left: Node;
  readonly right: Node;
}
export interface ArrayExpression extends Node {
  readonly type: 'ArrayExpression';
  readonly elements: readonly (Node | null)[];
}
export interface ObjectExpression extends Node {
  readonly type: 'ObjectExpression';
  readonly properties: readonly Node[];
}
export interface Property extends Node {
  readonly type: 'Property';
  readonly key: Node;
  readonly value: Node;
  readonly computed: boolean;
  readonly shorthand: boolean;
}
export interface ImportDeclaration extends Node {
  readonly type: 'ImportDeclaration';
  readonly source: Literal;
  readonly specifiers: readonly Node[];
  readonly importKind?: 'type' | 'value';
}
export interface ImportSpecifier extends Node {
  readonly type: 'ImportSpecifier';
  readonly imported: Node;
  readonly local: Identifier;
  readonly importKind?: 'type' | 'value';
}
export interface ImportExpression extends Node {
  readonly type: 'ImportExpression';
  readonly source: Node;
}
export interface ExportNamedDeclaration extends Node {
  readonly type: 'ExportNamedDeclaration';
  readonly source: Literal | null;
  readonly specifiers: readonly Node[];
  readonly exportKind?: 'type' | 'value';
}
export interface ExportSpecifier extends Node {
  readonly type: 'ExportSpecifier';
  readonly exportKind?: 'type' | 'value';
}
export interface ExportAllDeclaration extends Node {
  readonly type: 'ExportAllDeclaration';
  readonly source: Literal;
  readonly exportKind?: 'type' | 'value';
}
export interface VariableDeclarator extends Node {
  readonly type: 'VariableDeclarator';
  readonly id: Node;
  readonly init: Node | null;
}
export interface AssignmentPattern extends Node {
  readonly type: 'AssignmentPattern';
  readonly left: Node;
  readonly right: Node;
}
export interface ExpressionStatement extends Node {
  readonly type: 'ExpressionStatement';
  readonly expression: Node;
  /** Present on prologue directives (`'use strict'`). */
  readonly directive?: string;
}
export interface SwitchCase extends Node {
  readonly type: 'SwitchCase';
  readonly test: Node | null;
}
/** `expr as T`, `expr satisfies T`, `<T>expr`, `expr!` — the expression passes through unchanged. */
export interface TSWrapperExpression extends Node {
  readonly type: 'TSAsExpression' | 'TSSatisfiesExpression' | 'TSTypeAssertion' | 'TSNonNullExpression';
  readonly expression: Node;
  readonly typeAnnotation?: Node;
}
export interface TSTypeReference extends Node {
  readonly type: 'TSTypeReference';
  readonly typeName: Node;
}
export interface JSXIdentifier extends Node {
  readonly type: 'JSXIdentifier';
  readonly name: string;
}
export interface JSXNamespacedName extends Node {
  readonly type: 'JSXNamespacedName';
  readonly namespace: JSXIdentifier;
  readonly name: JSXIdentifier;
}
export interface JSXAttribute extends Node {
  readonly type: 'JSXAttribute';
  readonly name: JSXIdentifier | JSXNamespacedName;
  readonly value: Node | null;
}
export interface JSXSpreadAttribute extends Node {
  readonly type: 'JSXSpreadAttribute';
  readonly argument: Node;
}
export interface JSXMemberExpression extends Node {
  readonly type: 'JSXMemberExpression';
  readonly object: Node;
  readonly property: JSXIdentifier;
}
export interface JSXOpeningElement extends Node {
  readonly type: 'JSXOpeningElement';
  readonly name: Node;
  readonly attributes: readonly Node[];
}
export interface JSXExpressionContainer extends Node {
  readonly type: 'JSXExpressionContainer';
  readonly expression: Node;
}
export interface JSXText extends Node {
  readonly type: 'JSXText';
  readonly value: string;
}

/** Node type → shape, for `is()` narrowing and typed visitors. */
export interface NodeTypes {
  Program: Program;
  Literal: Literal;
  TemplateElement: TemplateElement;
  TemplateLiteral: TemplateLiteral;
  Identifier: Identifier;
  MemberExpression: MemberExpression;
  CallExpression: CallExpression;
  NewExpression: NewExpression;
  ConditionalExpression: ConditionalExpression;
  LogicalExpression: LogicalExpression;
  BinaryExpression: BinaryExpression;
  UnaryExpression: UnaryExpression;
  AssignmentExpression: AssignmentExpression;
  ArrayExpression: ArrayExpression;
  ObjectExpression: ObjectExpression;
  Property: Property;
  ImportDeclaration: ImportDeclaration;
  ImportSpecifier: ImportSpecifier;
  ImportExpression: ImportExpression;
  ExportNamedDeclaration: ExportNamedDeclaration;
  ExportSpecifier: ExportSpecifier;
  ExportAllDeclaration: ExportAllDeclaration;
  VariableDeclarator: VariableDeclarator;
  AssignmentPattern: AssignmentPattern;
  ExpressionStatement: ExpressionStatement;
  SwitchCase: SwitchCase;
  TSAsExpression: TSWrapperExpression;
  TSSatisfiesExpression: TSWrapperExpression;
  TSTypeAssertion: TSWrapperExpression;
  TSNonNullExpression: TSWrapperExpression;
  TSTypeReference: TSTypeReference;
  JSXIdentifier: JSXIdentifier;
  JSXNamespacedName: JSXNamespacedName;
  JSXAttribute: JSXAttribute;
  JSXSpreadAttribute: JSXSpreadAttribute;
  JSXMemberExpression: JSXMemberExpression;
  JSXOpeningElement: JSXOpeningElement;
  JSXExpressionContainer: JSXExpressionContainer;
  JSXText: JSXText;
}

export function is<K extends keyof NodeTypes>(node: Node | null | undefined, type: K): node is NodeTypes[K] {
  return node?.type === type;
}

const TS_WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'TSNonNullExpression']);

export function isTsWrapper(node: Node | null | undefined): node is TSWrapperExpression {
  return node !== null && node !== undefined && TS_WRAPPERS.has(node.type);
}

/** `x as T`, `x satisfies T`, `<T>x`, `x!` → `x` (repeatedly): the value is unchanged by a cast. */
export function unwrapTs(node: Node): Node {
  let current = node;
  while (isTsWrapper(current)) current = current.expression;
  return current;
}

/** The string value of a string Literal, or of a template literal without expressions. */
export function staticString(node: Node | null | undefined): string | undefined {
  if (is(node, 'Literal')) return typeof node.value === 'string' ? node.value : undefined;
  if (is(node, 'TemplateLiteral') && node.expressions.length === 0) {
    const [only] = node.quasis;
    return only?.value.cooked ?? undefined;
  }
  return undefined;
}

/** Name of an Identifier / JSXIdentifier / string-keyed property, else undefined. */
export function nameOf(node: Node | null | undefined): string | undefined {
  if (is(node, 'Identifier') || is(node, 'JSXIdentifier')) return node.name;
  if (is(node, 'Literal') && typeof node.value === 'string') return node.value;
  return undefined;
}

/** Name of a JSX attribute: `aria-label`, `onClick`, or `xlink:title` for namespaced names. */
export function attributeName(attribute: JSXAttribute): string {
  const { name } = attribute;
  return is(name, 'JSXNamespacedName') ? `${name.namespace.name}:${name.name.name}` : name.name;
}

/** Lowercase JSX tag names are intrinsic (DOM) elements; capitalized and member names are components. */
export function intrinsicTagName(opening: JSXOpeningElement): string | undefined {
  const { name } = opening;
  return is(name, 'JSXIdentifier') && /^[a-z]/.test(name.name) ? name.name : undefined;
}

/** `console.log` → ['console', 'log']; `a.b.c` → ['a', 'b', 'c']; anything non-static → undefined. */
export function memberPath(node: Node): string[] | undefined {
  if (is(node, 'Identifier')) return [node.name];
  if (is(node, 'MemberExpression')) {
    const object = memberPath(node.object);
    const property = node.computed ? staticString(node.property) : nameOf(node.property);
    return object && property !== undefined ? [...object, property] : undefined;
  }
  return undefined;
}

/** The called function's own name: `t(…)` → 't', `copy.t(…)` → 't', `new Foo.Error(…)` → 'Error'. */
export function calleeName(callee: Node): string | undefined {
  if (is(callee, 'Identifier')) return callee.name;
  if (is(callee, 'MemberExpression')) return callee.computed ? staticString(callee.property) : nameOf(callee.property);
  return undefined;
}

/**
 * Walks from `node` up through expression wrappers that pass a value through unchanged (TS casts,
 * `?:` branches, `&&`/`||`/`??`, string concatenation, template interpolation) and returns the first
 * ancestor that actually consumes the value, along with the direct child of that ancestor on the path.
 */
export function valueConsumer(node: Node): { readonly consumer: Node | null; readonly child: Node } {
  let child = node;
  let parent = node.parent ?? null;
  while (parent) {
    const passesThrough =
      isTsWrapper(parent) ||
      (is(parent, 'ConditionalExpression') && parent.test !== child) ||
      is(parent, 'LogicalExpression') ||
      (is(parent, 'BinaryExpression') && parent.operator === '+') ||
      is(parent, 'TemplateLiteral');
    if (!passesThrough) break;
    child = parent;
    parent = parent.parent ?? null;
  }
  return { consumer: parent, child };
}
