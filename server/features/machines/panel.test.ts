/**
 * verify-machines, the panel's API (A3.7; src/api/contract/machines.ts) over HTTP in the local app (SQLite, the one
 * person), with real workers dialling the real server:
 *
 *  - a pairing code from POST /v1/machines/pairing-codes pairs a worker once and is never replayed for the same key;
 *    five may wait, the sixth is refused until one is used;
 *  - a paired machine shows on, at its Sandbox ceiling (L.8); the ceiling moves through PATCH, and lowering it ends
 *    every lease above it at once;
 *  - every open lease shows; one ends through the API; the kill switch through the API ends what is left and the
 *    worker session closes;
 *  - revoke answers the machine revoked, the list leaves it out, the worker disconnects, and a machine id that was
 *    never paired answers `not_found` on every change.
 *
 * Who else sees a machine (the organisation and person rules, a server admin) was server mode's and is gone (L.11).
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MachineEntry, MachinePairingCode, MachinesData } from '../../../src/api/contract/index.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity } from '../../../packages/cli/src/worker/identity.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { pairedWorker, until, workerReport, type Fixture } from './fixture.ts';
import { machinesOf } from './module.ts';
import { PAIRING_CODE_TTL_MS } from './pairing.ts';
import type { MachinesService } from './service.ts';

describe('verify-machines: the panel API (local app)', () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let machines: MachinesService;
  const sides: WorkerSide[] = [];
  const fixture = (): Fixture => ({ t, hub, root, machines, sides });
  const actor = () => ({ userId: t.local.userId, serverAdmin: false });

  beforeAll(async () => {
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-machines-panel-')));
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const send = (method: string, url: string, body?: unknown, headers?: Readonly<Record<string, string>>) =>
    t.request(method, url, {
      token: t.local.accessToken,
      ...(body === undefined ? {} : { body }),
      ...(headers === undefined ? {} : { headers }),
    });
  const list = async (): Promise<MachinesData> => {
    const response = await send('GET', '/v1/machines');
    expect(response.statusCode, response.body).toBe(200);
    return response.json<MachinesData>();
  };
  const entry = async (machineId: string): Promise<MachineEntry | undefined> =>
    (await list()).machines.find((machine) => machine.id === machineId);
  const codeOf = (response: { json: () => unknown }): string =>
    (response.json() as { error: { code: string } }).error.code;

  it('a pairing code from the API pairs a worker once, and is never replayed for the same key', async () => {
    const headers = { 'idempotency-key': 'same-key-twice' };
    const first = await send('POST', '/v1/machines/pairing-codes', undefined, headers);
    const second = await send('POST', '/v1/machines/pairing-codes', undefined, headers);
    expect(first.statusCode, first.body).toBe(200);
    expect(second.headers['idempotent-replayed']).toBeUndefined();
    const code = first.json<MachinePairingCode>();
    expect(code.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(second.json<MachinePairingCode>().code).not.toBe(code.code);
    const identity = await newIdentity(hub);
    const paired = await dial({ url: connectUrl(hub), identity, report: workerReport(), pairingCode: code.code });
    paired.socket.close();
    // Pairing turns it on, at its Sandbox ceiling (L.8).
    expect(await entry(paired.machineId)).toMatchObject({
      mine: true,
      canManage: true,
      workerEnabled: true,
      ceiling: 'sandbox',
      level: 'sandbox',
      levelReason: 'owner',
      leases: [],
    });
    // A used code pairs nothing more.
    await expect(
      dial({ url: connectUrl(hub), identity: await newIdentity(hub), report: workerReport(), pairingCode: code.code }),
    ).rejects.toMatchObject({ reason: 'bad_code' });
    // Five may wait; the sixth is refused until one is used (two were made, one used: four wait).
    for (let i = 0; i < 4; i += 1) expect((await send('POST', '/v1/machines/pairing-codes')).statusCode).toBe(200);
    const over = await send('POST', '/v1/machines/pairing-codes');
    expect([over.statusCode, codeOf(over)]).toEqual([429, 'rate_limited']);
    // They expire: the waiting codes no longer count.
    t.advance(PAIRING_CODE_TTL_MS + 1000);
    expect((await send('POST', '/v1/machines/pairing-codes')).statusCode).toBe(200);
  });

  it('the ceiling moves through the API; every lease shows; one ends, the kill switch ends the rest', async () => {
    const { machineId } = await pairedWorker(fixture(), t.local.userId);
    const url = `/v1/machines/${machineId}`;
    const start = { machineId, root, mode: 'plan' } as const;
    // At Sandbox a Direct lease is refused.
    await expect(machines.startLease(actor(), { ...start, level: 'direct', purpose: 'early' })).rejects.toMatchObject({
      code: 'level',
    });
    const raised = await send('PATCH', url, { ceiling: 'direct' });
    expect(raised.statusCode, raised.body).toBe(200);
    expect(raised.json<MachineEntry>()).toMatchObject({ ceiling: 'direct', level: 'direct' });

    const one = await machines.startLease(actor(), { ...start, level: 'direct', purpose: 'one' });
    const two = await machines.startLease(actor(), { ...start, level: 'direct', purpose: 'two' });
    await machines.startLease(actor(), { ...start, level: 'direct', purpose: 'three' });
    expect((await entry(machineId))?.leases.map((lease) => [lease.purpose, lease.mine]).sort()).toEqual([
      ['one', true],
      ['three', true],
      ['two', true],
    ]);
    const ended = await send('DELETE', `${url}/leases/${one.lease.id}`);
    expect(ended.statusCode, ended.body).toBe(200);
    expect(
      ended
        .json<MachineEntry>()
        .leases.map((lease) => lease.purpose)
        .sort(),
    ).toEqual(['three', 'two']);
    expect((await one.call({ id: 'after-end', tool: 'fs.list', input: { path: '.' } })).ok).toBe(false);
    // An unknown lease is not there.
    const missingLease = await send('DELETE', `${url}/leases/${one.lease.id}`);
    expect([missingLease.statusCode, codeOf(missingLease)]).toEqual([404, 'not_found']);

    const killed = await send('POST', `${url}/kill`);
    expect(killed.json<{ ended: number }>()).toEqual({ ended: 2 });
    expect((await two.call({ id: 'after-kill', tool: 'fs.list', input: { path: '.' } })).ok).toBe(false);
    expect((await entry(machineId))?.leases).toEqual([]);

    // Lowering the ceiling ends at once every lease above it.
    const held = await machines.startLease(actor(), { ...start, level: 'direct', purpose: 'held' });
    const lowered = await send('PATCH', url, { ceiling: 'sandbox' });
    expect(lowered.json<MachineEntry>()).toMatchObject({ ceiling: 'sandbox', level: 'sandbox', leases: [] });
    expect((await held.call({ id: 'after-lower', tool: 'fs.list', input: { path: '.' } })).ok).toBe(false);
  });

  it('revoke: the list leaves it out and the worker disconnects; a machine never paired is not_found', async () => {
    const { machineId } = await pairedWorker(fixture(), t.local.userId);
    const revoked = await send('DELETE', `/v1/machines/${machineId}`);
    expect(revoked.statusCode, revoked.body).toBe(200);
    expect(revoked.json<MachineEntry>()).toMatchObject({ level: 'none', levelReason: 'revoked', online: false });
    expect(await entry(machineId)).toBeUndefined();
    await until(() => !machines.isConnected(machineId), 'the revoked worker to disconnect');

    const never = '/v1/machines/m_neverpaired';
    for (const [method, url, body] of [
      ['PATCH', never, { ceiling: 'full' }],
      ['POST', `${never}/kill`, undefined],
      ['DELETE', never, undefined],
      ['DELETE', `${never}/leases/l_none`, undefined],
    ] as const) {
      const refused = await send(method, url, body);
      expect([refused.statusCode, codeOf(refused)]).toEqual([404, 'not_found']);
    }
  });
});
