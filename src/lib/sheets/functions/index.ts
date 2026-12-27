/**
 * The function registry: every function a formula can call, by upper-case name. Adding one is ONE entry in the
 * category's list (./math.ts, ./logic.ts, ./text.ts, ./date.ts, ./lookup.ts, ./info.ts): its name, argument
 * counts, category, a one-line summary (completes "<NAME> …" in "explain this formula") and `evaluate`
 * (the spreadsheets recipe in docs/recipes). A name not in the registry evaluates to #NAME?.
 */
import type { FunctionSpec } from './args.ts';
import { DATE_FUNCTIONS } from './date.ts';
import { INFO_FUNCTIONS } from './info.ts';
import { LOGIC_FUNCTIONS } from './logic.ts';
import { LOOKUP_FUNCTIONS } from './lookup.ts';
import { MATH_FUNCTIONS } from './math.ts';
import { TEXT_FUNCTIONS } from './text.ts';

export type {
  EagerFunctionSpec,
  FnArg,
  FnContext,
  FunctionCategory,
  FunctionSpec,
  LazyFunctionSpec,
  RangeArg,
} from './args.ts';
export { parseCriteria, wildcardPattern } from './args.ts';

const ALL: readonly FunctionSpec[] = [
  ...MATH_FUNCTIONS,
  ...LOGIC_FUNCTIONS,
  ...TEXT_FUNCTIONS,
  ...DATE_FUNCTIONS,
  ...LOOKUP_FUNCTIONS,
  ...INFO_FUNCTIONS,
];

export const FUNCTIONS: ReadonlyMap<string, FunctionSpec> = new Map(ALL.map((spec) => [spec.name, spec]));

/** Every function name, A–Z (autocomplete, docs). */
export function functionNames(): readonly string[] {
  return [...FUNCTIONS.keys()].sort();
}

/** The function called `name` (any case), or undefined. */
export function getFunction(name: string): FunctionSpec | undefined {
  return FUNCTIONS.get(name.toUpperCase());
}
