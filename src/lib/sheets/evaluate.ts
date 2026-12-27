/**
 * Evaluates a parsed formula against a context that reads cells (the Workbook supplies it). Operators coerce like
 * Excel: arithmetic reads text that looks like a number ("3" + 1 is 4) and an empty cell as 0, `&` writes numbers
 * as text, comparisons order numbers < text < booleans and compare text case-insensitively. Errors propagate,
 * left operand first. A reference or range written as a function argument reaches the function as a range (so
 * ROW(A5) and SUM(A1:B3) know where they point); anywhere else a reference is its cell's value, and a range of
 * more than one cell is #VALUE! (no implicit intersection, no spilled arrays).
 *
 * Environment-neutral (main thread and workers).
 */
import { normalizeRange } from './address.ts';
import { getFunction, type FnArg, type FnContext, type RangeArg } from './functions/index.ts';
import { compareSameType, scalar, toNumber, toText } from './functions/args.ts';
import type { FormulaAst, RefPoint } from './parse.ts';
import { compareText, isSheetError, sheetError, type CellValue } from './values.ts';

export interface EvaluationContext {
  /** The sheet and cell the formula belongs to. */
  readonly sheetId: string;
  readonly row: number;
  readonly col: number;
  /** The id of the sheet a reference names (any case), or null when no sheet has that name. */
  readonly resolveSheet: (name: string) => string | null;
  /** A cell's current value (empty: null). */
  readonly cell: (sheetId: string, row: number, col: number) => CellValue;
  readonly now: () => Date;
}

const VALUE = sheetError('#VALUE!');
const REF = sheetError('#REF!');
const NAME = sheetError('#NAME?');
const NUM = sheetError('#NUM!');
const DIV = sheetError('#DIV/0!');

function sheetOf(name: string | null, ctx: EvaluationContext): string | null {
  return name === null ? ctx.sheetId : ctx.resolveSheet(name);
}

function readRange(sheetId: string, start: RefPoint, end: RefPoint, ctx: EvaluationContext): RangeArg {
  const range = normalizeRange(start, end);
  const values: CellValue[][] = [];
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    const line: CellValue[] = [];
    for (let col = range.start.col; col <= range.end.col; col += 1) line.push(ctx.cell(sheetId, row, col));
    values.push(line);
  }
  return { kind: 'range', sheetId, range, values };
}

/** An argument: references stay ranges (one cell or many); everything else is evaluated to a value. */
function evaluateArg(ast: FormulaAst, ctx: EvaluationContext): FnArg {
  switch (ast.type) {
    case 'ref': {
      const sheetId = sheetOf(ast.sheet, ctx);
      return sheetId === null ? REF : readRange(sheetId, ast.point, ast.point, ctx);
    }
    case 'range': {
      const sheetId = sheetOf(ast.sheet, ctx);
      return sheetId === null ? REF : readRange(sheetId, ast.start, ast.end, ctx);
    }
    case 'group':
      return ast.inner.type === 'ref' || ast.inner.type === 'range' ? evaluateArg(ast.inner, ctx) : evaluate(ast, ctx);
    case 'missing':
      return null;
    default:
      return evaluate(ast, ctx);
  }
}

function compareForOperator(a: CellValue, b: CellValue): number {
  const left = a ?? (typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0);
  const right = b ?? (typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0);
  const same = compareSameType(left, right);
  if (same !== null) return typeof left === 'string' && typeof right === 'string' ? compareText(left, right) : same;
  const rank = (value: CellValue): number => (typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2);
  return rank(left) - rank(right);
}

const checked = (value: number): CellValue => (Number.isFinite(value) ? value : NUM);

function binary(op: string, a: CellValue, b: CellValue): CellValue {
  if (isSheetError(a)) return a;
  if (isSheetError(b)) return b;
  if (op === '&') {
    const x = toText(a);
    const y = toText(b);
    if (isSheetError(x)) return x;
    return isSheetError(y) ? y : x + y;
  }
  if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    const order = compareForOperator(a, b);
    switch (op) {
      case '=':
        return order === 0;
      case '<>':
        return order !== 0;
      case '<':
        return order < 0;
      case '>':
        return order > 0;
      case '<=':
        return order <= 0;
      default:
        return order >= 0;
    }
  }
  const x = toNumber(a);
  if (isSheetError(x)) return x;
  const y = toNumber(b);
  if (isSheetError(y)) return y;
  switch (op) {
    case '+':
      return checked(x + y);
    case '-':
      return checked(x - y);
    case '*':
      return checked(x * y);
    case '/':
      return y === 0 ? DIV : checked(x / y);
    case '^':
      if (x === 0 && y === 0) return NUM;
      if (x === 0 && y < 0) return DIV;
      return checked(x ** y);
    default:
      return VALUE;
  }
}

function call(name: string, args: readonly FormulaAst[], ctx: EvaluationContext): CellValue {
  const spec = getFunction(name);
  if (spec === undefined) return NAME;
  if (args.length < spec.minArgs || args.length > spec.maxArgs) return VALUE;
  const fnContext: FnContext = { sheetId: ctx.sheetId, row: ctx.row, col: ctx.col, now: ctx.now };
  let result: CellValue;
  if (spec.lazy === true) {
    result = spec.evaluate(
      args.map((arg) => () => evaluateArg(arg, ctx)),
      fnContext,
    );
  } else {
    const values = args.map((arg) => evaluateArg(arg, ctx));
    if (spec.acceptsErrors !== true) {
      for (const value of values) if (isSheetError(value)) return value;
    }
    result = spec.evaluate(values, fnContext);
  }
  return typeof result === 'number' && !Number.isFinite(result) ? NUM : result;
}

/** A formula's value (a range result of one cell is that cell; of more, #VALUE!). */
export function evaluate(ast: FormulaAst, ctx: EvaluationContext): CellValue {
  switch (ast.type) {
    case 'number':
      return ast.value;
    case 'string':
      return ast.value;
    case 'boolean':
      return ast.value;
    case 'error':
      return sheetError(ast.code);
    case 'missing':
      return null;
    case 'name':
      return NAME;
    case 'ref':
    case 'range':
      return scalar(evaluateArg(ast, ctx));
    case 'group':
      return evaluate(ast.inner, ctx);
    case 'call':
      return call(ast.name, ast.args, ctx);
    case 'unary': {
      const value = evaluate(ast.operand, ctx);
      if (isSheetError(value)) return value;
      const number = toNumber(value);
      if (isSheetError(number)) return number;
      return ast.op === '-' ? -number : number;
    }
    case 'percent': {
      const value = evaluate(ast.operand, ctx);
      if (isSheetError(value)) return value;
      const number = toNumber(value);
      return isSheetError(number) ? number : number / 100;
    }
    case 'binary':
      return binary(ast.op, evaluate(ast.left, ctx), evaluate(ast.right, ctx));
  }
}

/** What a cell with this formula shows: as `evaluate`, with an empty result shown as 0 (`=A1` of an empty A1). */
export function evaluateFormula(ast: FormulaAst, ctx: EvaluationContext): CellValue {
  return evaluate(ast, ctx) ?? 0;
}
