/**
 * Typed rule authoring on top of the `eslint` package types, plus the optional type-aware helpers.
 *
 * Rules are written against the local node shapes in ./ast.ts and cast to `Rule.RuleModule` exactly
 * once, here. Type information is used only to *narrow* reports (never to widen them), so every rule
 * behaves sensibly without a TS program (plain RuleTester cases, root JS configs).
 */
import type { Rule } from 'eslint';
import ts from 'typescript';
import type { Node, NodeTypes, Position } from './ast.ts';

/** Splits a whitespace-separated word list — keeps the long name tables in the rules compact and diffable. */
export const words = (list: string): string[] => list.trim().split(/\s+/);

export type Visitors = { readonly [K in keyof NodeTypes]?: (node: NodeTypes[K]) => void };

export interface ScopeDefinition {
  readonly type: string;
  /** The declared identifier. */
  readonly name: Node;
  /** VariableDeclarator, function (for parameters), ImportSpecifier, … */
  readonly node: Node;
  readonly parent?: Node | null;
}
export interface ScopeVariable {
  readonly name: string;
  readonly defs: readonly ScopeDefinition[];
}
export interface Scope {
  readonly upper: Scope | null;
  readonly set: ReadonlyMap<string, ScopeVariable>;
}

interface ParserServices {
  readonly program?: ts.Program | null;
  readonly esTreeNodeToTSNodeMap?: { get(node: Node): ts.Node | undefined };
}

export interface ReportDescriptor {
  readonly node?: Node;
  readonly loc?: { readonly start: Position; readonly end: Position };
  readonly messageId: string;
  readonly data?: Readonly<Record<string, string>>;
}

export interface RuleContext<Options extends readonly unknown[]> {
  readonly filename: string;
  readonly cwd: string;
  /** Already merged with `meta.defaultOptions` by ESLint. */
  readonly options: Options;
  readonly sourceCode: {
    readonly text: string;
    readonly parserServices?: ParserServices | null;
    getScope(node: Node): Scope;
    getLocFromIndex(index: number): Position;
  };
  report(descriptor: ReportDescriptor): void;
}

export interface LocalRule<Options extends readonly unknown[]> {
  readonly meta: Rule.RuleMetaData & { readonly defaultOptions?: Options };
  create(context: RuleContext<Options>): Visitors;
}

export function defineRule<Options extends readonly unknown[]>(rule: LocalRule<Options>): Rule.RuleModule {
  // The local Node/RuleContext shapes are structural subsets of what ESLint passes at runtime.
  return rule as unknown as Rule.RuleModule;
}

/** Resolves an identifier through the scope chain (no implicit globals). */
export function findVariable(scope: Scope, name: string): ScopeVariable | undefined {
  for (let current: Scope | null = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable;
  }
  return undefined;
}

export interface TypeInfo {
  readonly checker: ts.TypeChecker;
  tsNode(node: Node): ts.Node | undefined;
}

/** Type information when the file was parsed with a TS program (projectService), else undefined. */
export function typeInfo(context: RuleContext<readonly unknown[]>): TypeInfo | undefined {
  const services = context.sourceCode.parserServices;
  const program = services?.program;
  const map = services?.esTreeNodeToTSNodeMap;
  if (!program || !map) return undefined;
  const checker = program.getTypeChecker();
  return { checker, tsNode: (node) => map.get(node) };
}

const STRING_LIKE = ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping;
const ANY_VALUE = ts.TypeFlags.Any | ts.TypeFlags.Unknown;
/** Types known only through their declared constraint: `T`, `keyof T`, `T[K]`, `T extends U ? X : Y`. */
const GENERIC = ts.TypeFlags.TypeVariable | ts.TypeFlags.Index | ts.TypeFlags.Conditional | ts.TypeFlags.Substitution;

/**
 * Flattens unions and replaces every generic part by its declared constraint, so `T extends 'sm' | 'md'`
 * reads as `'sm' | 'md'` and `T extends string` as `string`. Undefined for an unconstrained type
 * parameter: it admits anything.
 */
function expandTypes(checker: ts.TypeChecker, types: readonly ts.Type[], depth = 0): ts.Type[] | undefined {
  if (depth > 8) return undefined;
  const parts: ts.Type[] = [];
  for (const type of types) {
    let inner: readonly ts.Type[] | undefined = [type];
    if (type.flags & GENERIC) {
      const constraint = checker.getBaseConstraintOfType(type);
      inner = constraint && constraint !== type ? expandTypes(checker, [constraint], depth + 1) : undefined;
    } else if (type.isUnion()) {
      inner = expandTypes(checker, type.types, depth + 1);
    }
    if (!inner) return undefined;
    parts.push(...inner);
  }
  return parts;
}

/**
 * True when `value` is one of the string literals the parts enumerate and none admits other strings:
 * `'sm' | 'md'`, or `boolean | 'smooth' | (() => void)`. `string`, `CopyText` (a branded string),
 * `ReactNode`, template literal types, `any` and `unknown` never qualify.
 */
function enumerates(parts: readonly ts.Type[], value: string): boolean {
  let listed = false;
  for (const part of parts) {
    if (part.isStringLiteral()) listed ||= part.value === value;
    else if (part.flags & (STRING_LIKE | ANY_VALUE)) return false;
    else if (part.isIntersection() && part.types.some((member) => (member.flags & STRING_LIKE) !== 0)) return false;
  }
  return listed;
}

type SlotStep =
  | { readonly kind: 'property'; readonly name: string }
  /** `index` picks the member of a tuple; undefined for rest arguments. */
  | { readonly kind: 'element'; readonly index?: number }
  | { readonly kind: 'return' };

interface Slot {
  readonly types: readonly ts.Type[];
  /** From the root type down to the value: `items={[{ label: 'x' }]}` → property items, element, property label. */
  readonly steps: readonly SlotStep[];
}

function propertyNameText(name: ts.Node): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isJsxNamespacedName(name)) return `${name.namespace.text}:${name.name.text}`;
  if (ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression)) return name.expression.text;
  return undefined;
}

/**
 * The declared type of argument `index` of a call / `new` / JSX element (props are argument 0).
 *
 * When the callee declares its OWN type parameters and the call does not spell them out, the
 * instantiated signature cannot be trusted: TypeScript infers the type arguments from the very values
 * being checked (`Object.freeze`, `<const T>` helpers, `<T extends string>` props would type every
 * literal as itself). The parameter's declared type is used instead, so a type parameter only counts
 * through its constraint. Otherwise (no own type parameters, explicit type arguments, or type
 * parameters bound by the receiver such as `Map<K, V>.set`) the resolved signature is exact.
 */
function argumentSlot(
  checker: ts.TypeChecker,
  call: ts.CallLikeExpression,
  index: number,
  steps: readonly SlotStep[],
): Slot | undefined {
  const signature = checker.getResolvedSignature(call);
  if (!signature) return undefined;
  const declaration = signature.getDeclaration() as ts.SignatureDeclaration | ts.JSDocSignature | undefined;
  if (!declaration || ts.isJSDocSignature(declaration)) return undefined;
  const typeArguments = 'typeArguments' in call ? call.typeArguments : undefined;
  const { parameters } = declaration;
  const last = parameters.at(-1);
  const isRest = last?.dotDotDotToken !== undefined && index >= parameters.length - 1;

  let type: ts.Type | undefined;
  if ((declaration.typeParameters?.length ?? 0) > 0 && (typeArguments?.length ?? 0) === 0) {
    const parameter = isRest ? last : parameters[index];
    if (parameter)
      type = parameter.type ? checker.getTypeFromTypeNode(parameter.type) : checker.getTypeAtLocation(parameter);
  } else {
    const symbols = signature.getParameters();
    const symbol = isRest ? symbols.at(-1) : symbols[index];
    if (symbol) type = checker.getTypeOfSymbol(symbol);
  }
  if (!type) return undefined;
  return { types: [type], steps: isRest ? [{ kind: 'element' }, ...steps] : steps };
}

/**
 * Walks up from a value to the position that declares its type: an annotated variable / property /
 * parameter / return, a cast, an assignment target, or a call / JSX argument (see argumentSlot). Passes
 * through `?:`, `&&` / `||` / `??`, parentheses, `as const`, object properties, array elements and
 * returned values, recording each step. Undefined when nothing declares a type.
 */
function slotOf(checker: ts.TypeChecker, start: ts.Node): Slot | undefined {
  const steps: SlotStep[] = [];
  const declared = (typeNode: ts.TypeNode): Slot => ({ types: [checker.getTypeFromTypeNode(typeNode)], steps });
  let child: ts.Node = start;
  let parent: ts.Node = start.parent;
  // Every statement ends the walk below; the SourceFile check is the backstop.
  while (!ts.isSourceFile(parent)) {
    if (ts.isConditionalExpression(parent)) {
      if (parent.condition === child) return undefined;
    } else if (ts.isBinaryExpression(parent)) {
      const operator = parent.operatorToken.kind;
      if (operator === ts.SyntaxKind.EqualsToken && parent.right === child) {
        return { types: [checker.getTypeAtLocation(parent.left)], steps };
      }
      const passesThrough =
        operator === ts.SyntaxKind.QuestionQuestionToken ||
        operator === ts.SyntaxKind.BarBarToken ||
        operator === ts.SyntaxKind.AmpersandAmpersandToken;
      if (!passesThrough) return undefined;
    } else if (ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent) || ts.isTypeAssertionExpression(parent)) {
      if (!ts.isConstTypeReference(parent.type)) return declared(parent.type);
    } else if (ts.isPropertyAssignment(parent)) {
      const name = propertyNameText(parent.name);
      if (parent.initializer !== child || name === undefined) return undefined;
      steps.unshift({ kind: 'property', name });
    } else if (ts.isArrayLiteralExpression(parent)) {
      steps.unshift({ kind: 'element', index: parent.elements.indexOf(child as ts.Expression) });
    } else if (ts.isJsxAttribute(parent)) {
      const name = propertyNameText(parent.name);
      if (name === undefined) return undefined;
      steps.unshift({ kind: 'property', name });
      return argumentSlot(checker, parent.parent.parent, 0, steps);
    } else if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      const index = parent.arguments?.indexOf(child as ts.Expression) ?? -1;
      return index < 0 ? undefined : argumentSlot(checker, parent, index, steps);
    } else if (ts.isArrowFunction(parent)) {
      if (parent.body !== child) return undefined;
      if (parent.type) return declared(parent.type);
      steps.unshift({ kind: 'return' });
    } else if (ts.isReturnStatement(parent)) {
      const fn: ts.SignatureDeclaration | undefined = ts.findAncestor(parent, ts.isFunctionLike);
      if (!fn) return undefined;
      if (fn.type) return declared(fn.type);
      if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return undefined;
      steps.unshift({ kind: 'return' });
      child = fn;
      parent = fn.parent;
      continue;
    } else if (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isParameter(parent)) {
      return parent.initializer === child && parent.type ? declared(parent.type) : undefined;
    } else if (
      !ts.isParenthesizedExpression(parent) &&
      !ts.isNonNullExpression(parent) &&
      !ts.isJsxExpression(parent) &&
      !ts.isObjectLiteralExpression(parent)
    ) {
      return undefined;
    }
    child = parent;
    parent = parent.parent;
  }
  return undefined;
}

/** `T` of `Iterable<T>` / `IterableIterator<T>` (what `new Set(…)` / `new Map(…)` overloads take). */
function iteratedType(checker: ts.TypeChecker, type: ts.Type): ts.Type | undefined {
  const name = type.getSymbol()?.getName();
  if (name !== 'Iterable' && name !== 'IterableIterator' && name !== 'AsyncIterable') return undefined;
  const isReference =
    (type.flags & ts.TypeFlags.Object) !== 0 && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;
  return isReference ? checker.getTypeArguments(type as ts.TypeReference)[0] : undefined;
}

function stepInto(checker: ts.TypeChecker, types: readonly ts.Type[], step: SlotStep): ts.Type[] | undefined {
  const parts = expandTypes(checker, types);
  if (!parts) return undefined;
  const next: ts.Type[] = [];
  for (const part of parts) {
    if (step.kind === 'property') {
      const property = checker.getPropertyOfType(part, step.name);
      const type = property ? checker.getTypeOfSymbol(property) : part.getStringIndexType();
      if (type) next.push(type);
    } else if (step.kind === 'element') {
      // A tuple slot is its own member (`[string, Mode]`), not the union of all members.
      const member =
        checker.isTupleType(part) && step.index !== undefined
          ? checker.getTypeArguments(part as ts.TypeReference)[step.index]
          : undefined;
      const type = member ?? part.getNumberIndexType() ?? iteratedType(checker, part);
      if (type) next.push(type);
    } else {
      for (const signature of part.getCallSignatures()) next.push(signature.getReturnType());
    }
  }
  return next.length > 0 ? next : undefined;
}

/**
 * The types a value's position DECLARES — the prop type for a JSX attribute value, the parameter type
 * for an argument, the annotation of a variable — descended through object properties, array elements
 * and returned values, with generics replaced by their constraints. Unlike `getContextualType`, it never
 * lets the value's own literal type flow back in through type-argument inference.
 */
export function declaredTypes(info: TypeInfo, node: Node): readonly ts.Type[] | undefined {
  const start = info.tsNode(node);
  const slot = start && slotOf(info.checker, start);
  if (!slot) return undefined;
  let types: readonly ts.Type[] | undefined = slot.types;
  for (const step of slot.steps) types = types && stepInto(info.checker, types, step);
  return types && expandTypes(info.checker, types);
}

/**
 * True when the type declared for `node`'s position enumerates `value` and admits no other strings — a
 * token picked from a declared set (`size?: 'sm' | 'md'`), never free text.
 */
export function isDeclaredToken(info: TypeInfo, node: Node, value: string): boolean {
  const parts = declaredTypes(info, node);
  return parts !== undefined && enumerates(parts, value);
}

/** Names of the declared types (interface / alias), e.g. `CSSProperties` for a style object. */
export function declaredTypeNames(info: TypeInfo, node: Node): Set<string> {
  const names = new Set<string>();
  for (const type of declaredTypes(info, node) ?? []) {
    const symbol = type.aliasSymbol ?? type.getSymbol();
    if (symbol) names.add(symbol.getName());
  }
  return names;
}

const NULLISH = ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void;

/**
 * Every string / number literal a value of `type` can be, as strings (`-1 | undefined` → ['-1']), and
 * whether it can also be something else (`number`, `string`, an object, …). Nullish parts are ignored:
 * an omitted attribute is not a value.
 */
export function literalValues(type: ts.Type): { readonly values: string[]; readonly open: boolean } {
  const values: string[] = [];
  let open = false;
  for (const part of type.isUnion() ? type.types : [type]) {
    if (part.isStringLiteral() || part.isNumberLiteral()) values.push(String(part.value));
    else if (!(part.flags & NULLISH)) open = true;
  }
  return { values, open };
}

/** Every string literal a type can be (through unions), and whether it also admits arbitrary strings. */
export function stringLiterals(type: ts.Type): { readonly values: string[]; readonly open: boolean } {
  const values: string[] = [];
  let open = false;
  for (const part of type.isUnion() ? type.types : [type]) {
    if (part.isStringLiteral()) values.push(part.value);
    else if (part.flags & (STRING_LIKE | ANY_VALUE)) open = true;
  }
  return { values, open };
}

/** The type of an expression as written, e.g. `-1 | undefined` for a `tabIndex` prop passed through. */
export function expressionType(info: TypeInfo, node: Node): ts.Type | undefined {
  const tsNode = info.tsNode(node);
  return tsNode ? info.checker.getTypeAtLocation(tsNode) : undefined;
}
