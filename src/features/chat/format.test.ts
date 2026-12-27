import { describe, expect, it } from 'vitest';
import { recencySection } from './format.ts';

/** A local wall-clock time (the groups follow the user's own calendar days, not UTC). */
const local = (year: number, month: number, day: number, hour = 12, minute = 0): Date =>
  new Date(year, month - 1, day, hour, minute);

describe('recencySection', () => {
  const now = local(2026, 10, 14, 9, 30);

  it('puts anything since local midnight in today, including a moment ago', () => {
    expect(recencySection(local(2026, 10, 14, 0, 0).toISOString(), now)).toBe('today');
    expect(recencySection(local(2026, 10, 14, 9, 29).toISOString(), now)).toBe('today');
  });

  it('puts the six calendar days before today in this week, and anything older in earlier', () => {
    expect(recencySection(local(2026, 10, 13, 23, 59).toISOString(), now)).toBe('week');
    expect(recencySection(local(2026, 10, 8, 0, 0).toISOString(), now)).toBe('week');
    expect(recencySection(local(2026, 10, 7, 23, 59).toISOString(), now)).toBe('earlier');
    expect(recencySection(local(2025, 10, 14).toISOString(), now)).toBe('earlier');
  });

  it('counts calendar days across a month boundary', () => {
    const early = local(2026, 11, 2, 8);
    expect(recencySection(local(2026, 10, 28).toISOString(), early)).toBe('week');
    expect(recencySection(local(2026, 10, 26).toISOString(), early)).toBe('earlier');
  });

  it('files an unreadable timestamp under earlier', () => {
    expect(recencySection('not a date', now)).toBe('earlier');
  });
});
