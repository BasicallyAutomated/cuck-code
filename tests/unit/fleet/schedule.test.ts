/**
 * A3.8, reservations with schedules (server/features/fleet/schedule.ts): the window in force is read on the
 * business's wall clock (DST included), the first covering window wins, a window may cross midnight, and the
 * ceiling is each dimension's maximum. The service half (the budget changes at the hour, a job admitted before keeps
 * running) is server/features/fleet/schedule.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { Reservation } from '../../../server/features/fleet/admission.ts';
import {
  activeWindow,
  ceilingOf,
  effectiveReservation,
  localTime,
  scheduleProblem,
  untilNextMinute,
  type ReservationSchedule,
} from '../../../server/features/fleet/schedule.ts';

const GIB = 1024 ** 3;
const BASE: Reservation = { memoryBytes: 32 * GIB, cores: 16, maxJobs: 4 };
const DAY: Reservation = { memoryBytes: 8 * GIB, cores: 4, maxJobs: 2 };
const NIGHT: Reservation = { memoryBytes: 96 * GIB, cores: 48, maxJobs: 8 };

const SCHEDULE: ReservationSchedule = {
  timeZone: 'America/Chicago',
  windows: [
    { id: 'workday', days: [1, 2, 3, 4, 5], startMinute: 8 * 60, endMinute: 18 * 60, reservation: DAY },
    { id: 'night', days: [1, 2, 3, 4, 5, 6, 7], startMinute: 22 * 60, endMinute: 6 * 60, reservation: NIGHT },
  ],
};

describe('reservation schedules', () => {
  it('reads the business wall clock, across daylight saving time', () => {
    // 2026-07-15 (CDT, UTC-5) 13:00 UTC = 08:00 Wednesday in Chicago.
    expect(localTime(new Date('2026-07-15T13:00:00Z'), 'America/Chicago')).toEqual({ weekday: 3, minute: 480 });
    // 2026-12-16 (CST, UTC-6) 14:00 UTC = 08:00 Wednesday.
    expect(localTime(new Date('2026-12-16T14:00:00Z'), 'America/Chicago')).toEqual({ weekday: 3, minute: 480 });
  });

  it('changes at the hour, business time', () => {
    expect(activeWindow(SCHEDULE, new Date('2026-12-16T13:59:00Z'))).toBeNull(); // 07:59
    expect(activeWindow(SCHEDULE, new Date('2026-12-16T14:00:00Z'))?.id).toBe('workday'); // 08:00
    expect(activeWindow(SCHEDULE, new Date('2026-12-17T00:00:00Z'))?.id).toBeUndefined(); // 18:00 Wed
    expect(activeWindow(SCHEDULE, new Date('2026-12-17T04:00:00Z'))?.id).toBe('night'); // 22:00 Wed
  });

  it('a window crossing midnight covers the early hours of the next day, even past its last day', () => {
    // 05:59 Saturday, after a Friday night window: covered (the night window lists every day anyway).
    expect(activeWindow(SCHEDULE, new Date('2026-12-19T11:59:00Z'))?.id).toBe('night');
    const fridayOnly: ReservationSchedule = {
      timeZone: 'UTC',
      windows: [{ id: 'fri', days: [5], startMinute: 1320, endMinute: 120, reservation: NIGHT }],
    };
    expect(activeWindow(fridayOnly, new Date('2026-12-19T01:30:00Z'))?.id).toBe('fri'); // Sat 01:30
    expect(activeWindow(fridayOnly, new Date('2026-12-19T02:00:00Z'))).toBeNull(); // Sat 02:00
    expect(activeWindow(fridayOnly, new Date('2026-12-18T01:30:00Z'))).toBeNull(); // Fri 01:30 (Thu not listed)
  });

  it('the first covering window wins; outside all of them the base applies', () => {
    const overlapping: ReservationSchedule = {
      timeZone: 'UTC',
      windows: [
        { id: 'first', days: [3], startMinute: 0, endMinute: 1440, reservation: DAY },
        { id: 'second', days: [3], startMinute: 0, endMinute: 1440, reservation: NIGHT },
      ],
    };
    const wed = new Date('2026-12-16T12:00:00Z');
    expect(effectiveReservation(BASE, overlapping, wed)).toMatchObject({ reservation: DAY, windowId: 'first' });
    expect(effectiveReservation(BASE, overlapping, new Date('2026-12-17T12:00:00Z'))).toMatchObject({
      reservation: BASE,
      windowId: null,
    });
    expect(effectiveReservation(BASE, null, wed)).toEqual({ reservation: BASE, windowId: null, ceiling: BASE });
  });

  it('the ceiling is each dimension’s maximum over the base and the windows', () => {
    expect(ceilingOf(BASE, SCHEDULE)).toEqual({ memoryBytes: 96 * GIB, cores: 48, maxJobs: 8 });
    expect(ceilingOf(null, null)).toBeNull();
  });

  it('refuses unusable schedules', () => {
    expect(scheduleProblem(SCHEDULE)).toBeNull();
    expect(scheduleProblem({ ...SCHEDULE, timeZone: 'Mars/Olympus' })).toMatch(/time zone/);
    const bad = (patch: object): ReservationSchedule => ({
      timeZone: 'UTC',
      windows: [{ id: 'w', days: [1], startMinute: 0, endMinute: 60, reservation: DAY, ...patch }],
    });
    expect(scheduleProblem(bad({ days: [] }))).toMatch(/no days/);
    expect(scheduleProblem(bad({ startMinute: 1440 }))).toMatch(/starts/);
    expect(scheduleProblem(bad({ endMinute: 0 }))).toMatch(/ends/);
  });

  it('wakes just after the next whole minute', () => {
    expect(untilNextMinute(new Date('2026-12-16T13:59:30.000Z'))).toBe(30_005);
  });
});
