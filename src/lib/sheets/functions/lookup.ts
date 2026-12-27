/**
 * Lookups and references: VLOOKUP, HLOOKUP, XLOOKUP, INDEX, MATCH, ROW, COLUMN, ROWS, COLUMNS. Exact matches compare
 * text case-insensitively (wildcards `*` `?` `~` allowed in a text being looked up); approximate matches assume
 * the lookup cells are sorted and compare only values of the same type. Not found is #N/A.
 */
import { isSheetError, type CellValue } from '../values.ts';
import {
  booleanArg,
  compareSameType,
  isRange,
  NA_ERROR,
  numberArg,
  optionalNumber,
  rangeArg,
  REF_ERROR,
  scalar,
  VALUE_ERROR,
  valuesEqual,
  vectorOf,
  wildcardPattern,
  type FnArg,
  type FunctionSpec,
} from './args.ts';

/** The cell test of an exact match for `needle` (wildcards for text that has them). */
function exactTest(needle: CellValue, wildcards: boolean): (value: CellValue) => boolean {
  if (wildcards && typeof needle === 'string' && /[*?~]/.test(needle)) {
    const pattern = wildcardPattern(needle);
    return (value) => typeof value === 'string' && pattern.test(value);
  }
  return (value) => valuesEqual(value, needle);
}

/** The index of the last cell ≤ `needle` before the first that is greater (a sorted ascending list), or -1. */
function approximateAscending(cells: readonly CellValue[], needle: CellValue): number {
  let found = -1;
  for (let i = 0; i < cells.length; i += 1) {
    const order = compareSameType(cells[i] ?? null, needle);
    if (order === null) continue;
    if (order > 0) break;
    found = i;
  }
  return found;
}

/** MATCH type -1: the last cell ≥ `needle` in a list sorted descending, or -1. */
function approximateDescending(cells: readonly CellValue[], needle: CellValue): number {
  let found = -1;
  for (let i = 0; i < cells.length; i += 1) {
    const order = compareSameType(cells[i] ?? null, needle);
    if (order === null) continue;
    if (order < 0) break;
    found = i;
  }
  return found;
}

/** VLOOKUP / HLOOKUP over rows (`vertical`) or columns. */
function tableLookup(args: readonly FnArg[], vertical: boolean): CellValue {
  const [needleArg, tableArg, indexArg, approxArg] = args;
  const needle = scalar(needleArg);
  if (isSheetError(needle)) return needle;
  const table = rangeArg(tableArg);
  if (isSheetError(table)) return table;
  const index = numberArg(indexArg);
  if (isSheetError(index)) return index;
  const approximate = approxArg === undefined || scalar(approxArg) === null ? true : booleanArg(approxArg);
  if (isSheetError(approximate)) return approximate;
  const rows = table.values.length;
  const cols = table.values[0]?.length ?? 0;
  const keys = vertical ? table.values.map((row) => row[0] ?? null) : (table.values[0] ?? []).map((value) => value);
  const n = Math.trunc(index);
  if (n < 1) return VALUE_ERROR;
  if (n > (vertical ? cols : rows)) return REF_ERROR;
  const found = approximate ? approximateAscending(keys, needle) : keys.findIndex(exactTest(needle, true));
  if (found < 0) return NA_ERROR;
  const value = vertical ? table.values[found]?.[n - 1] : table.values[n - 1]?.[found];
  return value ?? null;
}

const vertical = (arg: FnArg | undefined): boolean =>
  !isRange(arg) || arg.values.length > 1 || arg.values[0]?.length === 1;

export const LOOKUP_FUNCTIONS: readonly FunctionSpec[] = [
  {
    name: 'VLOOKUP',
    minArgs: 3,
    maxArgs: 4,
    category: 'lookup',
    summary: 'looks a value up in the first column of a table and gives a cell from its row',
    evaluate: (args) => tableLookup(args, true),
  },
  {
    name: 'HLOOKUP',
    minArgs: 3,
    maxArgs: 4,
    category: 'lookup',
    summary: 'looks a value up in the first row of a table and gives a cell from its column',
    evaluate: (args) => tableLookup(args, false),
  },
  {
    name: 'XLOOKUP',
    minArgs: 3,
    maxArgs: 6,
    category: 'lookup',
    summary: 'looks a value up in one list and gives the matching item of another',
    evaluate: ([needleArg, lookupArg, returnArg, notFound, modeArg, searchArg]) => {
      const needle = scalar(needleArg);
      if (isSheetError(needle)) return needle;
      const keys = vectorOf(lookupArg);
      if (keys === null) return VALUE_ERROR;
      const returns = rangeArg(returnArg);
      if (isSheetError(returns)) return returns;
      const mode = optionalNumber(modeArg, 0);
      const search = optionalNumber(searchArg, 1);
      if (isSheetError(mode)) return mode;
      if (isSheetError(search)) return search;
      const order = keys.map((_, i) => i);
      if (search < 0) order.reverse();
      const exact = exactTest(needle, mode === 2);
      let found = order.find((i) => exact(keys[i] ?? null)) ?? -1;
      if (found < 0 && (mode === -1 || mode === 1)) {
        let best = -1;
        for (const i of order) {
          const diff = compareSameType(keys[i] ?? null, needle);
          if (diff === null || (mode === -1 ? diff > 0 : diff < 0)) continue;
          const better = best < 0 ? 0 : (compareSameType(keys[i] ?? null, keys[best] ?? null) ?? 0);
          if (best < 0 || (mode === -1 ? better > 0 : better < 0)) best = i;
        }
        found = best;
      }
      if (found < 0) {
        // An omitted (or empty) if_not_found is #N/A.
        const fallback = notFound === undefined ? null : scalar(notFound);
        return fallback ?? NA_ERROR;
      }
      const value = vertical(lookupArg) ? returns.values[found]?.[0] : returns.values[0]?.[found];
      return value === undefined ? REF_ERROR : value;
    },
  },
  {
    name: 'INDEX',
    minArgs: 2,
    maxArgs: 3,
    category: 'lookup',
    summary: 'gives the cell at a row and column of a range',
    evaluate: ([rangeValue, rowArg, colArg]) => {
      const range = rangeArg(rangeValue);
      if (isSheetError(range)) return range;
      const row = numberArg(rowArg);
      if (isSheetError(row)) return row;
      const col = optionalNumber(colArg, 0);
      if (isSheetError(col)) return col;
      const rows = range.values.length;
      const cols = range.values[0]?.length ?? 0;
      let r = Math.trunc(row);
      let c = Math.trunc(col);
      if (colArg === undefined) {
        if (rows === 1) [r, c] = [1, r];
        else if (cols === 1) c = 1;
      }
      if (r === 0 && rows === 1) r = 1;
      if (c === 0 && cols === 1) c = 1;
      if (r < 0 || c < 0) return VALUE_ERROR;
      if (r === 0 || c === 0) return VALUE_ERROR;
      if (r > rows || c > cols) return REF_ERROR;
      return range.values[r - 1]?.[c - 1] ?? null;
    },
  },
  {
    name: 'MATCH',
    minArgs: 2,
    maxArgs: 3,
    category: 'lookup',
    summary: 'gives the position of a value in a list',
    evaluate: ([needleArg, listArg, typeArg]) => {
      const needle = scalar(needleArg);
      if (isSheetError(needle)) return needle;
      const cells = vectorOf(listArg);
      if (cells === null) return NA_ERROR;
      const type = optionalNumber(typeArg, 1);
      if (isSheetError(type)) return type;
      const found =
        type === 0
          ? cells.findIndex(exactTest(needle, true))
          : type > 0
            ? approximateAscending(cells, needle)
            : approximateDescending(cells, needle);
      return found < 0 ? NA_ERROR : found + 1;
    },
  },
  {
    name: 'ROW',
    minArgs: 0,
    maxArgs: 1,
    category: 'lookup',
    summary: 'gives the row number of a reference',
    evaluate: ([ref], ctx) => {
      if (ref === undefined) return ctx.row + 1;
      return isRange(ref) ? ref.range.start.row + 1 : VALUE_ERROR;
    },
  },
  {
    name: 'COLUMN',
    minArgs: 0,
    maxArgs: 1,
    category: 'lookup',
    summary: 'gives the column number of a reference',
    evaluate: ([ref], ctx) => {
      if (ref === undefined) return ctx.col + 1;
      return isRange(ref) ? ref.range.start.col + 1 : VALUE_ERROR;
    },
  },
  {
    name: 'ROWS',
    minArgs: 1,
    maxArgs: 1,
    category: 'lookup',
    summary: 'counts the rows of a range',
    evaluate: ([ref]) => (isRange(ref) ? ref.values.length : 1),
  },
  {
    name: 'COLUMNS',
    minArgs: 1,
    maxArgs: 1,
    category: 'lookup',
    summary: 'counts the columns of a range',
    evaluate: ([ref]) => (isRange(ref) ? (ref.values[0]?.length ?? 0) : 1),
  },
];
