/** The sheet store: edits through the workbook, styles, structure, history, sort, fill and paste. */
import { describe, expect, it, vi } from 'vitest';
import type { SheetContent, SheetData } from '../../api/contract/index.ts';
import { createSheetStore, type SheetStore } from './store.ts';

const sheet = (
  id: string,
  name: string,
  cells: SheetData['cells'] = {},
  extra: Partial<SheetData> = {},
): SheetData => ({
  id,
  name,
  rowCount: 20,
  columnCount: 8,
  cells,
  ...extra,
});

const one = (cells: SheetData['cells'] = {}, extra: Partial<SheetData> = {}): SheetContent => ({
  sheets: [sheet('s1', 'Sheet 1', cells, extra)],
});

const make = (content: SheetContent, historyLimit?: number): SheetStore =>
  createSheetStore(content, { locale: 'en-US', ...(historyLimit === undefined ? {} : { historyLimit }) });

const cells = (store: SheetStore, id = 's1') =>
  store.getSnapshot().content.sheets.find((s) => s.id === id)?.cells ?? {};
const sheetOf = (store: SheetStore, id = 's1') => {
  const found = store.getSnapshot().content.sheets.find((s) => s.id === id);
  if (found === undefined) throw new Error('no sheet');
  return found;
};
const set = (store: SheetStore, row: number, col: number, input: string, sheetId = 's1') => {
  store.apply({ kind: 'setInputs', sheetId, cells: [{ row, col, input }] });
};

describe('sheet store: inputs and values', () => {
  it('computes values on load and recalculates dependents on edit, notifying once per change', () => {
    const store = make(one({ A1: { input: '2' }, A2: { input: '=A1*3' } }));
    expect(store.value('s1', 1, 0)).toBe(6);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const before = store.getSnapshot();
    set(store, 0, 0, '5');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.value('s1', 1, 0)).toBe(15);
    expect(store.getSnapshot()).not.toBe(before);
    expect(store.getSnapshot().revision).toBe(before.revision + 1);
    unsubscribe();
    set(store, 0, 0, '6');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('ignores an edit that changes nothing (no history, no notification)', () => {
    const store = make(one({ A1: { input: '2' } }));
    const listener = vi.fn();
    store.subscribe(listener);
    set(store, 0, 0, '2');
    expect(listener).not.toHaveBeenCalled();
    expect(store.getSnapshot().canUndo).toBe(false);
  });

  it('clears a cell with an empty input but keeps its style', () => {
    const store = make(one({ A1: { input: '2', style: { bold: true } } }));
    set(store, 0, 0, '');
    expect(cells(store)['A1']).toEqual({ style: { bold: true } });
    expect(store.value('s1', 0, 0)).toBeNull();
  });

  it('gives a typed percent, currency or date its format unless the cell has one', () => {
    const store = make(one({ B1: { style: { format: { kind: 'number', decimals: 2 } } } }));
    set(store, 0, 0, '12%');
    expect(store.value('s1', 0, 0)).toBeCloseTo(0.12);
    expect(cells(store)['A1']?.style?.format?.kind).toBe('percent');
    expect(store.display('s1', 0, 0)).toBe('12%');
    set(store, 1, 0, '2026-10-16');
    expect(cells(store)['A2']?.style?.format).toEqual({ kind: 'date' });
    expect(store.display('s1', 1, 0)).toMatch(/2026/);
    set(store, 0, 1, '12%');
    expect(cells(store)['B1']?.style?.format?.kind).toBe('number');
    set(store, 2, 0, '=1+1');
    expect(cells(store)['A3']?.style).toBeUndefined();
  });

  it('displays with the format and the locale', () => {
    const store = createSheetStore(
      one({
        A1: { input: '1234.5', style: { format: { kind: 'currency', currency: 'EUR', decimals: 2 } } },
        A2: { input: '=1/0' },
      }),
      { locale: 'de-DE' },
    );
    expect(store.display('s1', 0, 0)).toMatch(/1\.234,50/);
    expect(store.display('s1', 1, 0)).toBe('#DIV/0!');
  });

  it('reads TODAY() from the injected clock', () => {
    const store = createSheetStore(one({ A1: { input: '=YEAR(TODAY())' } }), {
      locale: 'en-US',
      now: () => new Date(Date.UTC(2031, 4, 2)),
    });
    expect(store.value('s1', 0, 0)).toBe(2031);
  });
});

describe('sheet store: styles', () => {
  it('patches a range, merges with what is there and removes keys set to null or false', () => {
    const store = make(one({ A1: { input: 'x', style: { italic: true } } }));
    const range = { start: { row: 0, col: 0 }, end: { row: 1, col: 1 } };
    store.apply({ kind: 'setStyle', sheetId: 's1', range, patch: { bold: true, fill: 'accent' } });
    expect(cells(store)['A1']).toEqual({ input: 'x', style: { italic: true, bold: true, fill: 'accent' } });
    expect(cells(store)['B2']).toEqual({ style: { bold: true, fill: 'accent' } });
    store.apply({ kind: 'setStyle', sheetId: 's1', range, patch: { bold: false, fill: null } });
    expect(cells(store)['A1']).toEqual({ input: 'x', style: { italic: true } });
    expect(cells(store)['B2']).toBeUndefined();
  });

  it('clears contents (styles stay) or everything (inputs stay, styles go)', () => {
    const store = make(one({ A1: { input: '1', style: { bold: true } }, C3: { input: 'out' } }));
    const range = { start: { row: 0, col: 0 }, end: { row: 1, col: 1 } };
    store.apply({ kind: 'clear', sheetId: 's1', range, what: 'contents' });
    expect(cells(store)['A1']).toEqual({ style: { bold: true } });
    expect(cells(store)['C3']).toEqual({ input: 'out' });
    set(store, 0, 0, '2');
    store.apply({ kind: 'clear', sheetId: 's1', range, what: 'all' });
    expect(cells(store)['A1']).toBeUndefined();
  });
});

describe('sheet store: structure', () => {
  const base = (): SheetContent => ({
    sheets: [
      sheet(
        's1',
        'Data',
        {
          A1: { input: '1', style: { bold: true } },
          A2: { input: '2' },
          A3: { input: '=SUM(A1:A2)' },
          B2: { input: '=A2*10', style: { fill: 'accent' } },
        },
        {
          rowHeights: { '1': 40 },
          columnWidths: { '1': 150 },
          charts: [{ id: 'c', type: 'bar', range: 'A1:B3', title: 'T' }],
          filter: { headerRow: 1, hidden: { '1': ['x'] } },
          frozen: { rows: 2, columns: 1 },
        },
      ),
      sheet('s2', 'Other', { A1: { input: '=Data!A3+1' } }),
    ],
  });

  it('inserts rows: moves inputs, styles, sizes, charts, the filter, the frozen rows and formulas on every sheet', () => {
    const store = make(base());
    store.apply({ kind: 'insertRows', sheetId: 's1', at: 1, count: 2 });
    const data = sheetOf(store);
    expect(data.rowCount).toBe(22);
    expect(data.cells['A1']).toEqual({ input: '1', style: { bold: true } });
    expect(data.cells['A4']).toEqual({ input: '2' });
    expect(data.cells['A5']?.input).toBe('=SUM(A1:A4)');
    expect(data.cells['B4']).toEqual({ input: '=A4*10', style: { fill: 'accent' } });
    expect(data.rowHeights).toEqual({ '3': 40 });
    expect(data.charts?.[0]?.range).toBe('A1:B5');
    expect(data.filter?.headerRow).toBe(3);
    expect(data.frozen).toEqual({ rows: 4, columns: 1 });
    expect(sheetOf(store, 's2').cells['A1']?.input).toBe('=Data!A5+1');
    expect(store.value('s1', 4, 0)).toBe(3);
    expect(store.value('s2', 0, 0)).toBe(4);
  });

  it('deletes rows: dropped cells go, references to them become #REF!, sizes and charts shrink', () => {
    const store = make(base());
    store.apply({ kind: 'deleteRows', sheetId: 's1', at: 1, count: 1 });
    const data = sheetOf(store);
    expect(data.rowCount).toBe(19);
    expect(data.cells['B2']).toBeUndefined();
    expect(data.cells['A2']?.input).toBe('=SUM(A1:A1)');
    expect(data.rowHeights).toEqual({});
    expect(data.charts?.[0]?.range).toBe('A1:B2');
    expect(data.filter).toBeUndefined();
    expect(data.frozen).toEqual({ rows: 1, columns: 1 });
    expect(store.value('s1', 1, 0)).toBe(1);
  });

  it('inserts and deletes columns, moving widths and the filter columns', () => {
    const store = make(base());
    store.apply({ kind: 'insertColumns', sheetId: 's1', at: 0, count: 1 });
    let data = sheetOf(store);
    expect(data.columnCount).toBe(9);
    expect(data.cells['B1']).toEqual({ input: '1', style: { bold: true } });
    expect(data.cells['C2']?.input).toBe('=B2*10');
    expect(data.columnWidths).toEqual({ '2': 150 });
    expect(data.filter?.hidden).toEqual({ '2': ['x'] });
    expect(data.frozen).toEqual({ rows: 2, columns: 2 });
    store.apply({ kind: 'deleteColumns', sheetId: 's1', at: 2, count: 1 });
    data = sheetOf(store);
    expect(data.columnCount).toBe(8);
    expect(data.columnWidths).toEqual({});
    expect(data.filter?.hidden).toEqual({});
    expect(data.cells['C2']).toBeUndefined();
  });

  it('never deletes the last row and never grows past the limit', () => {
    const store = make(one({}, { rowCount: 2 }));
    store.apply({ kind: 'deleteRows', sheetId: 's1', at: 0, count: 5 });
    expect(sheetOf(store).rowCount).toBe(1);
    store.apply({ kind: 'deleteRows', sheetId: 's1', at: 0, count: 1 });
    expect(sheetOf(store).rowCount).toBe(1);
    expect(store.getSnapshot().canUndo).toBe(true);
  });

  it('adds, renames (rewriting references) and removes sheets; never the last one', () => {
    const store = make(base());
    store.apply({ kind: 'renameSheet', sheetId: 's1', name: 'Q4 data' });
    expect(sheetOf(store, 's2').cells['A1']?.input).toBe("='Q4 data'!A3+1");
    expect(store.value('s2', 0, 0)).toBe(4);
    store.apply({ kind: 'addSheet', sheet: sheet('s3', 'Third') });
    expect(store.getSnapshot().content.sheets.map((s) => s.name)).toEqual(['Q4 data', 'Other', 'Third']);
    store.apply({ kind: 'removeSheet', sheetId: 's1' });
    expect(store.value('s2', 0, 0)).toEqual({ kind: 'error', code: '#REF!' });
    store.apply({ kind: 'removeSheet', sheetId: 's2' });
    store.apply({ kind: 'removeSheet', sheetId: 's3' });
    expect(store.getSnapshot().content.sheets).toHaveLength(1);
  });

  it('resizes, freezes and unfreezes', () => {
    const store = make(one());
    store.apply({ kind: 'resizeColumn', sheetId: 's1', col: 2, width: 123.6 });
    store.apply({ kind: 'resizeRow', sheetId: 's1', row: 1, height: 44 });
    store.apply({ kind: 'freeze', sheetId: 's1', rows: 1, columns: 2 });
    expect(sheetOf(store)).toMatchObject({
      columnWidths: { '2': 124 },
      rowHeights: { '1': 44 },
      frozen: { rows: 1, columns: 2 },
    });
    store.apply({ kind: 'freeze', sheetId: 's1', rows: 0, columns: 0 });
    expect(sheetOf(store).frozen).toBeUndefined();
  });

  it('adds, updates and removes charts; sets and clears the filter', () => {
    const store = make(one());
    const chart = { id: 'c1', type: 'bar' as const, range: 'A1:B3', title: 'T' };
    store.apply({ kind: 'addChart', sheetId: 's1', chart });
    store.apply({ kind: 'updateChart', sheetId: 's1', chart: { ...chart, type: 'line' } });
    expect(sheetOf(store).charts).toEqual([{ ...chart, type: 'line' }]);
    store.apply({ kind: 'removeChart', sheetId: 's1', chartId: 'c1' });
    expect(sheetOf(store).charts).toBeUndefined();
    store.apply({ kind: 'setFilter', sheetId: 's1', filter: { headerRow: 0, hidden: { '0': ['a'] } } });
    expect(sheetOf(store).filter).toEqual({ headerRow: 0, hidden: { '0': ['a'] } });
    store.apply({ kind: 'setFilter', sheetId: 's1', filter: null });
    expect(sheetOf(store).filter).toBeUndefined();
  });
});

describe('sheet store: history', () => {
  it('undoes and redoes edits, styles and structure; a new edit drops the redo stack', () => {
    const store = make(one({ A1: { input: '1' }, A2: { input: '=A1+1' } }));
    set(store, 0, 0, '5');
    store.apply({
      kind: 'setStyle',
      sheetId: 's1',
      range: { start: { row: 0, col: 0 }, end: { row: 0, col: 0 } },
      patch: { bold: true },
    });
    store.apply({ kind: 'insertRows', sheetId: 's1', at: 0, count: 1 });
    expect(store.value('s1', 2, 0)).toBe(6);
    store.undo();
    expect(sheetOf(store).rowCount).toBe(20);
    expect(store.value('s1', 1, 0)).toBe(6);
    store.undo();
    expect(cells(store)['A1']).toEqual({ input: '5' });
    store.undo();
    expect(store.value('s1', 1, 0)).toBe(2);
    expect(store.getSnapshot().canUndo).toBe(false);
    expect(store.getSnapshot().canRedo).toBe(true);
    store.redo();
    expect(store.value('s1', 1, 0)).toBe(6);
    set(store, 0, 0, '9');
    expect(store.getSnapshot().canRedo).toBe(false);
    store.redo();
    expect(store.value('s1', 1, 0)).toBe(10);
  });

  it('keeps at most `historyLimit` steps', () => {
    const store = make(one(), 3);
    for (let n = 1; n <= 5; n += 1) set(store, 0, 0, String(n));
    store.undo();
    store.undo();
    store.undo();
    expect(store.getSnapshot().canUndo).toBe(false);
    expect(store.value('s1', 0, 0)).toBe(2);
  });

  it('replace takes another copy and starts history again', () => {
    const store = make(one({ A1: { input: '1' } }));
    set(store, 0, 0, '2');
    store.replace(one({ A1: { input: '7' }, A2: { input: '=A1' } }));
    expect(store.value('s1', 1, 0)).toBe(7);
    expect(store.getSnapshot().canUndo).toBe(false);
  });
});

describe('sheet store: sort, fill, paste', () => {
  it('sorts rows by a column, stable, blanks last either way, shifting formulas with their rows', () => {
    const store = make(
      one({
        A1: { input: 'b' },
        B1: { input: '2', style: { bold: true } },
        A2: { input: 'a' },
        B2: { input: '1' },
        A3: { input: 'c' },
        A4: { input: 'a' },
        B4: { input: '1' },
        C4: { input: '=B4*2' },
      }),
    );
    const range = { start: { row: 0, col: 0 }, end: { row: 3, col: 2 } };
    store.apply({ kind: 'sort', sheetId: 's1', range, column: 1, direction: 'ascending' });
    expect([0, 1, 2, 3].map((row) => store.display('s1', row, 0))).toEqual(['a', 'a', 'b', 'c']);
    expect(cells(store)['C2']?.input).toBe('=B2*2');
    expect(store.value('s1', 1, 2)).toBe(2);
    expect(cells(store)['B3']).toEqual({ input: '2', style: { bold: true } });
    store.apply({ kind: 'sort', sheetId: 's1', range, column: 1, direction: 'descending' });
    expect([0, 1, 2, 3].map((row) => store.display('s1', row, 0))).toEqual(['b', 'a', 'a', 'c']);
  });

  it('fills a number series down, repeats text, shifts formulas and copies styles', () => {
    const store = make(
      one({
        A1: { input: '1' },
        A2: { input: '2' },
        B1: { input: 'x', style: { italic: true } },
        C1: { input: '=A1*10' },
      }),
    );
    store.apply({
      kind: 'fill',
      sheetId: 's1',
      source: { start: { row: 0, col: 0 }, end: { row: 1, col: 0 } },
      target: { start: { row: 0, col: 0 }, end: { row: 4, col: 0 } },
    });
    expect([2, 3, 4].map((row) => store.value('s1', row, 0))).toEqual([3, 4, 5]);
    store.apply({
      kind: 'fill',
      sheetId: 's1',
      source: { start: { row: 0, col: 1 }, end: { row: 0, col: 2 } },
      target: { start: { row: 0, col: 1 }, end: { row: 2, col: 2 } },
    });
    expect(cells(store)['B3']).toEqual({ input: 'x', style: { italic: true } });
    expect(cells(store)['C3']?.input).toBe('=A3*10');
    expect(store.value('s1', 2, 2)).toBe(30);
  });

  it('fills upward and leftward', () => {
    const store = make(one({ C5: { input: '3' }, C6: { input: '4' }, E1: { input: '=E2' } }));
    store.apply({
      kind: 'fill',
      sheetId: 's1',
      source: { start: { row: 4, col: 2 }, end: { row: 5, col: 2 } },
      target: { start: { row: 2, col: 2 }, end: { row: 5, col: 2 } },
    });
    expect(store.value('s1', 3, 2)).toBe(2);
    expect(store.value('s1', 2, 2)).toBe(1);
    store.apply({
      kind: 'fill',
      sheetId: 's1',
      source: { start: { row: 0, col: 4 }, end: { row: 0, col: 4 } },
      target: { start: { row: 0, col: 2 }, end: { row: 0, col: 4 } },
    });
    expect(cells(store)['D1']?.input).toBe('=D2');
    expect(cells(store)['C1']?.input).toBe('=C2');
  });

  it('pastes an in-app copy with styles and shifted formulas, a cut without shifting, and outside values as typed', () => {
    const store = make(one({ A1: { input: '4' }, A2: { input: '5' } }));
    const block = [[{ input: '=A1*2', style: { bold: true } }]];
    store.apply({
      kind: 'paste',
      sheetId: 's1',
      at: { row: 1, col: 1 },
      block: { cells: block, internal: true, origin: { row: 0, col: 1 } },
    });
    expect(cells(store)['B2']).toEqual({ input: '=A2*2', style: { bold: true } });
    expect(store.value('s1', 1, 1)).toBe(10);
    store.apply({ kind: 'paste', sheetId: 's1', at: { row: 3, col: 3 }, block: { cells: block, internal: true } });
    expect(cells(store)['D4']).toEqual({ input: '=A1*2', style: { bold: true } });
    store.apply({
      kind: 'paste',
      sheetId: 's1',
      at: { row: 5, col: 0 },
      block: { cells: [[{ input: '7' }, { input: 'b' }]] },
    });
    expect(store.value('s1', 5, 0)).toBe(7);
    expect(store.value('s1', 5, 1)).toBe('b');
  });

  it('pastes only inside the sheet', () => {
    const store = make(one({}, { rowCount: 2, columnCount: 2 }));
    store.apply({
      kind: 'paste',
      sheetId: 's1',
      at: { row: 1, col: 1 },
      block: {
        cells: [
          [{ input: '1' }, { input: '2' }],
          [{ input: '3' }, { input: '4' }],
        ],
      },
    });
    expect(Object.keys(cells(store))).toEqual(['B2']);
  });
});
