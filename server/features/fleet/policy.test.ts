/**
 * The fleet policy through the real server, on both dialects (L.8: the old hosted database in the old hosted build, SQLite in local mode,
 * where the app's one person is the fleet's admin) (ledger A3.15-A3.17): the policy endpoints are for the fleet's
 * admins; a dry run changes nothing in memory or in the tables; a change is stored and read back by a restarted
 * service; a placement that needs a GPU waits with the reason on a host that reports none, and a kiosk tag holds work.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FleetPolicyData, FleetPolicyDryRun } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { HostStats } from './host.ts';
import type { FleetPolicyTables } from './policy-repo.ts';
import type { FleetTables } from './repo.ts';
import type { FleetScheduleTables } from './schedules-repo.ts';
import { FleetService } from './service.ts';

const GIB = 1024 ** 3;
const STATS: HostStats = { totalBytes: 64 * GIB, availableBytes: 48 * GIB, someAvg10: 0.5, fullAvg10: 0, cores: 16 };

describe(`the fleet policy endpoints`, () => {
  let t: TestServer;
  const ops: { readonly accessToken: string } = { accessToken: '' };
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  it('is the app’s person’s, and the hub host reports what it is', async () => {
    const data = (await t.request('GET', '/v1/fleet/policy', { token: ops.accessToken })).json<FleetPolicyData>();
    const hub = data.machines.find((machine) => machine.id === 'hub');
    expect(hub?.capabilities?.os).toBe('linux');
    expect(hub?.tags).toEqual([]);
    expect(data.rules.map((rule) => rule.tag)).toEqual(['production']);
    expect(data.knownTags).toEqual(expect.arrayContaining(['lab', 'production', 'kiosk']));
  });

  it('a dry run lists the change and applies nothing; a bad tag is refused', async () => {
    const preview = await t.request('POST', '/v1/fleet/policy/preview', {
      token: ops.accessToken,
      body: { machineId: 'hub', tags: ['production'] },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json<FleetPolicyDryRun>()).toMatchObject({ applied: false, problem: null });
    const after = (await t.request('GET', '/v1/fleet/policy', { token: ops.accessToken })).json<FleetPolicyData>();
    expect(after.machines.find((machine) => machine.id === 'hub')?.tags).toEqual([]);
    const bad = await t.request('PUT', '/v1/fleet/policy', {
      token: ops.accessToken,
      body: { machineId: 'hub', tags: ['Not A Tag'] },
    });
    expect(bad.statusCode).toBe(400);
    const nobody = await t.request('PUT', '/v1/fleet/policy', {
      token: ops.accessToken,
      body: { machineId: 'no-such-machine', tags: ['lab'] },
    });
    expect(nobody.statusCode).toBe(404);
  });

  it('a change is stored, the board says so, and a restarted service reads it back', async () => {
    const set = await t.request('PUT', '/v1/fleet/policy', {
      token: ops.accessToken,
      body: { machineId: 'hub', tags: ['production', 'lab'], idleOnly: true, minIdleSeconds: 600 },
    });
    expect(set.statusCode).toBe(200);
    const hub = set.json<FleetPolicyData>().machines.find((machine) => machine.id === 'hub');
    expect(hub).toMatchObject({ tags: ['lab', 'production'], idleOnly: true, minIdleSeconds: 600, asks: true });
    // No worker has reported: an idle-only machine's person is not known to be away.
    expect(hub?.away).toBeNull();
    const again = new FleetService({
      db: t.built.services.db.$extendTables<FleetTables & FleetScheduleTables>(),
      policyDb: t.built.services.db.$extendTables<FleetPolicyTables>(),
      now: () => new Date(),
    });
    await again.start();
    expect(again.policyBoard().machines.find((machine) => machine.id === 'hub')?.tags).toEqual(['lab', 'production']);
    again.close();
  });
});

describe(`placement through the fleet service`, () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  const job = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    label: id,
    request: { memoryBytes: GIB, cores: 1 },
    priority: 'interactive' as const,
    projectId: null,
    machineId: null,
    gpu: false,
    ...extra,
  });

  it('a task that needs a GPU waits with the reason where none is reported, and a kiosk holds everything', async () => {
    const fleet = new FleetService({
      db: t.built.services.db.$extendTables<FleetTables & FleetScheduleTables>(),
      policyDb: t.built.services.db.$extendTables<FleetPolicyTables>(),
      now: () => new Date(),
      hubStats: () => Promise.resolve(STATS),
      timers: false,
    });
    try {
      await fleet.start();
      void fleet.place(job('g', { needs: { gpu: {} } })).catch(() => undefined);
      await fleet.settled();
      expect(fleet.placementQueue()[0]?.reason).toEqual({ kind: 'needs', need: 'gpu', wanted: 'any' });
      fleet.cancelPlacement('g');
      // A plain job goes to the hub; tag the hub kiosk and the next one waits for the tag to go.
      expect((await fleet.place(job('plain'))).machineId).toBe('hub');
      await fleet.setPolicy({ machineId: 'hub', tags: ['kiosk'] }, 'tester');
      void fleet.place(job('held')).catch(() => undefined);
      await fleet.settled();
      expect(fleet.placementQueue()[0]?.reason).toEqual({ kind: 'tag', tag: 'kiosk', why: 'untargetable' });
      await expect(fleet.place(job('named', { machineId: 'hub' }))).rejects.toThrow(/kiosk/);
      await fleet.setPolicy({ machineId: 'hub', tags: [] }, 'tester');
      await fleet.settled();
      expect(fleet.placementQueue()).toHaveLength(0);
    } finally {
      fleet.close();
    }
  });
});
