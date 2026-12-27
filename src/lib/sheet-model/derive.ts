/**
 * What the sheet editor derives from a sheet and its values: the data's extent (the last row and column holding
 * anything), the rows a header-row filter hides, a column's distinct values for the filter, the range a sort or a
 * chart acts on when one cell is selected, and the selection's sum, average and count.
 */
import type { SheetData } from '../../api/contract/index.ts';
import { isSheetError, parseAddress, type CellRange } from '../sheets/index.ts';
import type { SheetStore } from './store.ts';

/** The last row and column with a stored cell (-1 when the sheet is empty). */
export function dataExtent(sheet: SheetData): { readonly rows: number; readonly cols: number } {
  let rows = -1;
  let cols = -1;
  for (const key of Object.keys(sheet.cells)) {
    const at = parseAddress(key);
    if (at === null || sheet.cells[key]?.input === undefined) continue;
    rows = Math.max(rows, at.row);
    cols = Math.max(cols, at.col);
  }
  return { rows, cols };
}

/** The rows under the filter's header row whose value in a filtered column is one of its hidden values. */
export function hiddenRowsOf(store: SheetStore, sheet: SheetData): ReadonlySet<number> {
  const hidden = new Set<number>();
  const filter = sheet.filter;
  if (filter === undefined) return hidden;
  const columns = Object.entries(filter.hidden).filter(([, values]) => values.length > 0);
  if (columns.length === 0) return hidden;
  const { rows } = dataExtent(sheet);
  for (let row = filter.headerRow + 1; row <= rows; row += 1) {
    for (const [key, values] of columns) {
      if (values.includes(store.display(sheet.id, row, Number(key)))) {
        hidden.add(row);
        break;
      }
    }
  }
  return hidden;
}

/** A column's displayed values under `headerRow`, each with its row count, in first-seen order. */
export function columnValues(
  store: SheetStore,
  sheet: SheetData,
  headerRow: number,
  col: number,
): readonly { readonly value: string; readonly count: number }[] {
  const counts = new Map<string, number>();
  const { rows } = dataExtent(sheet);
  for (let row = headerRow + 1; row <= rows; row += 1) {
    const value = store.display(sheet.id, row, col);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count }));
}

/**
 * The range a sort or a chart takes: the selection when it spans more than one cell, else the data under the
 * header row (`headerRow`, the filter's or the first row) across the data's columns.
 */
export function dataRange(sheet: SheetData, selection: CellRange, headerRow: number, withHeader: boolean): CellRange {
  const single = selection.start.row === selection.end.row && selection.start.col === selection.end.col;
  if (!single) return selection;
  const { rows, cols } = dataExtent(sheet);
  return {
    start: { row: withHeader ? headerRow : headerRow + 1, col: 0 },
    end: { row: Math.max(rows, headerRow + 1), col: Math.max(cols, 0) },
  };
}

export interface SelectionStats {
  /** Cells holding a number. */
  readonly numbers: number;
  /** Cells holding anything. */
  readonly filled: number;
  readonly sum: number;
}

/** Sum, numeric count and filled count over a range (only its stored cells are visited). */
export function selectionStats(store: SheetStore, sheet: SheetData, range: CellRange): SelectionStats {
  let numbers = 0;
  let filled = 0;
  let sum = 0;
  for (const key of Object.keys(sheet.cells)) {
    const at = parseAddress(key);
    if (at === null || at.row < range.start.row || at.row > range.end.row) continue;
    if (at.col < range.start.col || at.col > range.end.col) continue;
    const value = store.value(sheet.id, at.row, at.col);
    if (value === null || value === '') continue;
    filled += 1;
    if (typeof value === 'number' && !isSheetError(value)) {
      numbers += 1;
      sum += value;
    }
  }
  return { numbers, filled, sum };
}
