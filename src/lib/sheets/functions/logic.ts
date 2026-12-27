/** Logic: IF, IFS, AND/OR/NOT/XOR, IFERROR/IFNA, SWITCH, TRUE/FALSE. The branching ones are lazy (short-circuit). */
import { isSheetError, type CellValue } from '../values.ts';
import {
  booleanArg,
  cellsOf,
  isRange,
  NA_ERROR,
  scalar,
  toBoolean,
  VALUE_ERROR,
  valuesEqual,
  type FnArg,
  type FunctionSpec,
} from './args.ts';

const VARIADIC = Number.POSITIVE_INFINITY;

/** The booleans AND/OR/XOR combine: ranges contribute booleans and numbers only; scalars are coerced. */
function collectBooleans(args: readonly FnArg[]): boolean[] | CellValue {
  const booleans: boolean[] = [];
  for (const arg of args) {
    if (isRange(arg)) {
      for (const value of cellsOf(arg)) {
        if (isSheetError(value)) return value;
        if (typeof value === 'boolean') booleans.push(value);
        else if (typeof value === 'number') booleans.push(value !== 0);
      }
      continue;
    }
    if (arg === null) continue;
    const value = toBoolean(arg);
    if (isSheetError(value)) return value;
    booleans.push(value);
  }
  return booleans.length === 0 ? VALUE_ERROR : booleans;
}

function combine(name: string, summary: string, reduce: (values: readonly boolean[]) => boolean): FunctionSpec {
  return {
    name,
    minArgs: 1,
    maxArgs: VARIADIC,
    category: 'logic',
    summary,
    evaluate: (args) => {
      const booleans = collectBooleans(args);
      return Array.isArray(booleans) ? reduce(booleans) : booleans;
    },
  };
}

/** A branch's result as a cell value (a range result must be one cell). */
const result = (thunk: (() => FnArg) | undefined, fallback: CellValue): CellValue =>
  thunk === undefined ? fallback : scalar(thunk());

export const LOGIC_FUNCTIONS: readonly FunctionSpec[] = [
  {
    name: 'IF',
    minArgs: 1,
    maxArgs: 3,
    category: 'logic',
    summary: 'picks one of two values by a condition',
    lazy: true,
    evaluate: ([condition, then, otherwise]) => {
      const test = booleanArg(condition?.());
      if (isSheetError(test)) return test;
      if (test) return then === undefined ? true : (result(then, true) ?? 0);
      return otherwise === undefined ? false : (result(otherwise, false) ?? 0);
    },
  },
  {
    name: 'IFS',
    minArgs: 2,
    maxArgs: VARIADIC,
    category: 'logic',
    summary: 'gives the value of the first condition that is true',
    lazy: true,
    evaluate: (args) => {
      if (args.length % 2 !== 0) return VALUE_ERROR;
      for (let i = 0; i < args.length; i += 2) {
        const test = booleanArg(args[i]?.());
        if (isSheetError(test)) return test;
        if (test) return result(args[i + 1], null) ?? 0;
      }
      return NA_ERROR;
    },
  },
  combine('AND', 'is TRUE when every condition is true', (values) => values.every(Boolean)),
  combine('OR', 'is TRUE when any condition is true', (values) => values.some(Boolean)),
  combine(
    'XOR',
    'is TRUE when an odd number of conditions are true',
    (values) => values.filter(Boolean).length % 2 === 1,
  ),
  {
    name: 'NOT',
    minArgs: 1,
    maxArgs: 1,
    category: 'logic',
    summary: 'reverses a condition',
    evaluate: ([value]) => {
      const test = booleanArg(value);
      return isSheetError(test) ? test : !test;
    },
  },
  {
    name: 'IFERROR',
    minArgs: 2,
    maxArgs: 2,
    category: 'logic',
    summary: 'gives a fallback when a value is an error',
    lazy: true,
    evaluate: ([value, fallback]) => {
      const first = result(value, null);
      return isSheetError(first) ? (result(fallback, null) ?? 0) : (first ?? 0);
    },
  },
  {
    name: 'IFNA',
    minArgs: 2,
    maxArgs: 2,
    category: 'logic',
    summary: 'gives a fallback when a value is #N/A',
    lazy: true,
    evaluate: ([value, fallback]) => {
      const first = result(value, null);
      return isSheetError(first) && first.code === '#N/A' ? (result(fallback, null) ?? 0) : (first ?? 0);
    },
  },
  {
    name: 'SWITCH',
    minArgs: 3,
    maxArgs: VARIADIC,
    category: 'logic',
    summary: 'matches a value against cases and gives the matching result',
    lazy: true,
    evaluate: ([expression, ...cases]) => {
      const value = result(expression, null);
      if (isSheetError(value)) return value;
      const pairs = Math.floor(cases.length / 2);
      for (let i = 0; i < pairs; i += 1) {
        const candidate = result(cases[2 * i], null);
        if (isSheetError(candidate)) return candidate;
        if (valuesEqual(value, candidate)) return result(cases[2 * i + 1], null) ?? 0;
      }
      return cases.length % 2 === 1 ? (result(cases[cases.length - 1], null) ?? 0) : NA_ERROR;
    },
  },
  { name: 'TRUE', minArgs: 0, maxArgs: 0, category: 'logic', summary: 'gives TRUE', evaluate: () => true },
  { name: 'FALSE', minArgs: 0, maxArgs: 0, category: 'logic', summary: 'gives FALSE', evaluate: () => false },
];
