/**
 * The fleet service on the old hosted database (ledger A3.8, A3.10, A3.11): a schedule changes the budget at the hour, business
 * time, and a job admitted before keeps running; the schedule survives a restart and a bad one is refused; a
 * command's next request is its last peak plus the margin; the ladder acts through the machine's job control and
 * the board shows each step; Stop and Pause work and say when they cannot.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { testDatabase, type TestDatabase } from './testing/database.ts';
import type { HostStats } from './host.ts';
import type { JobControl } from './machine.ts';
import type { ReservationSchedule } from './schedule.ts';
import type { FleetTables } from './repo.ts';
import type { FleetScheduleTables } from './schedules-repo.ts';
import { FleetService } from './service.ts';

const GIB = 1024 ** 3;
const CALM: HostStats = { totalBytes: 64 * GIB, availableBytes: 40 * GIB, someAvg10: 1, fullAvg10: 0, cores: 16 };

describe(`the fleet service`, () => {
  let database: TestDatabase;
  let now = new Date('2026-12-16T13:59:00Z'); // 07:59 Wednesday in Chicago (CST)
  let stats: HostStats = CALM;
  const services: FleetService[] = [];
  const make = async (): Promise<FleetService> => {
    const fleet = new FleetService({
      db: database.db.$extendTables<FleetTables & FleetScheduleTables>(),
      now: () => now,
      hubStats: () => Promise.resolve(stats),
      timers: false,
    });
    services.push(fleet);
    await fleet.start();
    return fleet;
  };

  beforeEach(async () => {
    database = await testDatabase();
    now = new Date('2026-12-16T13:59:00Z');
    stats = CALM;
  });
  afterEach(async () => {
    for (const fleet of services.splice(0)) fleet.close();
    await database.close();
  });

  it('changes the budget at the hour (business time); a job admitted before keeps running', async () => {
    const fleet = await make();
    await fleet.setReservation('hub', { memoryBytes: 16 * GIB, cores: 8, maxJobs: 4 }, 'ops');
    await fleet.setSchedule(
      'hub',
      {
        timeZone: 'America/Chicago',
        windows: [
          {
            id: 'workday',
            days: [1, 2, 3, 4, 5],
            startMinute: 8 * 60,
            endMinute: 18 * 60,
            reservation: { memoryBytes: 4 * GIB, cores: 2, maxJobs: 1 },
          },
        ],
      },
      'ops',
    );
    const job = { label: 'Sandbox · big', priority: 'interactive' as const, projectId: null };
    await fleet.admit('hub', { ...job, id: 'big', request: { memoryBytes: 12 * GIB, cores: 4 } });
    // 08:00: the workday window starts.
    now = new Date('2026-12-16T14:00:00Z');
    await fleet.tick();
    const card = (await fleet.board()).machines.find((machine) => machine.isHub);
    expect(card?.activeWindowId).toBe('workday');
    expect(card?.reservation).toEqual({ memoryBytes: 4 * GIB, cores: 2, maxJobs: 1 });
    expect(card?.baseReservation?.memoryBytes).toBe(16 * GIB);
    // The job admitted under the larger budget is still running.
    expect(card?.jobs.map((running) => running.id)).toEqual(['big']);
    expect(card?.events.some((event) => event.kind === 'schedule' && event.detail['window'] === 'workday')).toBe(true);
    // A new job waits (it fits the base, so it waits for that instead of a refusal).
    let small = false;
    void fleet
      .admit('hub', { ...job, id: 'small', request: { memoryBytes: 2 * GIB, cores: 1 } })
      .then(() => (small = true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(small).toBe(false);
    // 18:00: back to the base; the big job leaves, the small one starts.
    now = new Date('2026-12-17T00:00:00Z');
    await fleet.tick();
    fleet.release('hub', 'big');
    await expect.poll(() => small).toBe(true);
    expect((await fleet.board()).machines[0]?.activeWindowId).toBeNull();
  });

  it('keeps the schedule across a restart; refuses one on a machine without a reservation', async () => {
    const fleet = await make();
    const schedule: ReservationSchedule = {
      timeZone: 'UTC',
      windows: [
        {
          id: 'night',
          days: [1, 2, 3, 4, 5, 6, 7],
          startMinute: 1320,
          endMinute: 360,
          reservation: { memoryBytes: 30 * GIB, cores: 12, maxJobs: 6 },
        },
      ],
    };
    await fleet.setSchedule('hub', schedule, 'ops');
    fleet.close();
    const again = await make();
    expect((await again.board()).machines[0]?.schedule).toEqual(schedule);
    await again.attach('vega', 'vega', null, () => Promise.resolve(CALM));
    await expect(again.setSchedule('vega', schedule, 'ops')).rejects.toThrow(/reservation on/);
    await expect(again.setReservation('hub', null, 'ops')).rejects.toThrow(/always has a reservation/);
  });

  it('asks a command for its last peak plus the margin', async () => {
    const fleet = await make();
    const fallback = { memoryBytes: 2 * GIB, cores: 1 };
    expect(await fleet.requestFor('p1', 'pnpm test', fallback)).toEqual({ request: fallback, source: 'default' });
    await fleet.admit('hub', {
      id: 't1',
      label: 'Tests',
      request: fallback,
      priority: 'background',
      projectId: 'p1',
      command: 'pnpm   test',
    });
    fleet.measure('hub', 't1', 3 * GIB);
    fleet.measure('hub', 't1', 4 * GIB);
    fleet.measure('hub', 't1', 2 * GIB);
    fleet.release('hub', 't1');
    await fleet.learned();
    expect(await fleet.requestFor('p1', 'pnpm test', fallback)).toEqual({
      request: { memoryBytes: 5 * GIB, cores: 0.5 },
      source: 'learned',
    });
    // Another project's same command has its own history.
    expect((await fleet.requestFor('p2', 'pnpm test', fallback)).source).toBe('default');
  });

  it('runs the pressure ladder through the job control, and the board shows each step', async () => {
    const fleet = await make();
    const done: string[] = [];
    const control: JobControl = {
      freeze: (id) => Promise.resolve(done.push(`freeze ${id}`) > 0),
      thaw: (id) => Promise.resolve(done.push(`thaw ${id}`) > 0),
      stop: (id) => Promise.resolve(done.push(`stop ${id}`) > 0),
    };
    fleet.setControl('hub', control);
    const base = { request: { memoryBytes: GIB, cores: 1 }, projectId: null };
    await fleet.admit('hub', { ...base, id: 'session', label: 'Session', priority: 'interactive' });
    await fleet.admit('hub', { ...base, id: 'nightly', label: 'Nightly', priority: 'background' });
    stats = { ...CALM, someAvg10: 60 };
    await fleet.board(); // tight: admissions held
    expect((await fleet.board()).machines[0]?.pressureStep).toBe('tight');
    now = new Date(now.getTime() + 31_000);
    await fleet.board(); // shedding: the background job is frozen
    let card = (await fleet.board()).machines[0];
    expect(card?.pressureStep).toBe('shedding');
    expect(card?.jobs.find((job) => job.id === 'nightly')?.frozen).toBe(true);
    now = new Date(now.getTime() + 31_000);
    await fleet.board(); // stopped
    card = (await fleet.board()).machines[0];
    expect(done).toEqual(['freeze nightly', 'stop nightly']);
    expect(card?.jobs.map((job) => job.id)).toEqual(['session']);
    expect(card?.recent[0]?.end).toEqual({ kind: 'pressure-stopped', someAvg10: 60 });
    expect(card?.events.map((event) => event.kind)).toEqual(
      expect.arrayContaining(['pressure', 'frozen', 'stopped', 'ended']),
    );
  });

  it('stops a job from the board, pauses admissions, and says when it cannot act', async () => {
    const fleet = await make();
    await fleet.admit('hub', {
      id: 'x',
      label: 'X',
      request: { memoryBytes: GIB, cores: 1 },
      priority: 'interactive',
      projectId: null,
    });
    await expect(fleet.stopJob('hub', 'x', 'person')).rejects.toThrow(/cannot be stopped/);
    expect((await fleet.board()).machines[0]?.events[0]).toMatchObject({ kind: 'control-missing', jobId: 'x' });
    fleet.setControl('hub', {
      freeze: () => Promise.resolve(false),
      thaw: () => Promise.resolve(false),
      stop: () => Promise.resolve(true),
    });
    const stopped = await fleet.stopJob('hub', 'x', 'person');
    expect(stopped.jobs).toEqual([]);
    expect(stopped.recent[0]?.end).toEqual({ kind: 'stopped-by', by: 'person' });
    expect(fleet.setPaused('hub', true).paused).toBe(true);
    await expect(fleet.stopJob('hub', 'gone', 'person')).rejects.toThrow(/not running/);
  });
});
