/**
 * verify-machines (A3.1's pairing, A3.2, A3.3), end to end in the local app (SQLite, the one person): the real server
 * on a port, the real worker code of `cuck worker` (device key, handshake, journal-backed WorkerSide, the Node host)
 * dialling it. The organisation and person rules and the hub host's cap were server mode's and are gone (L.11): a
 * machine's own ceiling decides (./verify-local-machines.test.ts, ./panel.test.ts).
 *
 *  - pairing: a code works once (a second use, an expired code and a forged signature are refused); revoking closes
 *    the live socket and the machine can never connect again;
 *  - leases: every tool call on a lease is audited (tool and target, never contents); the kill switch really stops a
 *    running command on the worker.
 */
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectUrl, dial, WorkerRefused } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import {
  enableForOwner,
  ownerOf,
  pairedWorker as pair,
  until,
  workerReport as report,
  type Fixture,
} from './fixture.ts';
import { toolAudit } from './leases.ts';
import { machinesOf } from './module.ts';
import { createPairingCode, hashCode, PAIRING_CODE_TTL_MS } from './pairing.ts';
import type { MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';

describe(`verify-machines`, () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let machines: MachinesService;
  const sides: WorkerSide[] = [];
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  const fixture = (): Fixture => ({ t, hub, root, machines, sides });
  const pairedWorker = (ownerId: string, fingerprint?: string) => pair(fixture(), ownerId, fingerprint);

  beforeAll(async () => {
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-machines-')));
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('a pairing code works once; a used, an expired or a forged one is refused', async () => {
    const owner = { userId: await ownerOf(t, 'owner@example.com') };
    const { code } = await createPairingCode(db(), owner.userId, t.now());
    const stored = await db()
      .selectFrom('machine_pairing_codes')
      .selectAll()
      .where('owner_id', '=', owner.userId)
      .execute();
    expect(stored.map((row) => row.code_hash)).toEqual([hashCode(code)]);
    expect(JSON.stringify(stored)).not.toContain(code);
    const first = await newIdentity(hub);
    const paired = await dial({ url: connectUrl(hub), identity: first, report: report(), pairingCode: code });
    paired.socket.close();
    expect(paired.machineId).toMatch(/^m_/);
    const second = await newIdentity(hub);
    await expect(
      dial({ url: connectUrl(hub), identity: second, report: report(), pairingCode: code }),
    ).rejects.toMatchObject({
      reason: 'bad_code',
    });
    const late = await createPairingCode(db(), owner.userId, t.now());
    t.advance(PAIRING_CODE_TTL_MS + 1000);
    await expect(
      dial({ url: connectUrl(hub), identity: second, report: report(), pairingCode: late.code }),
    ).rejects.toMatchObject({
      reason: 'bad_code',
    });
    // A forged signature: the right machine id, signed with a key the hub has never seen.
    const forger: Identity = {
      stored: { ...second.stored, machineId: paired.machineId },
      sign: (payload) => second.sign(payload),
    };
    await expect(dial({ url: connectUrl(hub), identity: forger, report: report() })).rejects.toMatchObject({
      reason: 'bad_signature',
    });
    const real: Identity = {
      stored: { ...first.stored, machineId: paired.machineId },
      sign: (payload) => first.sign(payload),
    };
    const again = await dial({ url: connectUrl(hub), identity: real, report: report() });
    again.socket.close();
  });

  it('audits every call on a lease, and the kill switch stops a running command on the worker', async () => {
    const owner = { userId: await ownerOf(t, 'killer@example.com') };
    const { machineId } = await pairedWorker(owner.userId);
    const asOwner = { userId: owner.userId, serverAdmin: false };
    await enableForOwner(machines, machineId, asOwner);
    // The worker itself refuses bypass (it was not started with --allow-bypass): no session opens.
    await expect(
      machines.startLease(asOwner, { machineId, level: 'direct', purpose: 'kill', root, mode: 'bypass' }),
    ).rejects.toThrow();
    const ok = await machines.startLease(asOwner, {
      machineId,
      level: 'direct',
      purpose: 'kill',
      root,
      mode: 'acceptEdits',
    });
    expect((await ok.call({ id: 'w2', tool: 'fs.write', input: { path: 'note.txt', content: 'TOPSECRET' } })).ok).toBe(
      true,
    );
    const running = ok.call({ id: 'c', tool: 'cmd.run', input: { command: 'sleep 2; echo late > late.txt' } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await machines.killSwitch(asOwner, machineId)).toBeGreaterThanOrEqual(1);
    expect((await running).ok).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 2300));
    expect(await readFile(path.join(root, 'late.txt'), 'utf8').catch(() => null)).toBeNull();
    const audit = await toolAudit(db(), ok.lease.id);
    expect(audit.map((row) => [row.tool, row.target])).toEqual([
      ['fs.write', 'note.txt'],
      ['cmd.run', 'sleep'],
    ]);
    expect(JSON.stringify(audit)).not.toContain('TOPSECRET');
    const ended = await db()
      .selectFrom('machine_leases')
      .selectAll()
      .where('id', '=', ok.lease.id)
      .executeTakeFirstOrThrow();
    expect(ended.end_reason).toBe('killed');
  });

  it('revoking closes the live socket, and the machine can never connect again', async () => {
    const owner = { userId: await ownerOf(t, 'revoker@example.com') };
    const { machineId, identity, socketClosed } = await pairedWorker(owner.userId);
    await machines.revoke(machineId, { userId: owner.userId, serverAdmin: false });
    await until(() => !machines.isConnected(machineId), 'the hub to drop the machine');
    await until(socketClosed, 'the worker to see its socket close');
    expect((await machines.machine(machineId)).revokedAt).not.toBeNull();
    await expect(dial({ url: connectUrl(hub), identity, report: report() })).rejects.toBeInstanceOf(WorkerRefused);
    await expect(dial({ url: connectUrl(hub), identity, report: report() })).rejects.toMatchObject({
      reason: 'revoked',
    });
  });
});
