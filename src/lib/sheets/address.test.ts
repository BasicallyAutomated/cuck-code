import { describe, expect, it } from 'vitest';
import {
  columnIndex,
  columnName,
  formatAddress,
  formatRange,
  normalizeRange,
  parseAddress,
  parseRange,
  rangeContains,
  rangesOverlap,
  rangeSize,
} from './address.ts';
import { compareValues, isSheetError, sameValue, sheetError, type CellValue } from './values.ts';

describe('column names', () => {
  it.each([
    [0, 'A'],
    [25, 'Z'],
    [26, 'AA'],
    [51, 'AZ'],
    [52, 'BA'],
    [701, 'ZZ'],
    [702, 'AAA'],
    [16_383, 'XFD'],
  ])('%i ↔ %s', (index, name) => {
    expect(columnName(index)).toBe(name);
    expect(columnIndex(name)).toBe(index);
    expect(columnIndex(name.toLowerCase())).toBe(index);
  });

  it('rejects what is not a column', () => {
    expect(columnIndex('')).toBe(-1);
    expect(columnIndex('A1')).toBe(-1);
    expect(columnIndex('ABCD')).toBe(-1);
    expect(columnIndex('XFE')).toBe(-1);
    expect(() => columnName(-1)).toThrow(RangeError);
    expect(() => columnName(1.5)).toThrow(RangeError);
  });
});

describe('addresses', () => {
  it('formats and parses A1 text', () => {
    expect(formatAddress({ row: 0, col: 0 })).toBe('A1');
    expect(formatAddress({ row: 2, col: 1 })).toBe('B3');
    expect(parseAddress('B3')).toEqual({ row: 2, col: 1 });
    expect(parseAddress('$b$3')).toEqual({ row: 2, col: 1 });
    expect(parseAddress(' c10 ')).toEqual({ row: 9, col: 2 });
    expect(parseAddress('XFD1048576')).toEqual({ row: 1_048_575, col: 16_383 });
  });

  it.each(['', 'A0', '1A', 'A', '12', 'A1:B2', 'XFD1048577', 'A-1'])('rejects %j', (text) => {
    expect(parseAddress(text)).toBeNull();
  });
});

describe('ranges', () => {
  it('normalizes corners in any order', () => {
    expect(normalizeRange({ row: 5, col: 3 }, { row: 1, col: 0 })).toEqual({
      start: { row: 1, col: 0 },
      end: { row: 5, col: 3 },
    });
  });

  it('formats a range, and a single cell as one address', () => {
    expect(formatRange(normalizeRange({ row: 0, col: 0 }, { row: 2, col: 1 }))).toBe('A1:B3');
    expect(formatRange({ start: { row: 4, col: 2 }, end: { row: 4, col: 2 } })).toBe('C5');
  });

  it('parses ranges and single cells', () => {
    expect(parseRange('A1:B3')).toEqual({ start: { row: 0, col: 0 }, end: { row: 2, col: 1 } });
    expect(parseRange('B3:A1')).toEqual({ start: { row: 0, col: 0 }, end: { row: 2, col: 1 } });
    expect(parseRange('$A$1:$B$3')).toEqual({ start: { row: 0, col: 0 }, end: { row: 2, col: 1 } });
    expect(parseRange('C5')).toEqual({ start: { row: 4, col: 2 }, end: { row: 4, col: 2 } });
    expect(parseRange('A1:B')).toBeNull();
    expect(parseRange('A1:B2:C3')).toBeNull();
    expect(parseRange('')).toBeNull();
  });

  it('measures, contains and overlaps', () => {
    const range = parseRange('B2:D5');
    if (range === null) throw new Error('unreachable');
    expect(rangeSize(range)).toEqual({ rows: 4, cols: 3 });
    expect(rangeContains(range, { row: 1, col: 1 })).toBe(true);
    expect(rangeContains(range, { row: 4, col: 3 })).toBe(true);
    expect(rangeContains(range, { row: 5, col: 3 })).toBe(false);
    expect(rangeContains(range, { row: 0, col: 2 })).toBe(false);
    const other = parseRange('D5:F9');
    const apart = parseRange('E1:F1');
    if (other === null || apart === null) throw new Error('unreachable');
    expect(rangesOverlap(range, other)).toBe(true);
    expect(rangesOverlap(range, apart)).toBe(false);
  });
});

describe('values', () => {
  it('shares one frozen error per code', () => {
    expect(sheetError('#REF!')).toBe(sheetError('#REF!'));
    expect(Object.isFrozen(sheetError('#N/A'))).toBe(true);
    expect(isSheetError(sheetError('#DIV/0!'))).toBe(true);
    expect(isSheetError('#DIV/0!')).toBe(false);
    expect(isSheetError(null)).toBe(false);
  });

  it('compares values by error code', () => {
    expect(sameValue(sheetError('#N/A'), sheetError('#N/A'))).toBe(true);
    expect(sameValue(sheetError('#N/A'), sheetError('#REF!'))).toBe(false);
    expect(sameValue(1, 1)).toBe(true);
    expect(sameValue(null, '')).toBe(false);
  });

  it('sorts numbers, then text, then booleans, then errors, blanks last both ways', () => {
    const values: CellValue[] = [
      true,
      'banana',
      null,
      10,
      sheetError('#N/A'),
      'Apple',
      2,
      false,
      '',
      'item 10',
      'item 9',
    ];
    const ascending = values.toSorted((a, b) => compareValues(a, b));
    expect(ascending).toEqual([
      2,
      10,
      'Apple',
      'banana',
      'item 9',
      'item 10',
      false,
      true,
      sheetError('#N/A'),
      null,
      '',
    ]);
    const descending = values.toSorted((a, b) => compareValues(a, b, 'descending'));
    expect(descending.slice(0, 3)).toEqual([sheetError('#N/A'), true, false]);
    expect(descending.slice(-2)).toEqual([null, '']);
  });
});
