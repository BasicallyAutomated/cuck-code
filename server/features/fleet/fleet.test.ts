/**
 * The fleet module through the real server (ledger A1.10), on both dialects (L.8): the old hosted build on the old hosted database, local mode
 * on SQLite. The hub host always has a reservation — at start, across a restart, through the API and in the table
 * itself — and only the fleet's admins see the board (in local mode the app's one person is its admin). A job
 * admitted through the service waits under synthetic pressure and starts when it clears.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FleetData, FleetMachine } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { HostStats } from './host.ts';
import type { FleetTables } from './repo.ts';
import type { FleetScheduleTables } from './schedules-repo.ts';
import { FleetService } from './service.ts';

const GIB = 1024 ** 3;

describe(`the fleet board`, () => {
  let t: TestServer;
  let admin = '';
  beforeAll(async () => {
    t = await testServer();
    admin = '';
  });
  afterAll(async () => t.close());

  it('shows the hub host with a reservation, to the app’s person', async () => {
    const board = (await t.request('GET', '/v1/fleet', { token: admin })).json<FleetData>();
    const hub = board.machines.find((machine) => machine.isHub);
    expect(hub?.id).toBe('hub');
    expect(hub?.reservation).not.toBeNull();
    expect(hub?.reservation?.memoryBytes).toBeGreaterThan(0);
    expect(hub?.memory?.totalBytes).toBeGreaterThan(0);
  });

  it('refuses to turn the hub host’s reservation off, and changes it', async () => {
    const off = await t.request('PUT', '/v1/fleet/machines/hub/reservation', {
      token: admin,
      body: { reservation: null },
    });
    expect(off.statusCode).toBe(400);
    const set = await t.request('PUT', '/v1/fleet/machines/hub/reservation', {
      token: admin,
      body: { reservation: { memoryBytes: 6 * GIB, cores: 3, maxJobs: 2 } },
    });
    expect(set.statusCode).toBe(200);
    expect(set.json<FleetMachine>().reservation).toEqual({ memoryBytes: 6 * GIB, cores: 3, maxJobs: 2 });
  });

  it('keeps the stored reservation across a restart (start never resets it)', async () => {
    const again = new FleetService({
      db: t.built.services.db.$extendTables<FleetTables & FleetScheduleTables>(),
      now: () => new Date(),
    });
    await again.start();
    const board = await again.board();
    expect(board.machines.find((machine) => machine.isHub)?.reservation).toEqual({
      memoryBytes: 6 * GIB,
      cores: 3,
      maxJobs: 2,
    });
    again.close();
  });

  it('the table itself refuses an uncapped hub host — and only because of its check (the mutant drops it)', async () => {
    const db = t.built.services.db.$extendTables<FleetTables>();
    await expect(
      db.updateTable('fleet_machines').set({ reservation_on: false }).where('id', '=', 'hub').execute(),
    ).rejects.toThrow(/fleet_hub_reserved/);
    // The mutant (the old hosted database: SQLite cannot drop one check): without the constraint the same update goes through.
    const row = await db
      .selectFrom('fleet_machines')
      .select('reservation_on')
      .where('id', '=', 'hub')
      .executeTakeFirstOrThrow();
    expect(row.reservation_on).toBe(true);
  });
});

describe(`admission through the fleet service`, () => {
  it('holds a job while the hub host is under pressure and starts it when it clears', async () => {
    const t = await testServer();
    let stats: HostStats = {
      totalBytes: 64 * GIB,
      availableBytes: 40 * GIB,
      someAvg10: 45,
      fullAvg10: 20,
      cores: 16,
    };
    const fleet = new FleetService({
      db: t.built.services.db.$extendTables<FleetTables & FleetScheduleTables>(),
      now: () => new Date(),
      hubStats: () => Promise.resolve(stats),
    });
    try {
      await fleet.start();
      let started = false;
      const admitted = fleet
        .admit('hub', {
          id: 'j1',
          label: 'Sandbox · demo',
          request: { memoryBytes: 4 * GIB, cores: 1 },
          priority: 'interactive',
          projectId: null,
        })
        .then(() => {
          started = true;
        });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(started).toBe(false);
      const waiting = (await fleet.board()).machines[0]?.queue[0];
      expect(waiting?.reason).toEqual({ kind: 'pressure', someAvg10: 45 });
      stats = { ...stats, someAvg10: 1 };
      await admitted;
      expect(started).toBe(true);
      const board = await fleet.board();
      expect(board.machines[0]?.jobs.map((job) => job.id)).toEqual(['j1']);
      // A job that ended on its own lists its reason and frees its request.
      fleet.ended('hub', 'j1', 'Sandbox · demo', {
        kind: 'thrash-killed',
        capBytes: 128 * 1024 * 1024,
        stalledPercent: 15,
        windowSeconds: 20,
      });
      const after = (await fleet.board()).machines[0];
      expect(after?.jobs).toEqual([]);
      expect(after?.reserved.memoryBytes).toBe(0);
      expect(after?.recent[0]?.end).toMatchObject({ kind: 'thrash-killed', stalledPercent: 15 });
    } finally {
      fleet.close();
      await t.close();
    }
  });
});
