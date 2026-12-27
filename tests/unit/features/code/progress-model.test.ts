/** The progress board's small helpers (A2b.18): how long ago, and the bar's percentage. */
import { describe, expect, it } from 'vitest';
import { agoOf, percentDone } from '../../../../src/features/code/views/progress/progress-model.ts';

const NOW = '2026-11-16T12:00:00.000Z';
const before = (minutes: number): string => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();

describe('agoOf', () => {
  it('says now under a minute, then minutes, hours and days in the largest whole unit', () => {
    expect(agoOf(before(0), NOW)).toEqual({ unit: 'now' });
    expect(agoOf(before(47), NOW)).toEqual({ unit: 'minutes', count: 47 });
    expect(agoOf(before(119), NOW)).toEqual({ unit: 'minutes', count: 119 });
    expect(agoOf(before(180), NOW)).toEqual({ unit: 'hours', count: 3 });
    expect(agoOf(before(3 * 1440), NOW)).toEqual({ unit: 'days', count: 3 });
  });
  it('a time in the future or an unreadable one is now, never a negative', () => {
    expect(agoOf(before(-5), NOW)).toEqual({ unit: 'now' });
    expect(agoOf('not a time', NOW)).toEqual({ unit: 'now' });
  });
});

describe('percentDone', () => {
  it('rounds the share done, and an empty plan is 0', () => {
    expect(percentDone({ done: 6, left: 5, blocked: 3, total: 11 })).toBe(55);
    expect(percentDone({ done: 0, left: 0, blocked: 0, total: 0 })).toBe(0);
  });
});
