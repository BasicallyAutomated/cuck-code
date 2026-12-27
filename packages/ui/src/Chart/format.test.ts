import { describe, expect, it } from 'vitest';
import { formatAxisValue, formatChange, formatValue } from './format.ts';

describe('formatValue', () => {
  it('writes each format for the catalog locale', () => {
    expect(formatValue(1234.56)).toBe('1,234.6');
    expect(formatValue(48_210, { kind: 'compact' })).toBe('48.2K');
    expect(formatValue(0.921, { kind: 'percent' })).toBe('92.1%');
    expect(formatValue(12_480, { kind: 'currency', currency: 'USD' })).toBe('$12,480');
    expect(formatValue(12.5, { kind: 'currency', currency: 'USD' })).toBe('$12.50');
  });

  it('writes durations in the largest readable unit', () => {
    expect(formatValue(3.4, { kind: 'duration' })).toBe('3.4s');
    expect(formatValue(210, { kind: 'duration' })).toBe('3.5m');
    expect(formatValue(7_560, { kind: 'duration' })).toBe('2.1h');
  });

  it('shortens long numbers and amounts on axes only', () => {
    expect(formatAxisValue(2_000)).toBe('2K');
    expect(formatAxisValue(1_200_000, { kind: 'currency', currency: 'USD' })).toBe('$1.2M');
    expect(formatAxisValue(0.5, { kind: 'percent' })).toBe('50%');
  });

  it('writes a change without its sign (the direction is said in words)', () => {
    expect(formatChange(-0.128)).toBe('12.8%');
    expect(formatChange(0.056)).toBe('5.6%');
  });
});
