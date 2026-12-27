/**
 * Hub-linked workers per link (accounts phase 4b; ../machines/pairing.ts, hub-levels.ts, hub-workers.ts, the worker
 * tunnels in ../machines/module.ts). The real engine, listening, with two stand-in hubs paired at once
 * (./testing/two-hubs.ts), every capability offered to both; each hub offers an agent with the SAME id, at its own
 * level (A: Sandbox, B: Full):
 *
 *   §1 hub B is offered hubWorkers and hubWorkerTunnel like hub A; the agent is two machines
 *   §2 each hub mints a code for its agent: two live codes, A's mint never ends B's; each code names its hub
 *   §3 a worker pairing with B's code becomes B's agent's machine (never A's), at the level B allows; B's status sees
 *      it, A's does not
 *   §4 each hub's worker tunnels are its own: B's stream dropping ends B's only
 *   §5 hub B's stop stops only B's own workers (2026-12-05): the lease on B's agent ends `killed`, the one on A's
 *      stays open, B gets no code and its machines no lease while A's do, Accept workers stays on; B's resume lifts it
 *
 * Mutants by hand, each caught: the agent's machine found by agent id alone (§3), hubMaxOf ignoring the link (§3),
 * one hub's mint ending every hub's code for that agent id (§2), B's stop taken as the fleet-wide one (§5).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newIdentity } from '../../../packages/cli/src/worker/identity.ts';
import type { AppLinkCapability, AppLinkHubMachine } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { base64url, signedPayload } from '../../../packages/tool-host/src/wire/worker-auth.ts';
import { hubMachineId } from '../machines/hub-agents.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { insertLease } from '../machines/leases.ts';
import { hubTunnelsOf, hubWorkersOf, workerGatewayOf } from '../machines/module.ts';
import { authenticate } from '../machines/pairing.ts';
import type { MachinesTables } from '../machines/repo.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { pairTwoHubs, until, type TwoHubs } from './testing/two-hubs.ts';

const OFFER: readonly AppLinkCapability[] = [
  'projects',
  'rows',
  'sessions',
  'api',
  'events',
  'hubMachines',
  'leases',
  'hubWorkers',
  'hubWorkerTunnel',
];

const agent = (name: string, maxLevel: AppLinkHubMachine['maxLevel']): AppLinkHubMachine => ({
  agentId: 'agent-x',
  name,
  platform: 'linux',
  online: true,
  maxLevel,
  routes: ['relay'],
  fingerprint: null,
});

describe('hub-linked workers per link (accounts phase 4b)', () => {
  let t: TwoHubs;
  let codeB = '';
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  const xA = () => hubMachineId('agent-x');
  const xB = () => hubMachineId('agent-x', t.idB);
  const liveCodes = async () =>
    (
      await sql<{
        link: string;
      }>`select autohub_link_id as link from machine_pairing_codes where autohub_device_id = 'agent-x' and used_at is null and expires_at > ${new Date().toISOString()} order by link`.execute(
        db(),
      )
    ).rows.map((row) => row.link);
  const pairingCode = async (hub: TwoHubs['hubA']) => {
    const reply = await t.ask(hub, { op: 'workers.pairingCode', autohubDeviceId: 'agent-x', hostname: 'studio' });
    if (!reply.ok) throw new Error(`refused: ${reply.error.code} ${reply.error.message}`);
    return (reply.result as { code: string }).code;
  };
  const statusOn = async (hub: TwoHubs['hubA']) => {
    const reply = await t.ask(hub, { op: 'workers.status', autohubDeviceIds: ['agent-x'] });
    return reply.ok ? (reply.result as { devices: { state: string; machineId?: string }[] }).devices[0] : null;
  };

  beforeAll(async () => {
    appLinkSeams.primaryOnly = () => new Set();
    t = await pairTwoHubs({ prefix: 'verify-app-link-many-workers-', offer: OFFER, listen: true });
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    await t.close();
  });

  it('§1 hub B is offered the workers like hub A; one agent id on both hubs is two machines', async () => {
    for (const id of [t.idA, t.idB])
      expect((await t.linkOf(id))?.capabilities).toEqual(expect.arrayContaining(['hubWorkers', 'hubWorkerTunnel']));
    t.hubA.offerMachines([agent('X at A', 'sandbox')]);
    await until('A’s agent', async () => (await db().selectFrom('machines').select('id').execute()).length >= 1);
    t.hubB.offerMachines([agent('X at B', 'full')]);
    await until('both agents', async () => {
      const ids = (await db().selectFrom('machines').select('id').execute()).map((row) => row.id);
      return ids.includes(xA()) && ids.includes(xB());
    });
  });

  it('§2 each hub mints its own code for its agent; A’s mint never ends B’s', async () => {
    codeB = await pairingCode(t.hubB);
    expect(await liveCodes()).toEqual([t.idB]);
    await pairingCode(t.hubA);
    expect((await liveCodes()).sort()).toEqual([t.idA, t.idB].sort());
    expect((await statusOn(t.hubB))?.state).toBe('pairing');
  });

  it('§3 a worker pairing with B’s code becomes B’s agent’s machine, at B’s level; only B’s status sees it', async () => {
    const identity = await newIdentity('http://127.0.0.1');
    const nonce = base64url.encode(randomBytes(32));
    const publicKey = identity.stored.publicKey;
    const report = {
      name: 'studio',
      os: 'linux',
      arch: 'x64',
      toolHostVersion: '1.0.0',
      protocol: '1.5',
      tools: [],
      sandboxes: false,
      gpu: false,
      enforcement: null,
      fingerprint: 'fp-studio-b',
    };
    const signature = await identity.sign(signedPayload('pair', nonce, { code: codeB, publicKey }));
    const result = await authenticate(
      db(),
      { type: 'auth.pair', code: codeB, publicKey, report, signature },
      nonce,
      new Date(),
      'fp-of-this-host',
      true,
    );
    if (!result.ok) throw new Error(`refused: ${result.reason}`);
    expect(result.machine.id).toBe(xB());
    expect(result.machine.autohubLinkId).toBe(t.idB);
    // B allows Full on its agent (A only Sandbox): a worker that places no sandboxes starts at B's.
    expect(result.machine.ceiling).toBe('full');
    const machineA = await db().selectFrom('machines').selectAll().where('id', '=', xA()).executeTakeFirstOrThrow();
    expect(machineA.public_key).toBeNull();
    expect(machineA.autohub_device_id).toBeNull();
    expect((await statusOn(t.hubB))?.machineId).toBe(xB());
    expect((await statusOn(t.hubA))?.machineId).toBeUndefined();
  });

  it('§4 each hub’s worker tunnels are its own: B’s stream dropping ends B’s only', async () => {
    const services = t.built.services;
    expect(hubTunnelsOf(services, t.idB)).not.toBe(hubTunnelsOf(services, t.idA));
    await until(
      'both tunnels agreed',
      () => hubTunnelsOf(services, t.idA)?.agreed === true && hubTunnelsOf(services, t.idB)?.agreed === true,
    );
    const opened = t.hubB.streamsOpened.length;
    t.hubB.dropStreams();
    await until('B’s tunnels down', () => hubTunnelsOf(services, t.idB)?.agreed === false, 5_000);
    expect(hubTunnelsOf(services, t.idA)?.agreed).toBe(true);
    await until('B back', () => t.hubB.streamsOpened.length > opened && t.hubB.openStreams === 1);
  });

  it('§5 hub B’s stop stops only B’s own workers; A’s keep running; B’s resume lifts it', async () => {
    const services = t.built.services;
    const workers = hubWorkersOf(services);
    if (workers === undefined) throw new Error('no hub workers');
    // A lease open on each hub's agent.
    const open = (machineId: string) =>
      insertLease(
        db(),
        { machineId, userId: LOCAL_USER_ID, level: 'sandbox', purpose: 'verify', root: '/tmp', sessionId: null },
        new Date(),
      );
    const onA = await open(xA());
    const onB = await open(xB());
    const leaseOf = (id: string) =>
      db().selectFrom('machine_leases').selectAll().where('id', '=', id).executeTakeFirst();
    const stopped = await t.ask(t.hubB, { op: 'workers.stop' });
    expect(stopped).toMatchObject({ ok: true, result: { stopped: true } });
    expect((stopped as unknown as { result: { ended: number } }).result.ended).toBe(1);
    expect((await leaseOf(onB.id))?.end_reason).toBe('killed');
    expect((await leaseOf(onA.id))?.ended_at).toBeNull();
    // B: stopped, no code, its machines take no lease. A: as it was.
    expect(await t.ask(t.hubB, { op: 'workers.status', autohubDeviceIds: ['agent-x'] })).toMatchObject({
      ok: true,
      result: { stopped: true },
    });
    expect(await t.ask(t.hubA, { op: 'workers.status', autohubDeviceIds: ['agent-x'] })).toMatchObject({
      ok: true,
      result: { stopped: false },
    });
    expect(
      await t.ask(t.hubB, { op: 'workers.pairingCode', autohubDeviceId: 'agent-x', hostname: 'studio' }),
    ).toMatchObject({ ok: false, error: { code: 'not-accepting' } });
    expect(await workers.stoppedMachine(xB())).toBe(true);
    expect(await workers.stoppedMachine(xA())).toBe(false);
    expect(workerGatewayOf(services)?.accepting()).toBe(true);
    expect(await pairingCode(t.hubA)).toMatch(/\S/);
    // B resumes: its workers may work again.
    expect(await t.ask(t.hubB, { op: 'workers.resume' })).toMatchObject({ ok: true, result: { stopped: false } });
    expect(await workers.stoppedMachine(xB())).toBe(false);
    expect(await pairingCode(t.hubB)).toMatch(/\S/);
  });
});
