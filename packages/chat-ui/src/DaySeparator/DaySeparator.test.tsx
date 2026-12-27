import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCALE } from '../../../../src/copy/index.ts';
import { formatDay } from '@cuckcode/ui/internal/Chat/format.ts';
import { DaySeparator } from './DaySeparator.tsx';

afterEach(cleanup);

const NOW = new Date(2026, 2, 14, 15, 0);
const day = (daysAgo: number, hour = 10): string =>
  new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - daysAgo, hour).toISOString();

describe('DaySeparator', () => {
  it('is a separator named by the day', () => {
    render(<DaySeparator date={day(0)} now={NOW} />);
    expect(screen.getByRole('separator', { name: formatDay(day(0), NOW) })).toBeInTheDocument();
  });

  it('says Today and Yesterday by calendar day (Intl, sentence case), the weekday within a week, else the date', () => {
    expect(formatDay(day(0, 0), NOW)).toBe('Today');
    expect(formatDay(day(1, 23), NOW)).toBe('Yesterday');
    expect(formatDay(day(3), NOW)).toBe(new Intl.DateTimeFormat(LOCALE, { weekday: 'long' }).format(new Date(day(3))));
    expect(formatDay(day(40), NOW)).toBe(
      new Intl.DateTimeFormat(LOCALE, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(day(40))),
    );
    const lastYear = new Date(2025, 5, 2, 12).toISOString();
    expect(formatDay(lastYear, NOW)).toBe(
      new Intl.DateTimeFormat(LOCALE, { dateStyle: 'full' }).format(new Date(lastYear)),
    );
  });
});
