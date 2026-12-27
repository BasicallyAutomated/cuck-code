/**
 * Pure helpers over a workbook's stored content (SheetContent, src/api/contract/sheet.ts): reading and writing one
 * cell, merging styles, and moving cells, sizes and charts when rows or columns are inserted or deleted. Every
 * helper returns new objects and shares what did not change, so a snapshot is cheap to keep (undo, autosave).
 */
import type {
  SheetCellData,
  SheetCellStyle,
  SheetChartSpec,
  SheetContent,
  SheetData,
  SheetFilter,
} from '../../api/contract/index.ts';
import { formatAddress, formatRange, parseAddress, parseRange, type CellRange } from '../sheets/index.ts';

/** Default sizes, CSS px at 100% text (the grid scales them with the text size). */
export const SHEET_SIZES = {
  columnWidth: 100,
  rowHeight: 28,
  minColumnWidth: 32,
  minRowHeight: 20,
  maxColumnWidth: 800,
  maxRowHeight: 400,
} as const;

export type StylePatch = { readonly [K in keyof SheetCellStyle]?: SheetCellStyle[K] | null };

export function sheetById(content: SheetContent, sheetId: string): SheetData | undefined {
  return content.sheets.find((sheet) => sheet.id === sheetId);
}

export function cellAt(sheet: SheetData, row: number, col: number): SheetCellData | undefined {
  return sheet.cells[formatAddress({ row, col })];
}

/** The style with `patch` applied (`null` removes a key); undefined when nothing is left. */
export function mergeStyle(style: SheetCellStyle | undefined, patch: StylePatch): SheetCellStyle | undefined {
  const next = new Map<string, unknown>(Object.entries(style ?? {}));
  for (const [key, value] of Object.entries(patch) as [string, unknown][]) {
    // `false` is the default of every flag (bold, italic, wrap): stored as absent.
    if (value === null || value === undefined || value === false) next.delete(key);
    else next.set(key, value);
  }
  return next.size === 0 ? undefined : Object.fromEntries(next);
}

/** `cells` with `key` set to `cell`, or removed when it is undefined (a new object; writes batch in a Map). */
export class CellWrites {
  readonly #cells: Map<string, SheetCellData>;

  constructor(cells: SheetData['cells']) {
    this.#cells = new Map(Object.entries(cells));
  }

  get(key: string): SheetCellData | undefined {
    return this.#cells.get(key);
  }

  set(key: string, cell: SheetCellData | undefined): void {
    if (cell === undefined) this.#cells.delete(key);
    else this.#cells.set(key, cell);
  }

  result(): Record<string, SheetCellData> {
    return Object.fromEntries(this.#cells);
  }
}

/** A cell with only what it holds (no empty input, no empty style), or undefined for an empty cell. */
export function compactCell(input: string | undefined, style: SheetCellStyle | undefined): SheetCellData | undefined {
  if ((input === undefined || input === '') && style === undefined) return undefined;
  return {
    ...(input === undefined || input === '' ? {} : { input }),
    ...(style === undefined ? {} : { style }),
  };
}

export function replaceSheet(content: SheetContent, sheet: SheetData): SheetContent {
  return { sheets: content.sheets.map((current) => (current.id === sheet.id ? sheet : current)) };
}

/** `cells` with each key passed through `move` (null drops the cell). */
export function moveCells(
  cells: SheetData['cells'],
  move: (row: number, col: number) => { readonly row: number; readonly col: number } | null,
): Record<string, SheetCellData> {
  const next: Record<string, SheetCellData> = {};
  for (const [key, cell] of Object.entries(cells)) {
    const at = parseAddress(key);
    if (at === null) continue;
    const to = move(at.row, at.col);
    if (to !== null) next[formatAddress(to)] = cell;
  }
  return next;
}

/** A size map ("0" → width) with its indexes moved: insert `count` at `at` (count > 0) or delete (count < 0). */
export function shiftSizes(
  sizes: Readonly<Record<string, number>> | undefined,
  at: number,
  count: number,
): Readonly<Record<string, number>> | undefined {
  if (sizes === undefined) return undefined;
  const next: Record<string, number> = {};
  for (const [key, size] of Object.entries(sizes)) {
    const index = Number(key);
    if (count > 0) next[String(index >= at ? index + count : index)] = size;
    else if (index < at) next[key] = size;
    else if (index >= at - count) next[String(index + count)] = size;
  }
  return next;
}

/** An index moved by an insert (count > 0) or a delete (count < 0) at `at`; null when it was deleted. */
export function shiftIndex(index: number, at: number, count: number): number | null {
  if (count > 0) return index >= at ? index + count : index;
  if (index < at) return index;
  if (index < at - count) return null;
  return index + count;
}

function shiftRange(range: CellRange, axis: 'row' | 'col', at: number, count: number): CellRange | null {
  const key = axis;
  const startIndex = range.start[key];
  const endIndex = range.end[key];
  let start: number;
  let end: number;
  if (count > 0) {
    start = startIndex >= at ? startIndex + count : startIndex;
    end = endIndex >= at ? endIndex + count : endIndex;
  } else {
    const removedEnd = at - count - 1;
    if (startIndex >= at && endIndex <= removedEnd) return null;
    start = startIndex < at ? startIndex : startIndex > removedEnd ? startIndex + count : at;
    end = endIndex < at ? endIndex : endIndex > removedEnd ? endIndex + count : at - 1;
  }
  return { start: { ...range.start, [key]: start }, end: { ...range.end, [key]: end } };
}

export function shiftCharts(
  charts: readonly SheetChartSpec[] | undefined,
  axis: 'row' | 'col',
  at: number,
  count: number,
): readonly SheetChartSpec[] | undefined {
  if (charts === undefined) return undefined;
  return charts.flatMap((chart) => {
    const range = parseRange(chart.range);
    if (range === null) return [];
    const moved = shiftRange(range, axis, at, count);
    return moved === null ? [] : [{ ...chart, range: formatRange(moved) }];
  });
}

export function shiftFilter(
  filter: SheetFilter | undefined,
  axis: 'row' | 'col',
  at: number,
  count: number,
): SheetFilter | undefined {
  if (filter === undefined) return undefined;
  if (axis === 'row') {
    const headerRow = shiftIndex(filter.headerRow, at, count);
    return headerRow === null ? undefined : { ...filter, headerRow };
  }
  const hidden: Record<string, readonly string[]> = {};
  for (const [key, values] of Object.entries(filter.hidden)) {
    const index = shiftIndex(Number(key), at, count);
    if (index !== null) hidden[String(index)] = values;
  }
  return { ...filter, hidden };
}

/** Optional keys of a sheet set when defined, removed when undefined (exactOptionalPropertyTypes). */
export function withOptional<K extends keyof SheetData>(
  sheet: SheetData,
  key: K,
  value: SheetData[K] | undefined,
): SheetData {
  const next = new Map<string, unknown>(Object.entries(sheet));
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return Object.fromEntries(next) as unknown as SheetData;
}

/** A name not used by any sheet yet (case-insensitive): `base`, else `base 2`, `base 3`… */
export function uniqueSheetName(content: SheetContent, base: string): string {
  const taken = new Set(content.sheets.map((sheet) => sheet.name.toLocaleLowerCase()));
  if (!taken.has(base.toLocaleLowerCase())) return base;
  for (let n = 2; ; n += 1) {
    const name = `${base} ${String(n)}`;
    if (!taken.has(name.toLocaleLowerCase())) return name;
  }
}
