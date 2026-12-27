import { describe, expect, it } from 'vitest';
import { LOCALE } from '../../../../src/copy/index.ts';
import { fileKind, formatClock, formatMessageTime } from './format.ts';

const NOW = new Date(2026, 2, 14, 15, 0);

describe('chat kit formatting', () => {
  it('a message time: the time today, the date and time before today', () => {
    const today = new Date(2026, 2, 14, 9, 30);
    const before = new Date(2026, 2, 13, 23, 59);
    expect(formatMessageTime(today.toISOString(), NOW)).toBe(
      new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' }).format(today),
    );
    expect(formatMessageTime(before.toISOString(), NOW)).toBe(
      new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }).format(before),
    );
    expect(formatMessageTime('not a date', NOW)).toBe('not a date');
  });

  it('a media clock: m:ss, h:mm:ss past an hour, never negative', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(12.7)).toBe('0:12');
    expect(formatClock(605)).toBe('10:05');
    expect(formatClock(3723)).toBe('1:02:03');
    expect(formatClock(-4)).toBe('0:00');
    expect(formatClock(Number.NaN)).toBe('0:00');
  });

  it('a file kind: office formats are documents, spreadsheets and presentations (not code, despite "xml")', () => {
    const office = 'application/vnd.openxmlformats-officedocument';
    expect(fileKind(`${office}.wordprocessingml.document`)).toBe('document');
    expect(fileKind(`${office}.spreadsheetml.sheet`)).toBe('spreadsheet');
    expect(fileKind(`${office}.presentationml.presentation`)).toBe('presentation');
    expect(fileKind('application/xml')).toBe('code');
    expect(fileKind('text/csv')).toBe('spreadsheet');
  });
});
