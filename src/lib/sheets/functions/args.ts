/**
 * What a sheet function receives and the coercions every function shares: an argument is a value, or a RANGE (a
 * reference or a range written in the call: `SUM(A1:B3)`, `ISBLANK(A1)`), which carries its cells as a 2-D array
 * and where it is (ROW, COLUMN, INDEX need that). Coercions follow Excel: text that reads as a number counts in
 * arithmetic ("3" + 1 is 4), other text is #VALUE!; an empty cell is 0 or "" as needed; TRUE is 1.
 *
 * Criteria (COUNTIF, SUMIF, …): `">5"`, `"<=10"`, `"<>x"`, `"=x"`, `"x"`, a number or a boolean; text matches
 * case-insensitively with wildcards `*` (any run), `?` (one character) and `~` (escapes the next one).
 *
 * Environment-neutral (main thread and workers).
 */
import type { CellRange } from '../address.ts';
import { numberToText, parseCellInput } from '../format.ts';
import { compareText, isSheetError, sheetError, type CellValue, type SheetError } from '../values.ts';

/** A reference or range argument: its cells (rows of columns) and where they are. */
export interface RangeArg {
  readonly kind: 'range';
  readonly sheetId: string;
  readonly range: CellRange;
  readonly values: readonly (readonly CellValue[])[];
}

export type FnArg = CellValue | RangeArg;

/** What a function may know about where it runs. */
export interface FnContext {
  readonly sheetId: string;
  /** The cell being evaluated, 0-based. */
  readonly row: number;
  readonly col: number;
  /** The current instant (TODAY, NOW). */
  readonly now: () => Date;
}

export type FunctionCategory = 'math' | 'logic' | 'text' | 'date' | 'lookup' | 'info';

interface FunctionSpecBase {
  /** Upper-case name. */
  readonly name: string;
  readonly minArgs: number;
  readonly maxArgs: number;
  readonly category: FunctionCategory;
  /** One English line for "explain this formula", completing "<NAME> …" ("adds the numbers"). */
  readonly summary: string;
  /** Recalculated by `recalculateAll` even when nothing it reads changed (TODAY, NOW). */
  readonly volatile?: boolean;
}

/**
 * A function whose arguments are evaluated first. A scalar error argument is returned before `evaluate` runs
 * unless `acceptsErrors` (ISERROR, ISNA…); errors inside ranges reach `evaluate`.
 */
export interface EagerFunctionSpec extends FunctionSpecBase {
  readonly lazy?: false;
  readonly acceptsErrors?: boolean;
  readonly evaluate: (args: readonly FnArg[], ctx: FnContext) => CellValue;
}

/** A function that decides which arguments to evaluate (IF, IFS, IFERROR, SWITCH): it receives thunks. */
export interface LazyFunctionSpec extends FunctionSpecBase {
  readonly lazy: true;
  readonly evaluate: (args: readonly (() => FnArg)[], ctx: FnContext) => CellValue;
}

export type FunctionSpec = EagerFunctionSpec | LazyFunctionSpec;

export const VALUE_ERROR = sheetError('#VALUE!');
export const NA_ERROR = sheetError('#N/A');
export const NUM_ERROR = sheetError('#NUM!');
export const DIV_ERROR = sheetError('#DIV/0!');
export const REF_ERROR = sheetError('#REF!');

export function isRange(arg: FnArg | undefined): arg is RangeArg {
  return typeof arg === 'object' && arg !== null && (arg as { readonly kind?: unknown }).kind === 'range';
}

/** One value: a 1×1 range is its cell; a larger one is #VALUE! (no implicit intersection); undefined is empty. */
export function scalar(arg: FnArg | undefined): CellValue {
  if (arg === undefined) return null;
  if (!isRange(arg)) return arg;
  if (arg.values.length === 1 && arg.values[0]?.length === 1) return arg.values[0][0] ?? null;
  return VALUE_ERROR;
}

/** Every cell of a range, row by row (a scalar is a one-cell list). */
export function cellsOf(arg: FnArg | undefined): CellValue[] {
  if (arg === undefined) return [];
  if (!isRange(arg)) return [arg];
  return arg.values.flat();
}

/** The cells of a 1-D range (one row or one column); null when it is 2-D. */
export function vectorOf(arg: FnArg | undefined): CellValue[] | null {
  if (!isRange(arg)) return [scalar(arg)];
  const rows = arg.values.length;
  const cols = arg.values[0]?.length ?? 0;
  if (rows !== 1 && cols !== 1) return null;
  return arg.values.flat();
}

export function toNumber(value: CellValue): number | SheetError {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === null) return 0;
  if (isSheetError(value)) return value;
  const parsed = parseCellInput(value).value;
  return typeof parsed === 'number' ? parsed : VALUE_ERROR;
}

export function toText(value: CellValue): string | SheetError {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return numberToText(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value === null) return '';
  return value;
}

export function toBoolean(value: CellValue): boolean | SheetError {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (value === null) return false;
  if (isSheetError(value)) return value;
  const upper = value.trim().toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  return VALUE_ERROR;
}

/** A scalar argument as a number. */
export const numberArg = (arg: FnArg | undefined): number | SheetError => toNumber(scalar(arg));
export const textArg = (arg: FnArg | undefined): string | SheetError => toText(scalar(arg));
export const booleanArg = (arg: FnArg | undefined): boolean | SheetError => toBoolean(scalar(arg));
/** An optional numeric argument (omitted or empty: `fallback`). */
export function optionalNumber(arg: FnArg | undefined, fallback: number): number | SheetError {
  const value = scalar(arg);
  return value === null ? fallback : toNumber(value);
}

/**
 * The numbers an aggregate (SUM, AVERAGE, MIN, MAX, PRODUCT, MEDIAN) works on: in ranges only numbers count (text,
 * booleans and empty cells are skipped) and an error is returned; scalar arguments are coerced (a non-number text
 * is #VALUE!), empty ones skipped.
 */
export function collectNumbers(args: readonly FnArg[]): number[] | SheetError {
  const numbers: number[] = [];
  for (const arg of args) {
    if (isRange(arg)) {
      for (const value of cellsOf(arg)) {
        if (isSheetError(value)) return value;
        if (typeof value === 'number') numbers.push(value);
      }
      continue;
    }
    if (arg === null) continue;
    const number = toNumber(arg);
    if (isSheetError(number)) return number;
    numbers.push(number);
  }
  return numbers;
}

/** Wildcard text (`*`, `?`, `~`) as an anchored, case-insensitive regular expression. */
export function wildcardPattern(text: string): RegExp {
  let source = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] ?? '';
    if (char === '~' && i + 1 < text.length) {
      i += 1;
      source += (text[i] ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    } else if (char === '*') source += '[\\s\\S]*';
    else if (char === '?') source += '[\\s\\S]';
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 'i');
}

const hasWildcard = (text: string): boolean => /[*?~]/.test(text);

/** Equality as lookups and criteria see it: numbers by value, text case-insensitively, booleans by value. */
export function valuesEqual(a: CellValue, b: CellValue): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  if (isSheetError(a) || isSheetError(b)) return isSheetError(a) && isSheetError(b) && a.code === b.code;
  return a === b;
}

/** Order within one type for comparisons and approximate lookups; null when the types differ. */
export function compareSameType(a: CellValue, b: CellValue): number | null {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return compareText(a, b);
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return null;
}

/** A criteria argument as a test of one cell. */
export function parseCriteria(criteria: CellValue): (value: CellValue) => boolean {
  if (typeof criteria === 'number') {
    return (value) =>
      typeof value === 'number' ? value === criteria : typeof value === 'string' && toNumber(value) === criteria;
  }
  if (typeof criteria === 'boolean') return (value) => value === criteria;
  if (criteria === null) return (value) => value === null || value === '';
  if (isSheetError(criteria)) return (value) => isSheetError(value) && value.code === criteria.code;
  const match = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(criteria);
  const op = match?.[1] ?? '=';
  const operand = match?.[2] ?? '';
  const parsed = operand === '' ? null : parseCellInput(operand).value;
  if (typeof parsed === 'number') {
    const test = (n: number): boolean => {
      switch (op) {
        case '<':
          return n < parsed;
        case '>':
          return n > parsed;
        case '<=':
          return n <= parsed;
        case '>=':
          return n >= parsed;
        case '<>':
          return n !== parsed;
        default:
          return n === parsed;
      }
    };
    return (value) => {
      if (typeof value === 'number') return test(value);
      if (typeof value === 'string' && (op === '=' || op === '<>')) {
        const number = parseCellInput(value).value;
        if (typeof number === 'number') return test(number);
      }
      return op === '<>';
    };
  }
  if (operand === '') {
    if (op === '<>') return (value) => value !== null && value !== '';
    if (op === '=') return (value) => value === null || value === '';
    return () => false;
  }
  if (typeof parsed === 'boolean' && (op === '=' || op === '<>')) {
    return (value) => (value === parsed) === (op === '=');
  }
  if (op === '=' || op === '<>') {
    const pattern = hasWildcard(operand) ? wildcardPattern(operand) : null;
    const lower = operand.toLowerCase();
    const equal = (value: CellValue): boolean => {
      if (isSheetError(value)) return false;
      const text = value === null ? '' : typeof value === 'string' ? value : null;
      if (text === null) return false;
      return pattern === null ? text.toLowerCase() === lower : pattern.test(text);
    };
    return op === '=' ? equal : (value) => !equal(value);
  }
  return (value) => {
    if (typeof value !== 'string') return false;
    const order = compareText(value, operand);
    switch (op) {
      case '<':
        return order < 0;
      case '>':
        return order > 0;
      case '<=':
        return order <= 0;
      default:
        return order >= 0;
    }
  };
}

/** An error, if any of `values` is one (the first). */
export function firstError(...values: readonly unknown[]): SheetError | null {
  for (const value of values) if (isSheetError(value)) return value;
  return null;
}

/** A range argument, or #VALUE! for anything else (COUNTIF's first argument must be a reference). */
export function rangeArg(arg: FnArg | undefined): RangeArg | SheetError {
  return isRange(arg) ? arg : VALUE_ERROR;
}

/** Cell `(i, j)` of a range, aligned to its top-left; null outside it. */
export function cellAt(range: RangeArg, row: number, col: number): CellValue {
  return range.values[row]?.[col] ?? null;
}

export function sameShape(a: RangeArg, b: RangeArg): boolean {
  return a.values.length === b.values.length && (a.values[0]?.length ?? 0) === (b.values[0]?.length ?? 0);
}
