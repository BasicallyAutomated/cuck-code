/**
 * A3.26/A3.28 through the fleet service: the clock's pass raises the idle-while-waiting alarm ONCE (an event on the
 * idle machine and one alert, the attention inbox's feed), shows it on the board, and raises it again only after it
 * cleared and came back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { testDatabase, type TestDatabase } from './testing/database.ts';
import type { HostStats } from './host.ts';
import type { FleetAlert } from './machine.ts';
import type { FleetTables } from './repo.ts';
import type { FleetScheduleTables } from './schedules-repo.ts';
import { FleetService } from './service.ts';

const GIB = 1024 ** 3;
const STATS: HostStats = { totalBytes: 64 * GIB, availableBytes: 40 * GIB, someAvg10: 0, fullAvg10: 0, cores: 16 };

describe(`fleet alerts`, () => {
  let tdb: TestDatabase;
  beforeAll(async () => {
    tdb = await testDatabase();
  });
  afterAll(async () => tdb.close());

  it('raises the idle-while-waiting alarm once, on the board and to the alert sink', async () => {
    const alerts: FleetAlert[] = [];
    const fleet = new FleetService({
      db: tdb.db.$extendTables<FleetTables & FleetScheduleTables>(),
      now: () => new Date(),
      hubStats: () => Promise.resolve(STATS),
      timers: false,
      alarmAfterMs: 0,
      spillAfterMs: 3_600_000,
      onAlert: (alert) => alerts.push(alert),
    });
    await fleet.start();
    await fleet.setReservation('hub', { memoryBytes: 8 * GIB, cores: 4, maxJobs: 1 }, 'test');
    await fleet.attach('vega', 'vega', null, () => Promise.resolve(STATS));
    await fleet.setReservation('vega', { memoryBytes: 8 * GIB, cores: 4, maxJobs: 2 }, 'test');
    fleet.adopt('hub', {
      id: 'busy',
      label: 'busy',
      request: { memoryBytes: GIB, cores: 1 },
      priority: 'interactive',
      projectId: null,
    });
    const waiting = fleet.place({
      id: 'lint',
      label: 'Check · lint',
      request: { memoryBytes: GIB, cores: 1 },
      priority: 'background',
      projectId: 'p1',
      sessionId: 's1',
      machineId: 'hub',
      pinReason: null,
      gpu: false,
    });
    waiting.catch(() => undefined);
    await fleet.checkOps();
    await fleet.checkOps();
    expect(alerts.map((alert) => alert.kind)).toEqual(['idle']);
    expect(alerts[0]?.text).toMatch(/vega \(pinned to hub for no stated reason\)/);
    const board = await fleet.board();
    expect(board.alarms?.[0]).toMatchObject({ jobId: 'lint', sessionId: 's1' });
    const vega = board.machines.find((machine) => machine.id === 'vega');
    expect(vega?.events.some((event) => event.kind === 'idle-alarm' && event.jobId === 'lint')).toBe(true);
    // It clears when the hub frees (the job starts there), and nothing more is raised.
    fleet.release('hub', 'busy');
    await waiting;
    await fleet.checkOps();
    expect(alerts).toHaveLength(1);
    expect((await fleet.board()).alarms).toEqual([]);
    fleet.close();
  });
});
