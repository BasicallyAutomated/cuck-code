/**
 * Accounts phase 5a (2026-12-01): a machine is seen and used only by the people it is ASSIGNED to, and by this
 * app's admins (every machine, as before). On the real engine (SQLite) with real in-process workers and three people:
 * the first person (the install's owner), Cy (a second admin) and Bea (not an admin).
 *
 *  - Bea's list names none of the machines nobody assigned her (they are counted in `hidden`), only this app's own
 *    machine, at Sandbox (`hub_host`) though its ceiling is Direct; every route on another machine answers her
 *    `not_found` (its entry, a change, a command, a terminal, the kill switch), a lease on one is refused, and her
 *    session's `machines` tools neither list it nor run, open files or copy on it.
 *  - The first person and Cy see and use every machine, at the machine's own level, and manage each.
 *  - An admin assigns Bea one machine: from the next call she lists it at its level and leases it; the other stays
 *    hidden. Unassigned, her open lease on it ends at once and she loses it again.
 *
 * NEGATIVE CONTROL: the level check made to let everyone hold every machine (`assignmentSeams.holds`, allowAll) is
 * caught: Bea then sees and leases the machines nobody assigned her.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { MachinesData } from '../../../src/api/contract/index.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { assignmentSeams, resetAssignmentSeams } from './assignments.ts';
import { pairedWorker, type Fixture } from './fixture.ts';
import { machinesOf, machinesToolPortOf } from './module.ts';
import { hostFingerprint } from './pairing.ts';
import { openLeases, type MachinesTables } from './repo.ts';
import { actorFor, MachineRefusal, type Actor, type MachinesService } from './service.ts';

const session = { id: 'sess-bea', parentId: null, projectId: 'p-none' } as unknown as AgentSession;
const signal = () => new AbortController().signal;

describe('machines are their assigned people’s (accounts phase 5)', () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let machines: MachinesService;
  const sides: WorkerSide[] = [];
  let cy: string;
  let bea: string;
  let beaActor: Actor;
  let cyActor: Actor;
  let desk: string;
  let lab: string;
  let host: string;
  const owner = (): Actor => ({ userId: t.local.userId, serverAdmin: true });

  const as = (
    who: 'owner' | 'cy' | 'bea',
    method: string,
    url: string,
    body?: unknown,
  ): Promise<LightMyRequestResponse> =>
    t.request(method, url, {
      ...(who === 'owner' ? { token: t.local.accessToken } : { headers: personHeaders(who === 'cy' ? cy : bea) }),
      ...(body === undefined ? {} : { body }),
    });
  const listOf = async (who: 'owner' | 'cy' | 'bea'): Promise<MachinesData> => {
    const response = await as(who, 'GET', '/v1/machines');
    expect(response.statusCode, response.body).toBe(200);
    return response.json<MachinesData>();
  };

  beforeAll(async () => {
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-assign-')));
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
    const fixture: Fixture = { t, hub, root, machines, sides };
    desk = (await pairedWorker(fixture, t.local.userId)).machineId;
    lab = (await pairedWorker(fixture, t.local.userId)).machineId;
    // This app's own machine (its fingerprint is the host's).
    host = (await pairedWorker(fixture, t.local.userId, hostFingerprint())).machineId;
    for (const id of [desk, lab, host]) await machines.setCeiling(id, owner(), 'direct');
    cy = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }], admin: true });
    bea = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
    beaActor = actorFor(await personPrincipal(t.handle.db, bea, t.now()));
    cyActor = actorFor(await personPrincipal(t.handle.db, cy, t.now()));
  });
  afterEach(() => {
    resetAssignmentSeams();
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  /** A Direct lease for `actor` on `machineId`, ended at once; the refusal's code when refused. */
  const lease = async (actor: Actor, machineId: string, level: 'sandbox' | 'direct' = 'direct'): Promise<string> => {
    try {
      const host = await machines.startLease(actor, {
        machineId,
        level,
        purpose: 'assignment proof',
        root,
        mode: 'acceptEdits',
        onPermission: () => Promise.resolve('allow_once'),
      });
      await machines.endLease(host.lease.id, actor, 'done');
      return 'leased';
    } catch (error) {
      if (error instanceof MachineRefusal) return error.code;
      throw error;
    }
  };

  /** Everything Bea reaches that nobody assigned her (empty while the rule holds). */
  const beaReachesUnassigned = async (unassigned: readonly string[] = [desk, lab]): Promise<string[]> => {
    const problems: string[] = [];
    const listed = await listOf('bea');
    for (const id of unassigned)
      if (listed.machines.some((entry) => entry.id === id)) problems.push(`GET /v1/machines names ${id}`);
    const level = await machines.levelOf(lab, beaActor);
    if (level.level !== 'none') problems.push(`levelOf(lab) is ${level.level}`);
    if ((await lease(beaActor, lab)) === 'leased') problems.push('a Direct lease on lab opened');
    const port = machinesToolPortOf(t.built.services, beaActor);
    if ((await port?.list(session))?.visible.some((view) => view.machineId === lab) === true)
      problems.push('list_machines names lab');
    return problems;
  };

  it('Bea sees only this app’s own machine, at Sandbox; the others are counted, never named', async () => {
    const listed = await listOf('bea');
    expect(listed.machines.map((entry) => entry.id)).toEqual([host]);
    expect(listed.machines[0]).toMatchObject({ level: 'sandbox', levelReason: 'hub_host', canManage: false });
    expect(listed.hidden).toBe(2);
    expect(await beaReachesUnassigned()).toEqual([]);
    // Direct on the host is refused her (its ceiling is Direct for an admin).
    expect(await lease(beaActor, host, 'direct')).toBe('level');
    expect(await lease(owner(), host, 'direct')).toBe('leased');
  });

  it('every route on a machine nobody assigned her answers Bea not_found', async () => {
    const statuses = {
      update: (await as('bea', 'PATCH', `/v1/machines/${desk}`, { ceiling: 'full' })).statusCode,
      command: (await as('bea', 'POST', `/v1/machines/${desk}/commands`, { command: 'true', job: 'tool', root }))
        .statusCode,
      terminal: (await as('bea', 'POST', `/v1/machines/${desk}/terminals`, { cols: 80, rows: 24 })).statusCode,
      kill: (await as('bea', 'POST', `/v1/machines/${desk}/kill`)).statusCode,
      revoke: (await as('bea', 'DELETE', `/v1/machines/${desk}`)).statusCode,
      sources: (await as('bea', 'GET', `/v1/machines/${desk}/worktree-input-sources`)).statusCode,
    };
    expect(statuses).toEqual({ update: 404, command: 404, terminal: 404, kill: 404, revoke: 404, sources: 404 });
    expect((await machines.machine(desk)).ceiling).toBe('direct');
    expect((await machines.machine(desk)).revokedAt).toBeNull();
  });

  it('her session’s machines tools refuse a machine nobody assigned her: run, open files, copy', async () => {
    const port = machinesToolPortOf(t.built.services, beaActor);
    if (port?.run === undefined || port.files === undefined || port.copyDirect === undefined)
      throw new Error('the machines tools are not offered');
    expect(await port.run(session, { machineId: desk, command: 'true', folder: root })).toMatchObject({
      ok: false,
      reason: 'withheld',
    });
    expect(
      await port.files(
        session,
        { kind: 'machine', machineId: desk, path: `${root}/x`, write: true },
        { signal: signal() },
      ),
    ).toMatchObject({ ok: false, reason: 'withheld' });
    const copied = await port.copyDirect(
      session,
      { fromMachineId: host, fromPath: root, toMachineId: desk, toPath: `${root}/copy`, excludes: [] },
      { signal: signal() },
    );
    expect(copied).toMatchObject({ ok: false });
  });

  it('the first person and a second admin see, use and manage every machine as before', async () => {
    for (const who of ['owner', 'cy'] as const) {
      const listed = await listOf(who);
      expect(listed.hidden).toBe(0);
      for (const id of [desk, lab, host])
        expect(listed.machines.find((entry) => entry.id === id)).toMatchObject({
          level: 'direct',
          levelReason: 'owner',
          canManage: true,
        });
    }
    for (const actor of [owner(), cyActor, { userId: t.local.userId, serverAdmin: false }])
      for (const id of [desk, lab, host]) expect(await lease(actor, id)).toBe('leased');
    const port = machinesToolPortOf(t.built.services, cyActor);
    expect((await port?.list(session))?.visible.map((view) => view.machineId).sort()).toEqual([desk, lab, host].sort());
  });

  it('assigned, Bea lists and leases that machine from the next call; unassigned, her lease ends and it is gone', async () => {
    expect(await lease(beaActor, desk)).toBe('level');
    await machines.assign(cyActor, desk, bea);
    const listed = await listOf('bea');
    expect(listed.machines.map((entry) => entry.id).sort()).toEqual([desk, host].sort());
    expect(listed.machines.find((entry) => entry.id === desk)).toMatchObject({
      level: 'direct',
      levelReason: 'assigned',
      canManage: false,
    });
    expect(listed.hidden).toBe(1);
    expect(await lease(beaActor, desk)).toBe('leased');
    expect(await beaReachesUnassigned([lab])).toEqual([]);
    const port = machinesToolPortOf(t.built.services, beaActor);
    expect((await port?.list(session))?.visible.map((view) => view.machineId).sort()).toEqual([desk, host].sort());
    expect(await port?.run?.(session, { machineId: desk, command: 'echo hi', folder: root })).toMatchObject({
      ok: true,
    });

    // A lease she holds when the assignment goes ends at once.
    const held = await machines.startLease(beaActor, {
      machineId: desk,
      level: 'direct',
      purpose: 'held',
      root,
      mode: 'acceptEdits',
      onPermission: () => Promise.resolve('allow_once'),
    });
    expect(
      (await openLeases(t.built.services.db.$extendTables<MachinesTables>(), desk)).map((open) => open.id),
    ).toContain(held.lease.id);
    await machines.unassign(cyActor, desk, bea);
    expect(
      (await openLeases(t.built.services.db.$extendTables<MachinesTables>(), desk)).map((open) => open.id),
    ).not.toContain(held.lease.id);
    expect((await listOf('bea')).machines.map((entry) => entry.id)).toEqual([host]);
    expect(await lease(beaActor, desk)).toBe('level');
    expect(
      (await as('bea', 'POST', `/v1/machines/${desk}/commands`, { command: 'true', job: 'tool', root })).statusCode,
    ).toBe(404);
  });

  it('mutant: the level check lets everyone hold every machine (allowAll) — caught', async () => {
    assignmentSeams.holds = () => true;
    const problems = await beaReachesUnassigned();
    expect(problems.length).toBeGreaterThanOrEqual(4);
    expect(problems[0]).toMatch(/^GET \/v1\/machines names /);
  });
});
