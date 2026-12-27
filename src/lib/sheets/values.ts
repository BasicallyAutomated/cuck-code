/**
 * The spreadsheet engine's values: what a cell holds once evaluated (a number, text, a boolean, nothing, or an
 * error), the error codes a sheet shows, and the ordering a sort uses.
 *
 * Environment-neutral (main thread and workers): no DOM, no React.
 */

/**
 * The errors a cell can show. `#CIRC!` marks a cell on a circular reference (and, by propagation, cells that read
 * one); `#ERROR!` a formula the parser could not read; the rest follow Excel.
 */
export type SheetErrorCode = '#DIV/0!' | '#NAME?' | '#VALUE!' | '#N/A' | '#REF!' | '#CIRC!' | '#NUM!' | '#ERROR!';

export interface SheetError {
  readonly kind: 'error';
  readonly code: SheetErrorCode;
}

/** An evaluated cell: `null` is an empty cell. */
export type CellValue = number | string | boolean | null | SheetError;

export const SHEET_ERROR_CODES: readonly SheetErrorCode[] = [
  '#DIV/0!',
  '#NAME?',
  '#VALUE!',
  '#N/A',
  '#REF!',
  '#CIRC!',
  '#NUM!',
  '#ERROR!',
];

const ERRORS: ReadonlyMap<SheetErrorCode, SheetError> = new Map(
  SHEET_ERROR_CODES.map((code) => [code, Object.freeze({ kind: 'error', code } as const)]),
);

/** The (frozen, shared) error value for `code`. */
export function sheetError(code: SheetErrorCode): SheetError {
  const error = ERRORS.get(code);
  if (error === undefined) throw new Error(`unknown sheet error ${code}`);
  return error;
}

export function isSheetError(value: unknown): value is SheetError {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { readonly kind?: unknown }).kind === 'error' &&
    typeof (value as { readonly code?: unknown }).code === 'string'
  );
}

/** Whether `text` is one of the error codes (`#REF!`). */
export function isSheetErrorCode(text: string): text is SheetErrorCode {
  return (SHEET_ERROR_CODES as readonly string[]).includes(text);
}

/** Same value: errors by code, numbers by value (so two NaNs never appear: the engine turns NaN into #NUM!). */
export function sameValue(a: CellValue, b: CellValue): boolean {
  if (isSheetError(a) || isSheetError(b)) return isSheetError(a) && isSheetError(b) && a.code === b.code;
  return a === b;
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/** Text order everywhere in the engine: case-insensitive, accent-sensitive per base letters, numeric runs by value. */
export function compareText(a: string, b: string): number {
  return collator.compare(a, b);
}

const rank = (value: Exclude<CellValue, null>): number => {
  if (typeof value === 'number') return 0;
  if (typeof value === 'string') return 1;
  if (typeof value === 'boolean') return 2;
  return 3;
};

/**
 * Ascending sort order: numbers, then text (case-insensitive, numeric runs by value), then booleans (FALSE before
 * TRUE), then errors (by code). Empty cells (`null`) and empty text sort LAST in either direction: a descending
 * sort negates this comparison for everything but blanks, so call `compareValues(a, b, 'descending')` rather than
 * negating the result.
 */
export function compareValues(a: CellValue, b: CellValue, direction: 'ascending' | 'descending' = 'ascending'): number {
  const blankA = a === null || a === '';
  const blankB = b === null || b === '';
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
  const sign = direction === 'ascending' ? 1 : -1;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return sign * (ra - rb);
  if (typeof a === 'number' && typeof b === 'number') return sign * (a - b);
  if (typeof a === 'string' && typeof b === 'string') return sign * compareText(a, b);
  if (typeof a === 'boolean' && typeof b === 'boolean') return sign * (Number(a) - Number(b));
  if (isSheetError(a) && isSheetError(b)) return sign * a.code.localeCompare(b.code);
  return 0;
}
