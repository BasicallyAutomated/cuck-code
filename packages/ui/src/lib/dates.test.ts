import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addDays,
  addMinutes,
  addMonths,
  firstDayOfWeek,
  formatDate,
  formatTime,
  monthGrid,
  parseDateInput,
  parseTimeInput,
  startOfWeek,
  todayIso,
} from './dates.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('date arithmetic', () => {
  it('adds days and months across boundaries, clamping to the target month', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-15', -14)).toBe('2025-01-15');
  });

  it('builds six weeks starting on the given weekday, the month inside them', () => {
    const sundayFirst = monthGrid('2026-10-14', 0);
    expect(sundayFirst).toHaveLength(6);
    expect(sundayFirst[0]?.[0]).toBe('2026-09-27');
    expect(sundayFirst[0]?.[4]).toBe('2026-10-01');
    const mondayFirst = monthGrid('2026-10-14', 1);
    expect(mondayFirst[0]?.[0]).toBe('2026-09-28');
    expect(startOfWeek('2026-10-14', 1)).toBe('2026-10-12');
  });

  it('reads today in the local time zone', () => {
    expect(todayIso(new Date(2026, 9, 14, 23, 59))).toBe('2026-10-14');
  });
});

describe('firstDayOfWeek', () => {
  it('follows the locale: Sunday in the US, Monday in Germany', () => {
    expect(firstDayOfWeek('en-US')).toBe(0);
    expect(firstDayOfWeek('de-DE')).toBe(1);
  });

  it('falls back to the region when the engine has no week info', () => {
    const native = Intl.Locale;
    vi.spyOn(Intl, 'Locale').mockImplementation(function Locale(tag: string) {
      const locale = new native(tag);
      // An engine without week info: neither getWeekInfo() nor the weekInfo getter.
      return { maximize: () => locale.maximize(), getWeekInfo: undefined, weekInfo: undefined } as never;
    } as never);
    expect(firstDayOfWeek('en')).toBe(0);
    expect(firstDayOfWeek('fr-FR')).toBe(1);
  });
});

describe('formatting', () => {
  it('writes dates and times in the catalog locale', () => {
    expect(formatDate('2026-10-14')).toBe('Oct 14, 2026');
    expect(formatDate('2026-10-14', 'full')).toBe('Wednesday, October 14, 2026');
    expect(formatDate('2026-10-14', 'monthYear')).toBe('October 2026');
    expect(formatTime('14:30')).toMatch(/^2:30\sPM$/);
  });
});

describe('parseDateInput', () => {
  it.each([
    ['10/14/2026', '2026-10-14'],
    ['10/14/26', '2026-10-14'],
    ['2026-10-14', '2026-10-14'],
    ['Oct 14, 2026', '2026-10-14'],
    ['14 October 2026', '2026-10-14'],
    ['october 14 2026', '2026-10-14'],
    ['sept 3, 2026', '2026-09-03'],
  ])('reads %s', (text, iso) => {
    expect(parseDateInput(text)).toBe(iso);
  });

  it.each(['', 'tomorrow', '13/40/2026', '02/30/2026', '10/14', 'Foo 14, 2026'])('refuses %s', (text) => {
    expect(parseDateInput(text)).toBeUndefined();
  });
});

describe('parseTimeInput', () => {
  it.each([
    ['14:30', '14:30'],
    ['2:30 pm', '14:30'],
    ['2.30PM', '14:30'],
    ['12 am', '00:00'],
    ['12:15 p', '12:15'],
    ['9', '09:00'],
    ['930', '09:30'],
    ['1430', '14:30'],
  ])('reads %s', (text, iso) => {
    expect(parseTimeInput(text)).toBe(iso);
  });

  it.each(['', '25:00', '13 pm', '12:60', 'noon', '12345'])('refuses %s', (text) => {
    expect(parseTimeInput(text)).toBeUndefined();
  });

  it('steps around midnight', () => {
    expect(addMinutes('23:50', 15)).toBe('00:05');
    expect(addMinutes('00:05', -15)).toBe('23:50');
  });
});
