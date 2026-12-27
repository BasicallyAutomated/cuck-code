/** The sheet model's helpers: content moves, clipboard formats, derived views and chart data. */
import { afterEach, describe, expect, it } from 'vitest';
import type { SheetContent, SheetData } from '../../api/contract/index.ts';
import { chartData } from './charts.ts';
import { copyRange, pasteBlock, resetClipboard } from './clipboard.ts';
import {
  CellWrites,
  mergeStyle,
  moveCells,
  shiftCharts,
  shiftFilter,
  shiftIndex,
  shiftSizes,
  uniqueSheetName,
  withOptional,
} from './content.ts';
import { columnValues, dataExtent, dataRange, hiddenRowsOf, selectionStats } from './derive.ts';
import { createSheetStore } from './store.ts';

const sheet = (cells: SheetData['cells'], extra: Partial<SheetData> = {}): SheetData => ({
  id: 's1',
  name: 'Sheet 1',
  rowCount: 50,
  columnCount: 10,
  cells,
  ...extra,
});
const content = (data: SheetData): SheetContent => ({ sheets: [data] });
const storeOf = (data: SheetData) => createSheetStore(content(data), { locale: 'en-US' });
const range = (r1: number, c1: number, r2: number, c2: number) => ({
  start: { row: r1, col: c1 },
  end: { row: r2, col: c2 },
});

afterEach(resetClipboard);

describe('content helpers', () => {
  it('shiftIndex and shiftSizes move indexes by an insert or a delete', () => {
    expect(shiftIndex(3, 2, 2)).toBe(5);
    expect(shiftIndex(1, 2, 2)).toBe(1);
    expect(shiftIndex(2, 2, -2)).toBeNull();
    expect(shiftIndex(3, 2, -2)).toBeNull();
    expect(shiftIndex(4, 2, -2)).toBe(2);
    expect(shiftSizes({ '0': 10, '2': 20, '5': 50 }, 2, 1)).toEqual({ '0': 10, '3': 20, '6': 50 });
    expect(shiftSizes({ '0': 10, '2': 20, '5': 50 }, 2, -2)).toEqual({ '0': 10, '3': 50 });
    expect(shiftSizes(undefined, 0, 1)).toBeUndefined();
  });

  it('shiftCharts grows and shrinks ranges and drops a chart whose range is deleted', () => {
    const charts = [
      { id: 'a', type: 'bar' as const, range: 'A2:B4', title: '' },
      { id: 'b', type: 'line' as const, range: 'A10:A11', title: '' },
    ];
    expect(shiftCharts(charts, 'row', 2, 3)?.map((chart) => chart.range)).toEqual(['A2:B7', 'A13:A14']);
    expect(shiftCharts(charts, 'row', 9, -2)?.map((chart) => chart.range)).toEqual(['A2:B4']);
    expect(shiftCharts(charts, 'col', 0, 1)?.map((chart) => chart.range)).toEqual(['B2:C4', 'B10:B11']);
  });

  it('shiftFilter moves the header row and the filtered columns', () => {
    const filter = { headerRow: 2, hidden: { '1': ['x'], '3': ['y'] } };
    expect(shiftFilter(filter, 'row', 0, 1)?.headerRow).toBe(3);
    expect(shiftFilter(filter, 'row', 2, -1)).toBeUndefined();
    expect(shiftFilter(filter, 'col', 1, -1)?.hidden).toEqual({ '2': ['y'] });
  });

  it('mergeStyle, withOptional, moveCells, uniqueSheetName and CellWrites', () => {
    expect(mergeStyle({ bold: true }, { bold: null })).toBeUndefined();
    expect(mergeStyle(undefined, { italic: true, wrap: false })).toEqual({ italic: true });
    const data = sheet({}, { frozen: { rows: 1, columns: 0 } });
    expect('frozen' in withOptional(data, 'frozen', undefined)).toBe(false);
    expect(withOptional(data, 'frozen', { rows: 2, columns: 1 }).frozen).toEqual({ rows: 2, columns: 1 });
    expect(
      moveCells({ A1: { input: '1' }, B2: { input: '2' } }, (row, col) => (row === 0 ? null : { row, col: col + 1 })),
    ).toEqual({
      C2: { input: '2' },
    });
    const names: SheetContent = {
      sheets: [sheet({}, { name: 'Sheet 2' }), { ...sheet({}), id: 'x', name: 'sheet 2 2' }],
    };
    expect(uniqueSheetName(names, 'Sheet 2')).toBe('Sheet 2 3');
    expect(uniqueSheetName(names, 'Budget')).toBe('Budget');
    const writes = new CellWrites({ A1: { input: '1' } });
    writes.set('A1', undefined);
    writes.set('B1', { input: '2' });
    expect(writes.get('B1')).toEqual({ input: '2' });
    expect(writes.result()).toEqual({ B1: { input: '2' } });
  });
});

describe('clipboard', () => {
  it('copies TSV and an HTML table of the displayed values, and pastes its own copy back with formulas', () => {
    const store = storeOf(
      sheet({
        A1: { input: 'Name', style: { bold: true } },
        B1: { input: '=2*3', style: { italic: true } },
        A2: { input: 'a\tb' },
        B2: { input: '0.5', style: { format: { kind: 'percent', decimals: 0 } } },
      }),
    );
    const payload = copyRange(store, 's1', range(0, 0, 1, 1));
    expect(payload.text).toBe('Name\t6\r\n"a\tb"\t50%');
    expect(payload.html).toContain('<table');
    expect(payload.html).toContain('<b>Name</b>');
    expect(payload.html).toContain('<i>6</i>');
    expect(payload.block).toEqual({
      cells: [
        [
          { input: 'Name', style: { bold: true } },
          { input: '=2*3', style: { italic: true } },
        ],
        [{ input: 'a\tb' }, { input: '0.5', style: { format: { kind: 'percent', decimals: 0 } } }],
      ],
      internal: true,
      origin: { row: 0, col: 0 },
    });
    // The clipboard may hand the text back with LF or CRLF and a final line break: it is still the in-app copy.
    expect(pasteBlock(`${payload.text.replace(/\r\n/g, '\n')}\n`, '')).toBe(payload.block);
  });

  it('a cut keeps formulas as they were (no origin)', () => {
    const store = storeOf(sheet({ A1: { input: '=B1' } }));
    const payload = copyRange(store, 's1', range(0, 0, 0, 0), true);
    expect(payload.block.origin).toBeUndefined();
    expect(payload.block.internal).toBe(true);
  });

  it('pastes anything else as values: an HTML table first, else TSV; nothing for empty contents', () => {
    expect(pasteBlock('x', '<table><tr><td>1</td><td>two</td></tr></table>')).toEqual({
      cells: [[{ input: '1' }, { input: 'two' }]],
    });
    expect(pasteBlock('1\t2\n3\t4', '')).toEqual({
      cells: [
        [{ input: '1' }, { input: '2' }],
        [{ input: '3' }, { input: '4' }],
      ],
    });
    expect(pasteBlock('', '')).toBeNull();
  });
});

describe('derived views', () => {
  const data = sheet(
    {
      A1: { input: 'Team' },
      B1: { input: 'Seats' },
      A2: { input: 'Design' },
      B2: { input: '2' },
      A3: { input: 'Support' },
      B3: { input: '3' },
      A4: { input: 'Design' },
      B4: { input: 'n/a' },
      A6: { style: { bold: true } },
    },
    { filter: { headerRow: 0, hidden: { '0': ['Support'] } } },
  );

  it('dataExtent counts inputs only', () => {
    expect(dataExtent(data)).toEqual({ rows: 3, cols: 1 });
    expect(dataExtent(sheet({}))).toEqual({ rows: -1, cols: -1 });
  });

  it('hiddenRowsOf hides the rows holding a hidden value; columnValues counts each value', () => {
    const store = storeOf(data);
    expect([...hiddenRowsOf(store, data)]).toEqual([2]);
    expect(hiddenRowsOf(store, sheet({}))).toEqual(new Set());
    expect(columnValues(store, data, 0, 0)).toEqual([
      { value: 'Design', count: 2 },
      { value: 'Support', count: 1 },
    ]);
  });

  it('dataRange is the selection when it spans cells, else the data under (or with) the header', () => {
    expect(dataRange(data, range(1, 0, 2, 1), 0, false)).toEqual(range(1, 0, 2, 1));
    expect(dataRange(data, range(1, 1, 1, 1), 0, false)).toEqual(range(1, 0, 3, 1));
    expect(dataRange(data, range(1, 1, 1, 1), 0, true)).toEqual(range(0, 0, 3, 1));
  });

  it('selectionStats sums numbers and counts filled cells', () => {
    const store = storeOf(data);
    expect(selectionStats(store, data, range(0, 0, 5, 1))).toEqual({ numbers: 2, filled: 8, sum: 5 });
  });
});

describe('chartData', () => {
  it('reads categories from the first column and series from the first row', () => {
    const store = storeOf(
      sheet({
        A1: { input: 'Item' },
        B1: { input: 'Q3' },
        C1: { input: 'Q4' },
        A2: { input: 'Hosting' },
        B2: { input: '10' },
        C2: { input: 'x' },
        A3: { input: 'Design' },
        B3: { input: '=B2*2' },
        C3: { input: '5' },
      }),
    );
    expect(chartData(store, 's1', { range: 'A1:C3' })).toEqual({
      categories: ['Hosting', 'Design'],
      series: [
        { id: 'c1', label: 'Q3', values: [10, 20] },
        { id: 'c2', label: 'Q4', values: [0, 5] },
      ],
    });
  });

  it('one column is one unnamed series over row numbers; a bad range draws nothing', () => {
    const store = storeOf(sheet({ B2: { input: '4' }, B3: { input: '6' } }));
    expect(chartData(store, 's1', { range: 'B2:B3' })).toEqual({
      categories: ['2', '3'],
      series: [{ id: 'c1', label: '', values: [4, 6] }],
    });
    expect(chartData(store, 's1', { range: 'nope' })).toEqual({ categories: [], series: [] });
  });
});
