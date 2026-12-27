import { describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from './address.ts';
import { sheetError, type CellValue } from './values.ts';
import { Workbook, type CellRef } from './workbook.ts';

/** A workbook with Sheet1 (s1) and Sheet2 (s2), and a log of every formula evaluation. */
function setup() {
  const evaluated: string[] = [];
  const book = new Workbook({
    now: () => new Date(Date.UTC(2026, 9, 16)),
    onEvaluate: (ref) => {
      evaluated.push(`${ref.sheetId}!${formatAddress(ref)}`);
    },
  });
  book.addSheet('s1', 'Sheet1');
  book.addSheet('s2', 'Sheet2');
  const at = (address: string): { sheetId: string; row: number; col: number } => {
    const [sheet, local] = address.includes('!') ? address.split('!') : ['s1', address];
    const point = parseAddress(local ?? '');
    if (point === null) throw new Error(address);
    return { sheetId: sheet ?? 's1', ...point };
  };
  const set = (cells: Readonly<Record<string, string>>): string[] => {
    evaluated.length = 0;
    const changed = book.setCells(Object.entries(cells).map(([address, input]) => ({ ...at(address), input })));
    return changed.map((ref) => `${ref.sheetId}!${formatAddress(ref)}`).sort();
  };
  const value = (address: string): CellValue => {
    const ref = at(address);
    return book.value(ref.sheetId, ref.row, ref.col);
  };
  const input = (address: string): string => {
    const ref = at(address);
    return book.input(ref.sheetId, ref.row, ref.col);
  };
  return { book, set, value, input, evaluated, at };
}

const CIRC = sheetError('#CIRC!');
const REF = sheetError('#REF!');

describe('Workbook: inputs and values', () => {
  it('reads literals and evaluates formulas', () => {
    const { set, value, input } = setup();
    set({ A1: '2', A2: '3', A3: '=A1*A2', A4: 'hello', A5: 'TRUE', A6: '12%', A7: "'007" });
    expect(value('A3')).toBe(6);
    expect(value('A4')).toBe('hello');
    expect(value('A5')).toBe(true);
    expect(value('A6')).toBe(0.12);
    expect(value('A7')).toBe('007');
    expect(input('A3')).toBe('=A1*A2');
    expect(value('B9')).toBeNull();
    expect(input('B9')).toBe('');
  });

  it('shows #ERROR! for a formula it cannot read, and keeps the input as typed', () => {
    const { set, value, input } = setup();
    set({ A1: '=SUM(1,' });
    expect(value('A1')).toEqual(sheetError('#ERROR!'));
    expect(input('A1')).toBe('=SUM(1,');
  });

  it('treats a lone = as text', () => {
    const { set, value } = setup();
    set({ A1: '=' });
    expect(value('A1')).toBe('=');
  });

  it('clears a cell with an empty input', () => {
    const { book, set, value } = setup();
    set({ A1: '5', B1: '=A1+1' });
    expect(set({ A1: '' })).toEqual(['s1!A1', 's1!B1']);
    expect(value('B1')).toBe(1);
    expect([...book.inputs('s1')]).toEqual([[0, 1, '=A1+1']]);
  });

  it('lists sparse inputs per sheet', () => {
    const { book, set } = setup();
    set({ A1: '1', C3: '=A1', 's2!B2': 'x' });
    expect([...book.inputs('s1')].sort()).toEqual([
      [0, 0, '1'],
      [2, 2, '=A1'],
    ]);
    expect([...book.inputs('s2')]).toEqual([[1, 1, 'x']]);
    expect([...book.inputs('nope')]).toEqual([]);
  });

  it('refuses an unknown sheet', () => {
    const { book } = setup();
    expect(() => book.setCells([{ sheetId: 'zz', row: 0, col: 0, input: '1' }])).toThrow();
  });
});

describe('Workbook: incremental recalculation', () => {
  it('recalculates only what a change reaches, once each, in order', () => {
    const { set, value, evaluated } = setup();
    set({ A1: '1', B1: '=A1*2', C1: '=B1+A1', D1: '=C1*10', E1: '7', F1: '=E1+1' });
    expect(value('D1')).toBe(30);
    const changed = set({ A1: '2' });
    expect(changed).toEqual(['s1!A1', 's1!B1', 's1!C1', 's1!D1']);
    expect(evaluated.sort()).toEqual(['s1!B1', 's1!C1', 's1!D1']);
    expect(value('D1')).toBe(60);
    expect(value('F1')).toBe(8);
  });

  it('evaluates a diamond once per cell', () => {
    const { set, evaluated } = setup();
    set({ A1: '1', B1: '=A1+1', C1: '=A1+2', D1: '=B1+C1' });
    set({ A1: '5' });
    expect(evaluated.filter((id) => id === 's1!D1')).toHaveLength(1);
    expect(evaluated).toHaveLength(3);
  });

  it('reports only cells whose value changed', () => {
    const { set } = setup();
    set({ A1: '1', B1: '=A1>0', C1: '=B1' });
    expect(set({ A1: '2' })).toEqual(['s1!A1']);
  });

  it('follows range dependencies, including into empty cells', () => {
    const { set, value, evaluated } = setup();
    set({ A1: '1', A2: '2', B1: '=SUM(A1:A100000)', C1: '=B1*2', D1: '=SUM(Z1:Z9)' });
    expect(value('C1')).toBe(6);
    set({ A500: '10' });
    expect(evaluated.sort()).toEqual(['s1!B1', 's1!C1']);
    expect(value('C1')).toBe(26);
  });

  it('follows references across sheets', () => {
    const { set, value } = setup();
    set({ 's2!A1': '4', A1: '=Sheet2!A1*2', B1: "=SUM('Sheet2'!A1:B2)" });
    expect(value('A1')).toBe(8);
    expect(set({ 's2!B2': '6' })).toEqual(['s1!B1', 's2!B2']);
    expect(value('B1')).toBe(10);
  });

  it('applies a batch and recalculates once', () => {
    const { set, value, evaluated } = setup();
    set({ C1: '=A1+B1' });
    set({ A1: '1', B1: '2' });
    expect(evaluated).toEqual(['s1!C1']);
    expect(value('C1')).toBe(3);
  });

  it('re-links a formula when it is edited', () => {
    const { set, value, evaluated } = setup();
    set({ A1: '1', B1: '2', C1: '=A1' });
    set({ C1: '=B1' });
    set({ A1: '100' });
    expect(evaluated).toEqual([]);
    expect(value('C1')).toBe(2);
  });

  it('refreshes volatile functions on recalculateAll', () => {
    let day = 16;
    const book = new Workbook({ now: () => new Date(Date.UTC(2026, 9, day)) });
    book.addSheet('s1', 'Sheet1');
    book.setCells([{ sheetId: 's1', row: 0, col: 0, input: '=DAY(TODAY())' }]);
    expect(book.value('s1', 0, 0)).toBe(16);
    day = 17;
    expect(book.value('s1', 0, 0)).toBe(16);
    book.recalculateAll();
    expect(book.value('s1', 0, 0)).toBe(17);
  });

  it('handles a long chain without overflowing the stack', () => {
    const { book } = setup();
    const changes = [{ sheetId: 's1', row: 0, col: 0, input: '1' }];
    for (let row = 1; row < 5000; row += 1) changes.push({ sheetId: 's1', row, col: 0, input: `=A${String(row)}+1` });
    book.setCells(changes);
    expect(book.value('s1', 4999, 0)).toBe(5000);
    book.setCells([{ sheetId: 's1', row: 0, col: 0, input: '10' }]);
    expect(book.value('s1', 4999, 0)).toBe(5009);
  });
});

describe('Workbook: cycles', () => {
  it('marks every cell on a cycle #CIRC! and propagates it', () => {
    const { set, value } = setup();
    set({ A1: '=B1+1', B1: '=C1+1', C1: '=A1+1', D1: '=C1*2', E1: '=IFERROR(D1,"cycle")', F1: '5' });
    expect(value('A1')).toEqual(CIRC);
    expect(value('B1')).toEqual(CIRC);
    expect(value('C1')).toEqual(CIRC);
    expect(value('D1')).toEqual(CIRC);
    expect(value('E1')).toBe('cycle');
    expect(value('F1')).toBe(5);
  });

  it('marks a cell that reads itself, directly or through a range', () => {
    const { set, value } = setup();
    set({ A1: '=A1+1', B1: '=SUM(B1:B3)', B2: '4' });
    expect(value('A1')).toEqual(CIRC);
    expect(value('B1')).toEqual(CIRC);
  });

  it('recovers when the cycle is broken', () => {
    const { set, value } = setup();
    set({ A1: '=B1', B1: '=A1' });
    expect(value('A1')).toEqual(CIRC);
    set({ B1: '3' });
    expect(value('A1')).toBe(3);
    expect(value('B1')).toBe(3);
  });

  it('spans sheets', () => {
    const { set, value } = setup();
    set({ A1: '=Sheet2!A1', 's2!A1': '=Sheet1!A1' });
    expect(value('A1')).toEqual(CIRC);
    expect(value('s2!A1')).toEqual(CIRC);
  });
});

describe('Workbook: precedents and dependents', () => {
  it('lists direct edges, ranges expanded', () => {
    const { book, set, at } = setup();
    set({ A1: '1', C1: '=A1+SUM(B1:B2)', D1: '=C1' });
    const key = (refs: readonly CellRef[]) => refs.map((ref) => `${ref.sheetId}!${formatAddress(ref)}`).sort();
    expect(key(book.precedents(at('C1')))).toEqual(['s1!A1', 's1!B1', 's1!B2']);
    expect(key(book.dependents(at('A1')))).toEqual(['s1!C1']);
    expect(key(book.dependents(at('B2')))).toEqual(['s1!C1']);
    expect(key(book.dependents(at('C1')))).toEqual(['s1!D1']);
    expect(book.precedents(at('A1'))).toEqual([]);
  });
});

describe('Workbook: sheets', () => {
  it('renames a sheet and rewrites the formulas that name it', () => {
    const { book, set, input, value } = setup();
    set({ 's2!A1': '9', A1: '=Sheet2!A1+1', B1: "=SUM('sheet2'!A1:A2)" });
    book.renameSheet('s2', 'Data 2026');
    expect(input('A1')).toBe("='Data 2026'!A1+1");
    expect(input('B1')).toBe("=SUM('Data 2026'!A1:A2)");
    expect(value('A1')).toBe(10);
    expect(book.sheetName('s2')).toBe('Data 2026');
    expect(book.sheetIdByName('DATA 2026')).toBe('s2');
    expect(() => {
      book.renameSheet('s1', 'data 2026');
    }).toThrow();
  });

  it('removes a sheet: references to it become #REF!', () => {
    const { book, set, input, value } = setup();
    set({ 's2!A1': '9', A1: '=Sheet2!A1+1', B1: '=A1' });
    book.removeSheet('s2');
    expect(input('A1')).toBe('=#REF!+1');
    expect(value('A1')).toEqual(REF);
    expect(value('B1')).toEqual(REF);
    expect(book.sheetIds()).toEqual(['s1']);
  });

  it('resolves a formula that named a sheet before it existed', () => {
    const { book, set, value } = setup();
    set({ A1: '=Later!A1*2' });
    expect(value('A1')).toEqual(REF);
    book.addSheet('s3', 'Later');
    book.setCells([{ sheetId: 's3', row: 0, col: 0, input: '4' }]);
    expect(value('A1')).toBe(8);
  });

  it('refuses duplicate ids and names', () => {
    const { book } = setup();
    expect(() => {
      book.addSheet('s1', 'Other');
    }).toThrow();
    expect(() => {
      book.addSheet('s9', 'sheet1');
    }).toThrow();
  });
});

describe('Workbook: inserting and deleting rows and columns', () => {
  it('moves cells and rewrites references on insert', () => {
    const { book, set, input, value } = setup();
    set({ A1: '1', A2: '2', A3: '3', B1: '=SUM(A1:A3)', B5: '=A2*10', C1: '=$A$3' });
    book.insertRows('s1', 1, 2);
    expect(value('A4')).toBe(2);
    expect(input('B1')).toBe('=SUM(A1:A5)');
    expect(input('B7')).toBe('=A4*10');
    expect(input('C1')).toBe('=$A$5');
    expect(value('B1')).toBe(6);
    expect(value('B7')).toBe(20);
    expect(value('B5')).toBeNull();
  });

  it('does not grow a range for rows inserted at its first row or after its last', () => {
    const { book, set, input } = setup();
    set({ B1: '=SUM(A2:A3)' });
    book.insertRows('s1', 1, 1);
    expect(input('B1')).toBe('=SUM(A3:A4)');
    book.insertRows('s1', 4, 1);
    expect(input('B1')).toBe('=SUM(A3:A4)');
  });

  it('turns references into deleted rows into #REF! and shrinks ranges', () => {
    const { book, set, input, value } = setup();
    set({ A1: '1', A2: '2', A3: '3', A4: '4', B1: '=A2+1', C1: '=SUM(A1:A4)', D1: '=A4', E1: '=SUM(A2:A3)' });
    book.deleteRows('s1', 1, 2);
    expect(input('B1')).toBe('=#REF!+1');
    expect(value('B1')).toEqual(REF);
    expect(input('C1')).toBe('=SUM(A1:A2)');
    expect(value('C1')).toBe(5);
    expect(input('D1')).toBe('=A2');
    expect(input('E1')).toBe('=SUM(#REF!)');
    expect(value('A2')).toBe(4);
  });

  it('deletes the row a formula is on', () => {
    const { book, set, value } = setup();
    set({ A1: '1', A2: '=A1', A3: '=A2+1' });
    book.deleteRows('s1', 1, 1);
    expect(value('A2')).toEqual(REF);
  });

  it('inserts and deletes columns', () => {
    const { book, set, input, value } = setup();
    set({ A1: '1', B1: '2', C1: '=A1+B1', D1: '=SUM(A1:B1)' });
    book.insertColumns('s1', 1, 1);
    expect(input('D1')).toBe('=A1+C1');
    expect(input('E1')).toBe('=SUM(A1:C1)');
    expect(value('D1')).toBe(3);
    book.deleteColumns('s1', 0, 1);
    expect(input('C1')).toBe('=#REF!+B1');
    expect(input('D1')).toBe('=SUM(A1:B1)');
    expect(value('D1')).toBe(2);
  });

  it('rewrites references from other sheets, not unqualified ones there', () => {
    const { book, set, input } = setup();
    set({ 's2!A1': '=Sheet1!A5+A5', A5: '1' });
    book.insertRows('s1', 0, 3);
    expect(input('s2!A1')).toBe('=Sheet1!A8+A5');
  });

  it('ignores empty or negative changes', () => {
    const { book, set, input } = setup();
    set({ B1: '=A2' });
    book.insertRows('s1', 0, 0);
    book.deleteRows('s1', -1, 2);
    expect(input('B1')).toBe('=A2');
  });
});
