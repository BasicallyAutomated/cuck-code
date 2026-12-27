import { describe, expect, it } from 'vitest';
import { labelIndices, smoothPath, valueTicks, xOf, yOf } from './scale.ts';

describe('valueTicks', () => {
  it('runs from zero to a round top that covers the maximum', () => {
    expect(valueTicks(104)).toEqual([0, 50, 100, 150, 200]);
    expect(valueTicks(780)).toEqual([0, 200, 400, 600, 800]);
    expect(valueTicks(0.92)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    for (const max of [1, 3, 7, 99, 101, 2_345, 48_210]) expect(valueTicks(max).at(-1)).toBeGreaterThanOrEqual(max);
  });

  it('falls back to unit ticks when there is nothing to scale', () => {
    expect(valueTicks(0)).toEqual([0, 1, 2, 3, 4]);
    expect(valueTicks(Number.NaN)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('geometry', () => {
  it('maps values into the 0–100 box with zero at the bottom', () => {
    expect(yOf(0, 200)).toBe(100);
    expect(yOf(200, 200)).toBe(0);
    expect(yOf(-5, 200)).toBe(100);
    expect(xOf(0, 5)).toBe(0);
    expect(xOf(4, 5)).toBe(100);
    expect(xOf(0, 1)).toBe(50);
  });

  it('never overshoots between points (monotone curve)', () => {
    const points = [
      [0, 100],
      [50, 0],
      [100, 0],
    ] as const;
    const numbers = smoothPath(points).split(/[MC,]/).filter(Boolean).map(Number);
    const ys = numbers.filter((_, index) => index % 2 === 1);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100);
  });

  it('spreads at most `max` labels, keeping the first and the last', () => {
    expect(labelIndices(5, 7)).toEqual([0, 1, 2, 3, 4]);
    const picked = labelIndices(30, 7);
    expect(picked).toHaveLength(7);
    expect(picked[0]).toBe(0);
    expect(picked.at(-1)).toBe(29);
  });
});
