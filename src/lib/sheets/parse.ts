/**
 * The formula language: a tokenizer and a recursive-descent parser for Excel-style formulas, and the printer that
 * writes an AST back as canonical text (`formatFormula`). Input is the formula WITHOUT its leading `=`.
 *
 * What it reads: numbers (`1`, `2.5`, `1e3`, `.5`), text (`"say ""hi"""`), TRUE/FALSE, error literals (`#REF!`),
 * cell references with `$` marks (`B3`, `$B$3`), ranges (`A1:B3`), references on another sheet (`Sheet2!A1`,
 * `'My sheet'!A1:B2`, quotes doubled inside), function calls (names any case, dots allowed: `T.TEST`; empty
 * arguments allowed: `IF(A1,,2)`; `,` or `;` between arguments), parentheses, and the operators in Excel's
 * precedence, tightest first: `:` (range), unary `-`/`+`, `%` (postfix), `^`, `*` `/`, `+` `-`, `&`, and the
 * comparisons `=` `<>` `<` `>` `<=` `>=`. Binary operators are left-associative (`2^3^2` is 64, as in Excel);
 * negation binds tighter than `^` (`-2^2` is 4). Spaces between tokens are ignored.
 *
 * Environment-neutral (main thread and workers).
 */
import { columnIndex, columnName, MAX_ROWS } from './address.ts';
import type { SheetErrorCode } from './values.ts';

/** One corner of a reference: 0-based, with its `$` marks. */
export interface RefPoint {
  readonly row: number;
  readonly col: number;
  readonly rowAbs: boolean;
  readonly colAbs: boolean;
}

export type BinaryOperator = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=';

export type FormulaAst =
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'string'; readonly value: string }
  | { readonly type: 'boolean'; readonly value: boolean }
  | { readonly type: 'error'; readonly code: SheetErrorCode }
  /** `sheet` is the sheet NAME as written (null: the formula's own sheet). */
  | { readonly type: 'ref'; readonly sheet: string | null; readonly point: RefPoint }
  | { readonly type: 'range'; readonly sheet: string | null; readonly start: RefPoint; readonly end: RefPoint }
  /** `name` upper-cased. */
  | { readonly type: 'call'; readonly name: string; readonly args: readonly FormulaAst[] }
  /** An empty argument (`IF(A1,,2)`): evaluates to an empty value. */
  | { readonly type: 'missing' }
  /** A bare name that is not a reference or a function (`=foo`): evaluates to #NAME?. */
  | { readonly type: 'name'; readonly name: string }
  | { readonly type: 'unary'; readonly op: '-' | '+'; readonly operand: FormulaAst }
  | { readonly type: 'percent'; readonly operand: FormulaAst }
  | { readonly type: 'binary'; readonly op: BinaryOperator; readonly left: FormulaAst; readonly right: FormulaAst }
  /** Parentheses, kept so the printed formula reads as written. */
  | { readonly type: 'group'; readonly inner: FormulaAst };

export type ParseResult =
  { readonly ok: true; readonly ast: FormulaAst } | { readonly ok: false; readonly message: string };

/** Whether a cell input is a formula: `=` and at least one more character. */
export function isFormulaInput(input: string): boolean {
  return input.length > 1 && input.startsWith('=');
}

// ── Tokens ──────────────────────────────────────────────────────────────────────────────────────────

type Token =
  | { readonly kind: 'number'; readonly value: number; readonly at: number }
  | { readonly kind: 'string'; readonly value: string; readonly at: number }
  | { readonly kind: 'error'; readonly code: SheetErrorCode; readonly at: number }
  /** A word: a reference, a function name, TRUE/FALSE or a bare name. `call`: directly followed by `(`. */
  | { readonly kind: 'word'; readonly text: string; readonly call: boolean; readonly at: number }
  /** A sheet prefix (`Sheet2!`, `'My sheet'!`): the name, unquoted. */
  | { readonly kind: 'sheet'; readonly name: string; readonly at: number }
  | { readonly kind: 'op'; readonly op: string; readonly at: number }
  | { readonly kind: 'end'; readonly at: number };

class FormulaSyntaxError extends Error {}

const ERROR_LITERALS = ['#DIV/0!', '#NAME?', '#VALUE!', '#N/A', '#REF!', '#CIRC!', '#NUM!', '#ERROR!'] as const;
const OPERATORS = ['<=', '>=', '<>', '<', '>', '=', '+', '-', '*', '/', '^', '&', '%', '(', ')', ',', ';', ':'];
const WORD = /[A-Za-z0-9_.$]/;
const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i] ?? '';
    if (/\s/.test(char)) {
      i += 1;
      continue;
    }
    const at = i;
    if (char === '"') {
      let value = '';
      i += 1;
      for (;;) {
        if (i >= source.length) throw new FormulaSyntaxError(`unterminated text starting at ${String(at + 1)}`);
        const c = source[i];
        if (c === '"') {
          if (source[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        value += c ?? '';
        i += 1;
      }
      tokens.push({ kind: 'string', value, at });
      continue;
    }
    if (char === "'") {
      let name = '';
      i += 1;
      for (;;) {
        if (i >= source.length) throw new FormulaSyntaxError(`unterminated sheet name starting at ${String(at + 1)}`);
        const c = source[i];
        if (c === "'") {
          if (source[i + 1] === "'") {
            name += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        name += c ?? '';
        i += 1;
      }
      if (source[i] !== '!')
        throw new FormulaSyntaxError(`a quoted sheet name must be followed by ! at ${String(i + 1)}`);
      i += 1;
      tokens.push({ kind: 'sheet', name, at });
      continue;
    }
    if (char === '#') {
      const literal = ERROR_LITERALS.find((code) => source.slice(i, i + code.length).toUpperCase() === code);
      if (literal === undefined) throw new FormulaSyntaxError(`unknown error literal at ${String(at + 1)}`);
      i += literal.length;
      tokens.push({ kind: 'error', code: literal, at });
      continue;
    }
    const number = /[\d.]/.test(char) ? NUMBER.exec(source.slice(i)) : null;
    if (number !== null && !WORD.test(source[i + number[0].length] ?? ' ')) {
      i += number[0].length;
      tokens.push({ kind: 'number', value: Number(number[0]), at });
      continue;
    }
    if (WORD.test(char)) {
      let end = i;
      while (end < source.length && WORD.test(source[end] ?? '')) end += 1;
      const text = source.slice(i, end);
      i = end;
      if (source[i] === '!') {
        i += 1;
        tokens.push({ kind: 'sheet', name: text, at });
        continue;
      }
      tokens.push({ kind: 'word', text, call: source[i] === '(', at });
      continue;
    }
    const op = OPERATORS.find((candidate) => source.startsWith(candidate, i));
    if (op === undefined) throw new FormulaSyntaxError(`unexpected "${char}" at ${String(at + 1)}`);
    i += op.length;
    tokens.push({ kind: 'op', op, at });
  }
  tokens.push({ kind: 'end', at: source.length });
  return tokens;
}

const REF_WORD = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})$/;

function refPoint(text: string): RefPoint | null {
  const match = REF_WORD.exec(text);
  if (match === null) return null;
  const col = columnIndex(match[2] ?? '');
  const row = Number(match[4]) - 1;
  if (col < 0 || row < 0 || row >= MAX_ROWS) return null;
  return { row, col, rowAbs: match[3] === '$', colAbs: match[1] === '$' };
}

// ── Parser ──────────────────────────────────────────────────────────────────────────────────────────

class Parser {
  private index = 0;
  private readonly tokens: readonly Token[];

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.index] ?? { kind: 'end', at: 0 };
  }

  private next(): Token {
    const token = this.peek();
    this.index += 1;
    return token;
  }

  private isOp(op: string): boolean {
    const token = this.peek();
    return token.kind === 'op' && token.op === op;
  }

  private expectOp(op: string): void {
    const token = this.next();
    if (token.kind !== 'op' || token.op !== op)
      throw new FormulaSyntaxError(`expected "${op}" at ${String(token.at + 1)}`);
  }

  parse(): FormulaAst {
    const ast = this.comparison();
    const rest = this.peek();
    if (rest.kind !== 'end') throw new FormulaSyntaxError(`unexpected input at ${String(rest.at + 1)}`);
    return ast;
  }

  private binaryLevel(ops: readonly string[], operand: () => FormulaAst): FormulaAst {
    let left = operand();
    for (;;) {
      const token = this.peek();
      if (token.kind !== 'op' || !ops.includes(token.op)) return left;
      this.next();
      const right = operand();
      left = { type: 'binary', op: token.op as BinaryOperator, left, right };
    }
  }

  private comparison(): FormulaAst {
    return this.binaryLevel(['=', '<>', '<', '>', '<=', '>='], () => this.concat());
  }

  private concat(): FormulaAst {
    return this.binaryLevel(['&'], () => this.additive());
  }

  private additive(): FormulaAst {
    return this.binaryLevel(['+', '-'], () => this.multiplicative());
  }

  private multiplicative(): FormulaAst {
    return this.binaryLevel(['*', '/'], () => this.power());
  }

  private power(): FormulaAst {
    return this.binaryLevel(['^'], () => this.unary());
  }

  private unary(): FormulaAst {
    if (this.isOp('-') || this.isOp('+')) {
      const token = this.next() as { readonly op: '-' | '+' };
      return { type: 'unary', op: token.op, operand: this.unary() };
    }
    let operand = this.primary();
    while (this.isOp('%')) {
      this.next();
      operand = { type: 'percent', operand };
    }
    return operand;
  }

  private reference(sheet: string | null): FormulaAst {
    const token = this.next();
    const start = token.kind === 'word' && !token.call ? refPoint(token.text) : null;
    if (start === null) {
      if (sheet !== null && token.kind === 'error' && token.code === '#REF!') return { type: 'error', code: '#REF!' };
      throw new FormulaSyntaxError(`expected a cell reference at ${String(token.at + 1)}`);
    }
    if (!this.isOp(':')) return { type: 'ref', sheet, point: start };
    this.next();
    const endToken = this.next();
    const end = endToken.kind === 'word' && !endToken.call ? refPoint(endToken.text) : null;
    if (end === null) throw new FormulaSyntaxError(`expected the end of the range at ${String(endToken.at + 1)}`);
    return { type: 'range', sheet, start, end };
  }

  private primary(): FormulaAst {
    const token = this.peek();
    switch (token.kind) {
      case 'number':
        this.next();
        return { type: 'number', value: token.value };
      case 'string':
        this.next();
        return { type: 'string', value: token.value };
      case 'error':
        this.next();
        return { type: 'error', code: token.code };
      case 'sheet':
        this.next();
        return this.reference(token.name);
      case 'word': {
        if (token.call) return this.call();
        const upper = token.text.toUpperCase();
        if (upper === 'TRUE' || upper === 'FALSE') {
          this.next();
          return { type: 'boolean', value: upper === 'TRUE' };
        }
        if (refPoint(token.text) !== null) return this.reference(null);
        this.next();
        if (/^\d/.test(token.text))
          throw new FormulaSyntaxError(`unexpected "${token.text}" at ${String(token.at + 1)}`);
        return { type: 'name', name: token.text };
      }
      case 'op':
        if (token.op === '(') {
          this.next();
          const inner = this.comparison();
          this.expectOp(')');
          return { type: 'group', inner };
        }
        throw new FormulaSyntaxError(`unexpected "${token.op}" at ${String(token.at + 1)}`);
      case 'end':
        throw new FormulaSyntaxError('the formula ends too soon');
    }
  }

  private call(): FormulaAst {
    const name = (this.next() as { readonly text: string }).text.toUpperCase();
    this.expectOp('(');
    const args: FormulaAst[] = [];
    if (this.isOp(')')) {
      this.next();
      return { type: 'call', name, args };
    }
    for (;;) {
      if (this.isOp(',') || this.isOp(';') || this.isOp(')')) args.push({ type: 'missing' });
      else args.push(this.comparison());
      if (this.isOp(',') || this.isOp(';')) {
        this.next();
        continue;
      }
      this.expectOp(')');
      return { type: 'call', name, args };
    }
  }
}

/** Parses a formula (without its `=`). */
export function parseFormula(source: string): ParseResult {
  try {
    return { ok: true, ast: new Parser(tokenize(source)).parse() };
  } catch (error) {
    if (error instanceof FormulaSyntaxError) return { ok: false, message: error.message };
    throw error;
  }
}

// ── Printer ─────────────────────────────────────────────────────────────────────────────────────────

/** A sheet name needs quotes unless it is a plain word that cannot be read as a reference or a boolean. */
export function quoteSheetName(name: string): string {
  const plain = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && refPoint(name) === null && !/^(true|false)$/i.test(name);
  return plain ? name : `'${name.replaceAll("'", "''")}'`;
}

export function formatRefPoint(point: RefPoint): string {
  return `${point.colAbs ? '$' : ''}${columnName(point.col)}${point.rowAbs ? '$' : ''}${String(point.row + 1)}`;
}

const formatNumber = (value: number): string => {
  const text = String(value);
  return text.includes('e') ? text.replace('e+', 'E+').replace('e-', 'E-') : text;
};

/** The canonical text of a formula (without `=`): upper-case names, no spaces, `$` marks and quoting kept. */
export function formatFormula(ast: FormulaAst): string {
  switch (ast.type) {
    case 'number':
      return formatNumber(ast.value);
    case 'string':
      return `"${ast.value.replaceAll('"', '""')}"`;
    case 'boolean':
      return ast.value ? 'TRUE' : 'FALSE';
    case 'error':
      return ast.code;
    case 'ref':
      return `${ast.sheet === null ? '' : `${quoteSheetName(ast.sheet)}!`}${formatRefPoint(ast.point)}`;
    case 'range':
      return `${ast.sheet === null ? '' : `${quoteSheetName(ast.sheet)}!`}${formatRefPoint(ast.start)}:${formatRefPoint(ast.end)}`;
    case 'call':
      return `${ast.name}(${ast.args.map(formatFormula).join(',')})`;
    case 'missing':
      return '';
    case 'name':
      return ast.name;
    case 'unary':
      return `${ast.op}${formatFormula(ast.operand)}`;
    case 'percent':
      return `${formatFormula(ast.operand)}%`;
    case 'binary':
      return `${formatFormula(ast.left)}${ast.op}${formatFormula(ast.right)}`;
    case 'group':
      return `(${formatFormula(ast.inner)})`;
  }
}

/** Every node of `ast`, depth first (parents before children). */
export function* walkFormula(ast: FormulaAst): Generator<FormulaAst> {
  yield ast;
  switch (ast.type) {
    case 'call':
      for (const arg of ast.args) yield* walkFormula(arg);
      return;
    case 'unary':
    case 'percent':
      yield* walkFormula(ast.operand);
      return;
    case 'binary':
      yield* walkFormula(ast.left);
      yield* walkFormula(ast.right);
      return;
    case 'group':
      yield* walkFormula(ast.inner);
      return;
    default:
      return;
  }
}

/** Rebuilds `ast` bottom-up, replacing each reference node with what `map` answers (structure kept otherwise). */
export function mapReferences(
  ast: FormulaAst,
  map: (node: Extract<FormulaAst, { readonly type: 'ref' | 'range' }>) => FormulaAst,
): FormulaAst {
  switch (ast.type) {
    case 'ref':
    case 'range':
      return map(ast);
    case 'call':
      return { ...ast, args: ast.args.map((arg) => mapReferences(arg, map)) };
    case 'unary':
    case 'percent':
      return { ...ast, operand: mapReferences(ast.operand, map) };
    case 'binary':
      return { ...ast, left: mapReferences(ast.left, map), right: mapReferences(ast.right, map) };
    case 'group':
      return { ...ast, inner: mapReferences(ast.inner, map) };
    default:
      return ast;
  }
}
