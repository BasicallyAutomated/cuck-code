/** Maths and aggregates: SUM, AVERAGE, the conditional aggregates (COUNTIF(S), SUMIF(S), AVERAGEIF(S)), rounding. */
import { roundHalfAway } from '../format.ts';
import { isSheetError, type CellValue, type SheetError } from '../values.ts';
import {
  cellAt,
  cellsOf,
  collectNumbers,
  DIV_ERROR,
  isRange,
  NUM_ERROR,
  numberArg,
  optionalNumber,
  parseCriteria,
  rangeArg,
  sameShape,
  scalar,
  toNumber,
  VALUE_ERROR,
  type FnArg,
  type FunctionSpec,
  type RangeArg,
} from './args.ts';

const VARIADIC = Number.POSITIVE_INFINITY;

/** A function of the numbers in its arguments. */
function aggregate(
  name: string,
  summary: string,
  reduce: (numbers: readonly number[]) => CellValue,
  minArgs = 1,
): FunctionSpec {
  return {
    name,
    minArgs,
    maxArgs: VARIADIC,
    category: 'math',
    summary,
    evaluate: (args) => {
      const numbers = collectNumbers(args);
      return isSheetError(numbers) ? numbers : reduce(numbers);
    },
  };
}

/** A function of one number. */
function unary(name: string, summary: string, fn: (value: number) => CellValue): FunctionSpec {
  return {
    name,
    minArgs: 1,
    maxArgs: 1,
    category: 'math',
    summary,
    evaluate: ([value]) => {
      const number = numberArg(value);
      return isSheetError(number) ? number : fn(number);
    },
  };
}

/** A function of a number and a second, optional number. */
function binary(
  name: string,
  summary: string,
  fallback: number | null,
  fn: (a: number, b: number) => CellValue,
): FunctionSpec {
  return {
    name,
    minArgs: fallback === null ? 2 : 1,
    maxArgs: 2,
    category: 'math',
    summary,
    evaluate: ([a, b]) => {
      const x = numberArg(a);
      if (isSheetError(x)) return x;
      const y = fallback === null ? numberArg(b) : optionalNumber(b, fallback);
      return isSheetError(y) ? y : fn(x, y);
    },
  };
}

const finite = (value: number): CellValue => (Number.isFinite(value) ? value : NUM_ERROR);

const digits = (value: number): number => Math.trunc(value);

function roundTowards(value: number, places: number, mode: 'up' | 'down'): number {
  const factor = 10 ** digits(places);
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  const rounded = mode === 'up' ? Math.ceil(scaled) : Math.floor(scaled);
  return (Math.sign(value) * rounded) / factor;
}

function median(numbers: readonly number[]): CellValue {
  if (numbers.length === 0) return NUM_ERROR;
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** The cells (row, col) of `range` that every (range, criteria) pair accepts. */
function matchingCells(pairs: readonly FnArg[]): [number, number][] | SheetError {
  if (pairs.length === 0 || pairs.length % 2 !== 0) return VALUE_ERROR;
  const ranges: RangeArg[] = [];
  const tests: ((value: CellValue) => boolean)[] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const range = rangeArg(pairs[i]);
    if (isSheetError(range)) return range;
    const criteria = scalar(pairs[i + 1]);
    if (isSheetError(criteria) && isRange(pairs[i + 1])) return criteria;
    ranges.push(range);
    tests.push(parseCriteria(criteria));
  }
  const first = ranges[0];
  if (first === undefined || ranges.some((range) => !sameShape(range, first))) return VALUE_ERROR;
  const cells: [number, number][] = [];
  first.values.forEach((row, i) => {
    row.forEach((_, j) => {
      if (ranges.every((range, k) => tests[k]?.(cellAt(range, i, j)) === true)) cells.push([i, j]);
    });
  });
  return cells;
}

/** Sums or averages the numbers of `values` at `cells`. */
function numbersAt(values: RangeArg, cells: readonly [number, number][]): number[] | SheetError {
  const numbers: number[] = [];
  for (const [i, j] of cells) {
    const value = cellAt(values, i, j);
    if (isSheetError(value)) return value;
    if (typeof value === 'number') numbers.push(value);
  }
  return numbers;
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, n) => total + n, 0);
const average = (numbers: readonly number[]): CellValue =>
  numbers.length === 0 ? DIV_ERROR : sum(numbers) / numbers.length;

/** SUMIF / AVERAGEIF: (range, criteria, [values]). */
function conditional(name: string, summary: string, reduce: (numbers: readonly number[]) => CellValue): FunctionSpec {
  return {
    name,
    minArgs: 2,
    maxArgs: 3,
    category: 'math',
    summary,
    evaluate: ([range, criteria, values]) => {
      const cells = matchingCells([range ?? null, criteria ?? null]);
      if (isSheetError(cells)) return cells;
      const source = rangeArg(values ?? range);
      if (isSheetError(source)) return source;
      const numbers = numbersAt(source, cells);
      return isSheetError(numbers) ? numbers : reduce(numbers);
    },
  };
}

/** SUMIFS / AVERAGEIFS: (values, range1, criteria1, …). */
function conditionalMany(
  name: string,
  summary: string,
  reduce: (numbers: readonly number[]) => CellValue,
): FunctionSpec {
  return {
    name,
    minArgs: 3,
    maxArgs: VARIADIC,
    category: 'math',
    summary,
    evaluate: ([values, ...pairs]) => {
      const source = rangeArg(values);
      if (isSheetError(source)) return source;
      const first = rangeArg(pairs[0]);
      if (isSheetError(first)) return first;
      if (!sameShape(source, first)) return VALUE_ERROR;
      const cells = matchingCells(pairs);
      if (isSheetError(cells)) return cells;
      const numbers = numbersAt(source, cells);
      return isSheetError(numbers) ? numbers : reduce(numbers);
    },
  };
}

export const MATH_FUNCTIONS: readonly FunctionSpec[] = [
  aggregate('SUM', 'adds the numbers', sum),
  aggregate('AVERAGE', 'takes the average (mean) of the numbers', average),
  aggregate('MIN', 'finds the smallest number', (numbers) => (numbers.length === 0 ? 0 : Math.min(...numbers))),
  aggregate('MAX', 'finds the largest number', (numbers) => (numbers.length === 0 ? 0 : Math.max(...numbers))),
  aggregate('PRODUCT', 'multiplies the numbers', (numbers) =>
    numbers.length === 0 ? 0 : numbers.reduce((total, n) => total * n, 1),
  ),
  aggregate('MEDIAN', 'finds the middle number', median),
  {
    name: 'COUNT',
    minArgs: 1,
    maxArgs: VARIADIC,
    category: 'math',
    summary: 'counts the cells that hold numbers',
    acceptsErrors: true,
    evaluate: (args) =>
      args.reduce<number>((count, arg) => {
        if (isRange(arg)) return count + cellsOf(arg).filter((value) => typeof value === 'number').length;
        if (arg === null || isSheetError(arg)) return count;
        return isSheetError(toNumber(arg)) ? count : count + 1;
      }, 0),
  },
  {
    name: 'COUNTA',
    minArgs: 1,
    maxArgs: VARIADIC,
    category: 'math',
    summary: 'counts the cells that are not empty',
    acceptsErrors: true,
    evaluate: (args) =>
      args.reduce<number>(
        (count, arg) =>
          isRange(arg)
            ? count + cellsOf(arg).filter((value) => value !== null).length
            : arg === null
              ? count
              : count + 1,
        0,
      ),
  },
  {
    name: 'COUNTBLANK',
    minArgs: 1,
    maxArgs: 1,
    category: 'math',
    summary: 'counts the empty cells',
    evaluate: ([range]) => {
      const cells = rangeArg(range);
      if (isSheetError(cells)) return cells;
      return cellsOf(cells).filter((value) => value === null || value === '').length;
    },
  },
  {
    name: 'COUNTIF',
    minArgs: 2,
    maxArgs: 2,
    category: 'math',
    summary: 'counts the cells that meet a condition',
    evaluate: (args) => {
      const cells = matchingCells(args);
      return isSheetError(cells) ? cells : cells.length;
    },
  },
  {
    name: 'COUNTIFS',
    minArgs: 2,
    maxArgs: VARIADIC,
    category: 'math',
    summary: 'counts the rows that meet every condition',
    evaluate: (args) => {
      const cells = matchingCells(args);
      return isSheetError(cells) ? cells : cells.length;
    },
  },
  conditional('SUMIF', 'adds the numbers whose cells meet a condition', sum),
  conditionalMany('SUMIFS', 'adds the numbers whose rows meet every condition', sum),
  conditional('AVERAGEIF', 'averages the numbers whose cells meet a condition', average),
  conditionalMany('AVERAGEIFS', 'averages the numbers whose rows meet every condition', average),
  binary('ROUND', 'rounds a number to a number of decimal places', 0, (value, places) =>
    roundHalfAway(value, digits(places)),
  ),
  binary('ROUNDUP', 'rounds a number away from zero', 0, (value, places) => roundTowards(value, places, 'up')),
  binary('ROUNDDOWN', 'rounds a number toward zero', 0, (value, places) => roundTowards(value, places, 'down')),
  unary('ABS', 'gives the absolute value of a number', Math.abs),
  unary('INT', 'rounds a number down to a whole number', Math.floor),
  binary('MOD', 'gives the remainder of a division', null, (value, divisor) =>
    divisor === 0 ? DIV_ERROR : finite(value - divisor * Math.floor(value / divisor)),
  ),
  binary('POWER', 'raises a number to a power', null, (base, exponent) =>
    base === 0 && exponent < 0 ? DIV_ERROR : finite(base ** exponent),
  ),
  unary('SQRT', 'gives the square root of a number', (value) => (value < 0 ? NUM_ERROR : Math.sqrt(value))),
  binary('CEILING', 'rounds a number up to a multiple', 1, (value, significance) => {
    if (significance === 0) return 0;
    if (value > 0 && significance < 0) return NUM_ERROR;
    return Number((Math.ceil(Number((value / significance).toPrecision(15))) * significance).toPrecision(15));
  }),
  binary('FLOOR', 'rounds a number down to a multiple', 1, (value, significance) => {
    if (significance === 0) return DIV_ERROR;
    if (value > 0 && significance < 0) return NUM_ERROR;
    return Number((Math.floor(Number((value / significance).toPrecision(15))) * significance).toPrecision(15));
  }),
  unary('SIGN', 'gives the sign of a number (1, 0 or -1)', (value) => Math.sign(value)),
  unary('EXP', 'raises e to a power', (value) => finite(Math.exp(value))),
  unary('LN', 'gives the natural logarithm of a number', (value) => (value <= 0 ? NUM_ERROR : Math.log(value))),
  unary('LOG10', 'gives the base-10 logarithm of a number', (value) => (value <= 0 ? NUM_ERROR : Math.log10(value))),
  { name: 'PI', minArgs: 0, maxArgs: 0, category: 'math', summary: 'gives the number π', evaluate: () => Math.PI },
];
