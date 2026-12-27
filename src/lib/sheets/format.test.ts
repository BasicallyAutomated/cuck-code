import { describe, expect, it } from 'vitest';
import {
  dateToSerial,
  extendSeries,
  formatCellValue,
  formatWithPattern,
  instantToSerial,
  parseCellInput,
  parseNumberText,
  roundHalfAway,
  serialToDate,
} from './format.ts';
import { sheetError } from './values.ts';

describe('date serials', () => {
  it('follows Excel', () => {
    expect(dateToSerial(1900, 1, 1)).toBe(1);
    expect(dateToSerial(1900, 2, 28)).toBe(59);
    expect(dateToSerial(1900, 3, 1)).toBe(61);
    expect(dateToSerial(2023, 3, 15)).toBe(45000);
    expect(dateToSerial(2026, 10, 16)).toBe(46311);
    expect(serialToDate(45000)).toEqual({ year: 2023, month: 3, day: 15 });
    expect(serialToDate(1)).toEqual({ year: 1900, month: 1, day: 1 });
    expect(serialToDate(61)).toEqual({ year: 1900, month: 3, day: 1 });
    expect(serialToDate(46311.75)).toEqual({ year: 2026, month: 10, day: 16 });
  });

  it('round-trips every day of a leap year', () => {
    for (let serial = dateToSerial(2024, 1, 1); serial <= dateToSerial(2024, 12, 31); serial += 1) {
      const { year, month, day } = serialToDate(serial);
      expect(dateToSerial(year, month, day)).toBe(serial);
    }
  });

  it('reads an instant in UTC with its time of day', () => {
    expect(instantToSerial(new Date(Date.UTC(2026, 9, 16, 6)))).toBe(46311.25);
  });
});

describe('formatCellValue', () => {
  it('writes general values', () => {
    expect(formatCellValue(null, undefined, 'en')).toBe('');
    expect(formatCellValue('text', { kind: 'number', decimals: 2 }, 'en')).toBe('text');
    expect(formatCellValue(true, undefined, 'en')).toBe('TRUE');
    expect(formatCellValue(false, undefined, 'en')).toBe('FALSE');
    expect(formatCellValue(sheetError('#N/A'), undefined, 'en')).toBe('#N/A');
    expect(formatCellValue(0, undefined, 'en')).toBe('0');
    expect(formatCellValue(1234567, undefined, 'en')).toBe('1234567');
    expect(formatCellValue(1 / 3, undefined, 'en')).toBe('0.3333333333');
    expect(formatCellValue(-2.5, { kind: 'general' }, 'en')).toBe('-2.5');
    expect(formatCellValue(123456789012345, undefined, 'en')).toBe('123456789000000');
    expect(formatCellValue(1e20, undefined, 'en')).toBe('1E+20');
    expect(formatCellValue(1.5e-12, undefined, 'en')).toBe('1.5E-12');
    expect(formatCellValue(2.5, undefined, 'de')).toBe('2,5');
  });

  it('writes numbers, amounts, percentages and dates', () => {
    expect(formatCellValue(1234.5, { kind: 'number', decimals: 2 }, 'en')).toBe('1,234.50');
    expect(formatCellValue(1234.5, { kind: 'number', decimals: 0 }, 'en')).toBe('1,235');
    expect(formatCellValue(1234.5, { kind: 'currency', currency: 'USD', decimals: 2 }, 'en-US')).toBe('$1,234.50');
    expect(formatCellValue(-5, { kind: 'currency', currency: 'EUR', decimals: 0 }, 'en')).toBe('-€5');
    expect(formatCellValue(0.256, { kind: 'percent', decimals: 1 }, 'en')).toBe('25.6%');
    expect(formatCellValue(46311, { kind: 'date' }, 'en-US')).toBe('Oct 16, 2026');
    expect(formatCellValue(46311, { kind: 'date' }, 'en-GB')).toBe('16 Oct 2026');
    expect(formatCellValue(-1, { kind: 'date' }, 'en')).toBe('-1');
    expect(formatCellValue(1, { kind: 'currency', currency: 'NOPE!', decimals: 2 }, 'en')).toBe('1');
    expect(formatCellValue(Number.NaN, undefined, 'en')).toBe('#NUM!');
  });
});

describe('parseCellInput', () => {
  it.each([
    ['', null],
    ['42', 42],
    ['-3', -3],
    ['+3', 3],
    ['1,234.5', 1234.5],
    ['1e3', 1000],
    ['.5', 0.5],
    [' 7 ', 7],
    ['true', true],
    ['FALSE', false],
    ['hello', 'hello'],
    ['1,23', '1,23'],
    ['1.2.3', '1.2.3'],
    ["'42", '42'],
    ["'", ''],
    ['2026-13-01', '2026-13-01'],
    ['2026-02-30', '2026-02-30'],
    ['--1', '--1'],
  ])('%j → %j', (text, value) => {
    expect(parseCellInput(text).value).toBe(value);
  });

  it('infers percent, currency and date formats', () => {
    expect(parseCellInput('12%')).toEqual({ value: 0.12, format: { kind: 'percent', decimals: 0 } });
    expect(parseCellInput('12.5%')).toEqual({ value: 0.125, format: { kind: 'percent', decimals: 1 } });
    expect(parseCellInput('$5')).toEqual({ value: 5, format: { kind: 'currency', currency: 'USD', decimals: 0 } });
    expect(parseCellInput('€1,200.50')).toEqual({
      value: 1200.5,
      format: { kind: 'currency', currency: 'EUR', decimals: 2 },
    });
    expect(parseCellInput('-$5')).toEqual({ value: -5, format: { kind: 'currency', currency: 'USD', decimals: 0 } });
    expect(parseCellInput('£3')).toMatchObject({ format: { currency: 'GBP' } });
    expect(parseCellInput('2026-10-16')).toEqual({ value: 46311, format: { kind: 'date' } });
    expect(parseCellInput('$x').value).toBe('$x');
  });

  it('reads plain number text', () => {
    expect(parseNumberText('1,000,000')).toBe(1_000_000);
    expect(parseNumberText('abc')).toBeNull();
    expect(parseNumberText('')).toBeNull();
    expect(parseNumberText('1e999')).toBeNull();
  });
});

describe('extendSeries', () => {
  it('continues an arithmetic series', () => {
    expect(extendSeries(['1', '2'], 3)).toEqual(['3', '4', '5']);
    expect(extendSeries(['10', '7.5'], 2)).toEqual(['5', '2.5']);
    expect(extendSeries(['0.1', '0.2', '0.3'], 2)).toEqual(['0.4', '0.5']);
    expect(extendSeries(['5', '5'], 2)).toEqual(['5', '5']);
  });

  it('answers null when the caller should copy', () => {
    expect(extendSeries(['1'], 3)).toBeNull();
    expect(extendSeries(['1', '2', '4'], 3)).toBeNull();
    expect(extendSeries(['1', 'x'], 3)).toBeNull();
    expect(extendSeries(['=A1', '=A2'], 3)).toBeNull();
    expect(extendSeries(['1', '2'], 0)).toBeNull();
  });
});

describe('rounding and TEXT patterns', () => {
  it('rounds half away from zero without float noise', () => {
    expect(roundHalfAway(2.5, 0)).toBe(3);
    expect(roundHalfAway(-2.5, 0)).toBe(-3);
    expect(roundHalfAway(1.005, 2)).toBe(1.01);
    expect(roundHalfAway(155, -1)).toBe(160);
  });

  it.each([
    [1234.5, '0', '1235'],
    [0.5, '0.00', '0.50'],
    [1234567.891, '#,##0.00', '1,234,567.89'],
    [0.1234, '0.0%', '12.3%'],
    [5, '"Total: "0', 'Total: 5'],
    [-0.001, '0.00', '0.00'],
    [7, '000', '007'],
    [1.5, '0.##', '1.5'],
    [2, '0.##', '2.'],
    [46311, 'yyyy', '2026'],
    [46311, 'yy-m-d', '26-10-16'],
    [46311, 'mmmm', 'October'],
    [46311, 'ddd', 'Fri'],
    [3, '0;(0)', '3'],
  ])('%s with %j is %j', (value, pattern, expected) => {
    expect(formatWithPattern(value, pattern)).toBe(expected);
  });
});
