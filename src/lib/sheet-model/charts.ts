/**
 * The figures a chart draws from a range (SheetChartSpec): the first column names the categories, the first row
 * names the series, the cells between are the values (anything that is not a number counts as 0). A range of one
 * column is a single unnamed series over row numbers.
 */
import type { SheetChartSpec } from '../../api/contract/index.ts';
import { parseRange } from '../sheets/index.ts';
import type { SheetStore } from './store.ts';

export interface SheetChartData {
  readonly categories: readonly string[];
  readonly series: readonly { readonly id: string; readonly label: string; readonly values: readonly number[] }[];
}

export function chartData(store: SheetStore, sheetId: string, chart: Pick<SheetChartSpec, 'range'>): SheetChartData {
  const range = parseRange(chart.range);
  if (range === null) return { categories: [], series: [] };
  const { start, end } = range;
  const number = (row: number, col: number): number => {
    const value = store.value(sheetId, row, col);
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };
  if (start.col === end.col) {
    const categories: string[] = [];
    const values: number[] = [];
    for (let row = start.row; row <= end.row; row += 1) {
      categories.push(String(row + 1));
      values.push(number(row, start.col));
    }
    return { categories, series: [{ id: `c${String(start.col)}`, label: '', values }] };
  }
  const categories: string[] = [];
  for (let row = start.row + 1; row <= end.row; row += 1) categories.push(store.display(sheetId, row, start.col));
  const series = [];
  for (let col = start.col + 1; col <= end.col; col += 1) {
    const values: number[] = [];
    for (let row = start.row + 1; row <= end.row; row += 1) values.push(number(row, col));
    series.push({ id: `c${String(col)}`, label: store.display(sheetId, start.row, col), values });
  }
  return { categories, series };
}
