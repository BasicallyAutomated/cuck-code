/**
 * The arithmetic of block apps: what a stat computes ("hours * rate * (1 - discount / 100)"), what a button sets.
 * A tiny, closed language, parsed here and evaluated over numbers only: no strings, no property access, no calls
 * but the functions below, nothing that reaches the host (it is never `eval`). Shared by the validator (which
 * reports parse errors and unknown names precisely) and the UI library's renderer.
 *
 * Grammar (lowest precedence first):
 *   expression := comparison
 *   comparison := sum (('<' | '<=' | '>' | '>=' | '==' | '!=') sum)?      → 1 or 0
 *   sum        := product (('+' | '-') product)*
 *   product    := unary (('*' | '/' | '%') unary)*
 *   unary      := '-' unary | primary
 *   primary    := number | name | name '(' arguments ')' | '(' expression ')'
 * Names are the app's variable ids. Functions: min, max, round (to whole numbers, or `round(x, digits)`), floor,
 * ceil, abs, if(condition, then, else) (condition non-zero = true).
 */
import { APP_LIMITS } from './app-document.ts';

export type AppExpressionNode =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'name'; readonly name: string; readonly at: number }
  | { readonly kind: 'negate'; readonly operand: AppExpressionNode }
  | {
      readonly kind: 'binary';
      readonly op: BinaryOp;
      readonly left: AppExpressionNode;
      readonly right: AppExpressionNode;
    }
  | { readonly kind: 'call'; readonly name: AppFunctionName; readonly args: readonly AppExpressionNode[] };

type BinaryOp = '+' | '-' | '*' | '/' | '%' | '<' | '<=' | '>' | '>=' | '==' | '!=';

/** The functions an expression may call, with how many arguments each takes. */
export const APP_FUNCTIONS = {
  min: { min: 1, max: 20 },
  max: { min: 1, max: 20 },
  round: { min: 1, max: 2 },
  floor: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
  if: { min: 3, max: 3 },
} as const;

export type AppFunctionName = keyof typeof APP_FUNCTIONS;

const isFunctionName = (name: string): name is AppFunctionName => Object.hasOwn(APP_FUNCTIONS, name);

/** A parse failure: where (0-based character) and what, worded for the model and the builder. */
export interface AppExpressionError {
  readonly at: number;
  readonly message: string;
}

export type AppExpressionParse =
  { readonly ok: true; readonly node: AppExpressionNode } | { readonly ok: false; readonly error: AppExpressionError };

const MAX_NESTING = 32;

interface Token {
  readonly kind: 'number' | 'name' | 'op' | 'end';
  readonly text: string;
  readonly at: number;
}

class ParseError extends Error {
  readonly at: number;
  readonly detail: string;
  constructor(at: number, detail: string) {
    super(detail);
    this.at = at;
    this.detail = detail;
  }
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const char = source[at] ?? '';
    if (/\s/.test(char)) {
      at += 1;
      continue;
    }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(source.slice(at));
    if (number) {
      tokens.push({ kind: 'number', text: number[0], at });
      at += number[0].length;
      continue;
    }
    const name = /^[A-Za-z][A-Za-z0-9_]*/.exec(source.slice(at));
    if (name) {
      tokens.push({ kind: 'name', text: name[0], at });
      at += name[0].length;
      continue;
    }
    const op = /^(?:<=|>=|==|!=|[-+*/%()<>,])/.exec(source.slice(at));
    if (op) {
      tokens.push({ kind: 'op', text: op[0], at });
      at += op[0].length;
      continue;
    }
    throw new ParseError(at, `unexpected character "${char}"`);
  }
  tokens.push({ kind: 'end', text: '', at: source.length });
  return tokens;
}

/** Parses an expression (it does not check names: the validator does, against the app's variables). */
export function parseAppExpression(source: string): AppExpressionParse {
  if (source.length > APP_LIMITS.expression) {
    return {
      ok: false,
      error: { at: APP_LIMITS.expression, message: `longer than ${String(APP_LIMITS.expression)} characters` },
    };
  }
  if (source.trim() === '') return { ok: false, error: { at: 0, message: 'empty expression' } };
  try {
    const tokens = tokenize(source);
    let index = 0;
    let depth = 0;
    const peek = (): Token => tokens[index] ?? { kind: 'end', text: '', at: source.length };
    const next = (): Token => {
      const token = peek();
      index += 1;
      return token;
    };
    const expect = (text: string): void => {
      const token = next();
      if (token.text !== text) {
        throw new ParseError(token.at, `expected "${text}" but found ${describe(token)}`);
      }
    };
    const nested = <T>(at: number, parse: () => T): T => {
      depth += 1;
      if (depth > MAX_NESTING) throw new ParseError(at, 'nested too deeply');
      const result = parse();
      depth -= 1;
      return result;
    };

    const primary = (): AppExpressionNode => {
      const token = next();
      if (token.kind === 'number') return { kind: 'number', value: Number(token.text) };
      if (token.kind === 'name') {
        if (peek().text !== '(') return { kind: 'name', name: token.text, at: token.at };
        if (!isFunctionName(token.text)) {
          throw new ParseError(
            token.at,
            `unknown function "${token.text}"; functions: ${Object.keys(APP_FUNCTIONS).join(', ')}`,
          );
        }
        const name = token.text;
        next();
        const args: AppExpressionNode[] = [];
        if (peek().text !== ')') {
          args.push(nested(token.at, comparison));
          while (peek().text === ',') {
            next();
            args.push(nested(token.at, comparison));
          }
        }
        expect(')');
        const arity = APP_FUNCTIONS[name];
        if (args.length < arity.min || args.length > arity.max) {
          const wanted = arity.min === arity.max ? String(arity.min) : `${String(arity.min)} to ${String(arity.max)}`;
          throw new ParseError(token.at, `${name}() takes ${wanted} arguments, got ${String(args.length)}`);
        }
        return { kind: 'call', name, args };
      }
      if (token.text === '(') {
        const inner = nested(token.at, comparison);
        expect(')');
        return inner;
      }
      throw new ParseError(token.at, `expected a number, a variable or "(" but found ${describe(token)}`);
    };
    const unary = (): AppExpressionNode => {
      if (peek().text === '-') {
        const token = next();
        return { kind: 'negate', operand: nested(token.at, unary) };
      }
      return primary();
    };
    const binary =
      (ops: readonly string[], operand: () => AppExpressionNode, once = false) =>
      (): AppExpressionNode => {
        let left = operand();
        while (ops.includes(peek().text)) {
          const op = next().text as BinaryOp;
          left = { kind: 'binary', op, left, right: operand() };
          if (once) break;
        }
        return left;
      };
    const product = binary(['*', '/', '%'], unary);
    const sum = binary(['+', '-'], product);
    const comparison = binary(['<', '<=', '>', '>=', '==', '!='], sum, true);

    const node = comparison();
    const rest = peek();
    if (rest.kind !== 'end') throw new ParseError(rest.at, `unexpected ${describe(rest)}`);
    return { ok: true, node };
  } catch (error) {
    if (error instanceof ParseError) return { ok: false, error: { at: error.at, message: error.detail } };
    throw error;
  }
}

function describe(token: Token): string {
  return token.kind === 'end' ? 'the end' : `"${token.text}"`;
}

/** The variable names an expression reads, each once, with where it first appears. */
export function namesIn(node: AppExpressionNode): { readonly name: string; readonly at: number }[] {
  const found = new Map<string, number>();
  const visit = (current: AppExpressionNode): void => {
    switch (current.kind) {
      case 'name':
        if (!found.has(current.name)) found.set(current.name, current.at);
        break;
      case 'negate':
        visit(current.operand);
        break;
      case 'binary':
        visit(current.left);
        visit(current.right);
        break;
      case 'call':
        current.args.forEach(visit);
        break;
      case 'number':
        break;
    }
  };
  visit(node);
  return [...found].map(([name, at]) => ({ name, at }));
}

const truth = (value: number): number => (value === 0 || Number.isNaN(value) ? 0 : 1);

/**
 * The expression's value with `lookup` giving each name's number. An unknown name counts as 0, a division by zero
 * gives 0 (an app shows a number, never Infinity or NaN).
 */
export function evaluateAppExpression(node: AppExpressionNode, lookup: (name: string) => number | undefined): number {
  const value = evaluate(node, lookup);
  return Number.isFinite(value) ? value : 0;
}

function evaluate(node: AppExpressionNode, lookup: (name: string) => number | undefined): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'name':
      return lookup(node.name) ?? 0;
    case 'negate':
      return -evaluate(node.operand, lookup);
    case 'call': {
      const args = node.args.map((arg) => evaluate(arg, lookup));
      const [first = 0, second = 0, third = 0] = args;
      switch (node.name) {
        case 'min':
          return Math.min(...args);
        case 'max':
          return Math.max(...args);
        case 'round': {
          const factor = 10 ** Math.max(0, Math.min(10, Math.trunc(second)));
          return Math.round(first * factor) / factor;
        }
        case 'floor':
          return Math.floor(first);
        case 'ceil':
          return Math.ceil(first);
        case 'abs':
          return Math.abs(first);
        case 'if':
          return truth(first) === 1 ? second : third;
      }
      break;
    }
    case 'binary': {
      const left = evaluate(node.left, lookup);
      const right = evaluate(node.right, lookup);
      switch (node.op) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          return right === 0 ? 0 : left / right;
        case '%':
          return right === 0 ? 0 : left % right;
        case '<':
          return left < right ? 1 : 0;
        case '<=':
          return left <= right ? 1 : 0;
        case '>':
          return left > right ? 1 : 0;
        case '>=':
          return left >= right ? 1 : 0;
        case '==':
          return left === right ? 1 : 0;
        case '!=':
          return left !== right ? 1 : 0;
      }
    }
  }
  return 0;
}
