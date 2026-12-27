/**
 * Accounts phase 5 (its walk): why a person who is not an admin holds a machine is said truthfully. Its level is the
 * machine's own (its ceiling, capped as ever); the reason says where the person's hold came from: `assigned` (an admin
 * assigned it by hand), `stockyard` (Stockyard assigned it through the hub) or `owner` only for the person who really
 * paired it. This app's admins still read `owner`, as before. A level the machine itself caps (off, the app's own
 * machine at Sandbox) keeps the reason of that cap.
 *
 * On the real engine (SQLite) with real in-process workers: the install's owner (an admin), Cy (a second admin) and
 * Bea (not an admin).
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MachineEntry, MachinesData } from '../../../src/api/contract/index.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { keepStockyardHolder, stockyardBy } from './assignments.ts';
import { pairedWorker, type Fixture } from './fixture.ts';
import { machinesOf } from './module.ts';
import { hostFingerprint } from './pairing.ts';
import type { MachinesTables } from './repo.ts';
import { actorFor, type Actor, type MachinesService } from './service.ts';

describe('a holder is told why they hold a machine (accounts phase 5)', () => {
  let t: TestServer;
  let root: string;
  let machines: MachinesService;
  const sides: WorkerSide[] = [];
  let cy: string;
  let bea: string;
  let beaActor: Actor;
  let cyActor: Actor;
  /** Paired by the install's owner: assigned to Bea by hand. */
  let desk: string;
  /** Paired by the install's owner: assigned to Bea by Stockyard. */
  let lab: string;
  /** Paired by Bea herself, then assigned to her by hand. */
  let beas: string;
  /** This app's own machine. */
  let host: string;
  const owner = (): Actor => ({ userId: t.local.userId, serverAdmin: true });

  const listOf = async (headers: { token: string } | { headers: Record<string, string> }): Promise<MachinesData> => {
    const response = await t.request('GET', '/v1/machines', headers);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<MachinesData>();
  };
  const beaSees = async (machineId: string): Promise<MachineEntry | undefined> =>
    (await listOf({ headers: personHeaders(bea) })).machines.find((entry) => entry.id === machineId);

  beforeAll(async () => {
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    const hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-assign-reason-')));
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
    const fixture: Fixture = { t, hub, root, machines, sides };
    cy = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }], admin: true });
    bea = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
    beaActor = actorFor(await personPrincipal(t.handle.db, bea, t.now()));
    cyActor = actorFor(await personPrincipal(t.handle.db, cy, t.now()));
    desk = (await pairedWorker(fixture, t.local.userId)).machineId;
    lab = (await pairedWorker(fixture, t.local.userId)).machineId;
    beas = (await pairedWorker(fixture, bea)).machineId;
    host = (await pairedWorker(fixture, t.local.userId, hostFingerprint())).machineId;
    for (const id of [desk, lab, beas]) await machines.setCeiling(id, owner(), 'direct');
    await machines.assign(cyActor, desk, bea);
    await machines.assign(cyActor, beas, bea);
    const db = t.built.services.db.$extendTables<MachinesTables>();
    await keepStockyardHolder(db, lab, bea, stockyardBy('link-hub-a'), t.now());
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('assigned by an admin: the machine’s level, “An admin assigned it to you”, never “You paired it”', async () => {
    expect(await beaSees(desk)).toMatchObject({ level: 'direct', levelReason: 'assigned', canManage: false });
    expect(await machines.levelOf(desk, beaActor)).toEqual({ level: 'direct', reason: 'assigned' });
    expect(await machines.levelOf(desk, bea)).toEqual({ level: 'direct', reason: 'assigned' });
  });

  it('assigned by Stockyard: “Assigned to you in Stockyard”', async () => {
    expect(await beaSees(lab)).toMatchObject({ level: 'direct', levelReason: 'stockyard', canManage: false });
    expect(await machines.levelOf(lab, beaActor)).toEqual({ level: 'direct', reason: 'stockyard' });
  });

  it('the one she paired herself still says she paired it', async () => {
    expect(await beaSees(beas)).toMatchObject({ level: 'direct', levelReason: 'owner', canManage: true });
  });

  it('the level is still the machine’s: its ceiling raised, she holds it; off, the reason is that it is off', async () => {
    await machines.setCeiling(desk, owner(), 'full');
    expect(await machines.levelOf(desk, beaActor)).toEqual({ level: 'full', reason: 'assigned' });
    await machines.setCeiling(desk, owner(), 'none');
    expect(await machines.levelOf(desk, beaActor)).toEqual({ level: 'none', reason: 'off' });
    await machines.setCeiling(desk, owner(), 'direct');
    expect(await machines.levelOf(desk, beaActor)).toEqual({ level: 'direct', reason: 'assigned' });
  });

  it('this app’s own machine at its Sandbox ceiling: she did not pair it, so it says it allows Sandbox only', async () => {
    await machines.setCeiling(host, owner(), 'sandbox');
    expect(await beaSees(host)).toMatchObject({ level: 'sandbox', levelReason: 'hub_host' });
    await machines.setCeiling(host, owner(), 'direct');
    expect(await beaSees(host)).toMatchObject({ level: 'sandbox', levelReason: 'hub_host' });
  });

  it('the first person and a second admin read the machine’s own level and `owner`, as before', async () => {
    for (const headers of [{ token: t.local.accessToken }, { headers: personHeaders(cy) }]) {
      const listed = await listOf(headers);
      for (const id of [lab, beas])
        expect(listed.machines.find((entry) => entry.id === id)).toMatchObject({
          level: 'direct',
          levelReason: 'owner',
          canManage: true,
        });
    }
  });
});
