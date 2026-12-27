import { describe, expect, it } from 'vitest';
import type { ScheduleEvent } from '../types.ts';
import {
  dateTimeAt,
  eventName,
  eventsOnDay,
  formatTimeRange,
  isLaneEvent,
  layoutDay,
  layoutLane,
  monthViewDays,
  weekOf,
} from './schedule.ts';

const timed = (id: string, start: string, end: string): ScheduleEvent => ({ id, title: id, start, end });
const allDay = (id: string, start: string, end: string): ScheduleEvent => ({ id, title: id, start, end, allDay: true });

describe('schedule placement', () => {
  it('lays overlapping events side by side and reuses a column once it is free', () => {
    const placed = layoutDay(
      [
        timed('a', '2026-10-12T14:00', '2026-10-12T15:00'),
        timed('b', '2026-10-12T14:15', '2026-10-12T15:00'),
        timed('c', '2026-10-12T14:30', '2026-10-12T15:30'),
        timed('d', '2026-10-12T15:00', '2026-10-12T16:00'),
        timed('e', '2026-10-12T17:00', '2026-10-12T18:00'),
      ],
      '2026-10-12',
    );
    const of = (id: string) => placed.find((segment) => segment.event.id === id);
    // a, b, c and d form one group of three columns; d takes a's freed column.
    expect([of('a')?.column, of('b')?.column, of('c')?.column, of('d')?.column]).toEqual([0, 1, 2, 0]);
    expect(of('a')?.columns).toBe(3);
    // e stands alone.
    expect(of('e')).toMatchObject({ column: 0, columns: 1, start: 17 * 60, end: 18 * 60 });
  });

  it('cuts a timed event across midnight into both days, and keeps a day-long one in the lane', () => {
    const flight = timed('flight', '2026-10-15T22:00', '2026-10-16T06:00');
    expect(layoutDay([flight], '2026-10-15')).toMatchObject([{ start: 22 * 60, end: 24 * 60, continuesAfter: true }]);
    expect(layoutDay([flight], '2026-10-16')).toMatchObject([{ start: 0, end: 6 * 60, continuesBefore: true }]);
    expect(isLaneEvent(flight)).toBe(false);
    expect(isLaneEvent(timed('long', '2026-10-15T08:00', '2026-10-16T08:00'))).toBe(true);
  });

  it('stacks lane events in the first free row across their days', () => {
    const days = ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15'];
    const lane = layoutLane(
      [
        allDay('offsite', '2026-10-13', '2026-10-16'),
        allDay('release', '2026-10-14', '2026-10-15'),
        allDay('holiday', '2026-10-12', '2026-10-13'),
        allDay('earlier', '2026-10-10', '2026-10-13'),
      ],
      days,
    );
    const of = (id: string) => lane.find((placement) => placement.event.id === id);
    expect(of('offsite')).toMatchObject({ first: 1, last: 3, continuesAfter: false });
    expect(of('earlier')).toMatchObject({ first: 0, last: 0, continuesBefore: true });
    expect(of('release')?.row).not.toBe(of('offsite')?.row);
    // The exclusive end: a one-day event on the 14th does not touch the 15th.
    expect(eventsOnDay([allDay('release', '2026-10-14', '2026-10-15')], '2026-10-15')).toEqual([]);
  });

  it('gives the days a view shows from the locale’s week start (en: Sunday)', () => {
    expect(weekOf('2026-10-14')).toEqual([
      '2026-10-11',
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
      '2026-10-16',
      '2026-10-17',
    ]);
    const month = monthViewDays('2026-10-14');
    expect(month).toHaveLength(42);
    expect(month[0]).toBe('2026-09-27');
    expect(dateTimeAt('2026-10-14', 24 * 60)).toBe('2026-10-15T00:00');
  });
});

describe('schedule wording', () => {
  it('names an event by its title and its time range (Intl)', () => {
    const event = { ...timed('Design review', '2026-10-13T13:30', '2026-10-13T14:30'), detail: 'Studio' };
    const name = eventName(event);
    expect(name).toMatch(/^Design review, Tuesday, October 13, 1:30\s?–\s?2:30\sPM, Studio$/u);
    expect(formatTimeRange('2026-10-15T22:00', '2026-10-16T06:00')).toMatch(/Oct 15.*10:00\sPM.*Oct 16.*6:00\sAM/u);
    expect(eventName(allDay('Offsite', '2026-10-16', '2026-10-19'))).toMatch(
      /^Offsite, all day, Friday, October 16\s–\sSunday, October 18$/u,
    );
  });
});
