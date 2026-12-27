/**
 * The primary hub's stop is its own workers' (2026-12-06; ../machines/hub-workers.ts › stopLink, answered for
 * every hub by ./ops/hub-workers.ts). The real engine, listening, with two stand-in hubs paired at once
 * (./testing/two-hubs.ts): A, the primary, and B, each offering an agent with the SAME id; and the person's own worker,
 * paired here with a code (no hub). With a lease open on each of the three:
 *
 *  - A's `workers.stop` ends the lease on A's agent (`killed`, ended: 1) and only that one: B's and the person's stay
 *    open. A's status says stopped and B's not; A gets no code and its machine takes no lease, while B gets a code and
 *    neither B's machine nor the person's is stopped. Accept workers (the person's own switch) stays on.
 *  - A's `workers.resume` lifts it: A's machine is no longer stopped, A's status says so and A gets a code again; the
 *    other two leases are still open and Accept workers still on.
 *
 * Mutant by hand, caught: the primary's stop and resume as the fleet-wide switch again (Accept workers off, every
 * worker's lease killed), as before this change.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newIdentity } from '../../../packages/cli/src/worker/identity.ts';
import type { AppLinkCapability, AppLinkHubMachine } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { base64url, signedPayload } from '../../../packages/tool-host/src/wire/worker-auth.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { hubMachineId } from '../machines/hub-agents.ts';
import { insertLease } from '../machines/leases.ts';
import { hubWorkersOf, workerGatewayOf } from '../machines/module.ts';
import { authenticate, createPairingCode } from '../machines/pairing.ts';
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

const agent = (name: string): AppLinkHubMachine => ({
  agentId: 'agent-x',
  name,
  platform: 'linux',
  online: true,
  maxLevel: 'full',
  routes: ['relay'],
  fingerprint: null,
});

describe('the primary hub’s stop is its own workers’ (2026-12-06)', () => {
  let t: TwoHubs;
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  const xA = () => hubMachineId('agent-x');
  const xB = () => hubMachineId('agent-x', t.idB);
  const leaseOf = (id: string) => db().selectFrom('machine_leases').selectAll().where('id', '=', id).executeTakeFirst();
  const open = (machineId: string) =>
    insertLease(
      db(),
      { machineId, userId: LOCAL_USER_ID, level: 'sandbox', purpose: 'verify', root: '/tmp', sessionId: null },
      new Date(),
    );
  const stoppedOn = async (hub: TwoHubs['hubA']) => {
    const reply = await t.ask(hub, { op: 'workers.status', autohubDeviceIds: ['agent-x'] });
    if (!reply.ok) throw new Error(`refused: ${reply.error.code}`);
    return (reply.result as { stopped: boolean }).stopped;
  };
  /** The hub's pairing code for its agent, or the refusal's code. */
  const codeOn = async (hub: TwoHubs['hubA']): Promise<{ code?: string; refused?: string }> => {
    const reply = await t.ask(hub, { op: 'workers.pairingCode', autohubDeviceId: 'agent-x', hostname: 'studio' });
    return reply.ok ? { code: (reply.result as { code: string }).code } : { refused: reply.error.code };
  };

  /** The person's own worker: paired here with a code they made (no hub), accepted at once. */
  async function pairOwnWorker(): Promise<string> {
    const { code } = await createPairingCode(db(), LOCAL_USER_ID, new Date());
    const identity = await newIdentity('http://127.0.0.1');
    const nonce = base64url.encode(randomBytes(32));
    const publicKey = identity.stored.publicKey;
    const report = {
      name: 'desk',
      os: 'linux',
      arch: 'x64',
      toolHostVersion: '1.0.0',
      protocol: '1.5',
      tools: [],
      sandboxes: false,
      gpu: false,
      enforcement: null,
      fingerprint: 'fp-desk',
    };
    const signature = await identity.sign(signedPayload('pair', nonce, { code, publicKey }));
    const result = await authenticate(
      db(),
      { type: 'auth.pair', code, publicKey, report, signature },
      nonce,
      new Date(),
      'fp-of-this-host',
      true,
    );
    if (!result.ok) throw new Error(`refused: ${result.reason}`);
    return result.machine.id;
  }

  beforeAll(async () => {
    appLinkSeams.primaryOnly = () => new Set();
    t = await pairTwoHubs({ prefix: 'verify-app-link-primary-stop-', offer: OFFER, listen: true });
    t.hubA.offerMachines([agent('X at A')]);
    t.hubB.offerMachines([agent('X at B')]);
    await until('both agents', async () => {
      const ids = (await db().selectFrom('machines').select('id').execute()).map((row) => row.id);
      return ids.includes(xA()) && ids.includes(xB());
    });
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    await t.close();
  });

  it('A (the primary) stops only its own workers; B’s and the person’s keep running; A’s resume lifts it', async () => {
    const services = t.built.services;
    const workers = hubWorkersOf(services);
    if (workers === undefined) throw new Error('no hub workers');
    const own = await pairOwnWorker();
    const onA = await open(xA());
    const onB = await open(xB());
    const onOwn = await open(own);
    expect(workerGatewayOf(services)?.accepting()).toBe(true);

    const stopped = await t.ask(t.hubA, { op: 'workers.stop' });
    expect(stopped).toMatchObject({ ok: true, result: { stopped: true, ended: 1 } });
    expect((await leaseOf(onA.id))?.end_reason).toBe('killed');
    expect((await leaseOf(onB.id))?.ended_at).toBeNull();
    expect((await leaseOf(onOwn.id))?.ended_at).toBeNull();
    // A: stopped, no code, its machine takes no lease. B and the person's own worker: as they were.
    expect(await stoppedOn(t.hubA)).toBe(true);
    expect(await stoppedOn(t.hubB)).toBe(false);
    expect(await codeOn(t.hubA)).toEqual({ refused: 'not-accepting' });
    expect((await codeOn(t.hubB)).code).toMatch(/\S/);
    expect(await workers.stoppedMachine(xA())).toBe(true);
    expect(await workers.stoppedMachine(xB())).toBe(false);
    expect(await workers.stoppedMachine(own)).toBe(false);
    // Accept workers is the person's own switch: no hub's stop turns it off.
    expect(workerGatewayOf(services)?.accepting()).toBe(true);

    // A resumes: its workers may work again; the others never stopped.
    expect(await t.ask(t.hubA, { op: 'workers.resume' })).toMatchObject({ ok: true, result: { stopped: false } });
    expect(await workers.stoppedMachine(xA())).toBe(false);
    expect(await stoppedOn(t.hubA)).toBe(false);
    expect((await codeOn(t.hubA)).code).toMatch(/\S/);
    expect((await leaseOf(onB.id))?.ended_at).toBeNull();
    expect((await leaseOf(onOwn.id))?.ended_at).toBeNull();
    expect(workerGatewayOf(services)?.accepting()).toBe(true);
  });
});
