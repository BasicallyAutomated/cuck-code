/**
 * SSH targets' service in the local app (L.8; SQLite, the one person), with a real worker dialling the real server
 * (no device is contacted: nothing here runs a command on one):
 *
 *  - adding a target needs Direct on its worker, the credential's NAME among the project's secrets and a host key that
 *    parses; the one who adds it holds write;
 *  - a lease rides a Direct lease on the worker; the kill switch ends every lease, and off means none; every change is
 *    an event, oldest first.
 *
 * The project's secrets are stubbed by name here; the panel's HTTP routes over the real store are ./panel.test.ts,
 * and the credential path to a real device is ./verify-ssh-targets.test.ts and ./verify-ssh-levels.test.ts.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { enableForOwner, ownerOf, pairedWorker } from '../machines/fixture.ts';
import { machinesOf } from '../machines/module.ts';
import { openLeases, type MachinesTables } from '../machines/repo.ts';
import type { MachinesService } from '../machines/service.ts';
import { sshTargetsOf } from './module.ts';
import type { SshTables } from './repo.ts';
import type { SshTargetsService } from './service.ts';
import { SshRefusal } from './targets.ts';

// A real ed25519 public key made for this test and for no device, joined at run time (no key line in the source).
const HOST_KEY = ['ssh-ed25519', 'AAAAC3NzaC1lZDI1NTE5AAAAIJlHZV3+4rc8btIkEzKIKB9+iUFQtFK9QIwcm5b1XF/0'].join(' ');
const SECRETS = () => Promise.resolve(['ROUTER_KEY']);

describe(`ssh targets`, () => {
  let t: TestServer;
  let root: string;
  let machines: MachinesService;
  let ssh: SshTargetsService;
  let ownerId: string;
  let project: CodeProject;
  let machineId: string;
  const sides: WorkerSide[] = [];
  const actor = () => ({ userId: ownerId, serverAdmin: false });
  const request = (overrides: Record<string, unknown> = {}) => ({
    projectId: project.id,
    name: 'edge router',
    host: 'router.example.net',
    port: 22,
    username: 'admin',
    credentialSecret: 'ROUTER_KEY',
    hostKey: HOST_KEY,
    viaMachineId: machineId,
    viaRoot: root,
    readCommands: ['show', 'uptime'],
    ...overrides,
  });
  const refusal = async (work: Promise<unknown>): Promise<string> => {
    try {
      await work;
    } catch (error) {
      if (error instanceof SshRefusal) return error.code;
      throw error;
    }
    return 'accepted';
  };

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-ssh-local-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    const hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    const m = machinesOf(t.built.services);
    const s = sshTargetsOf(t.built.services);
    if (m === undefined || s === undefined) throw new Error('modules not ready');
    [machines, ssh] = [m, s];
    ownerId = await ownerOf(t, 'net-owner@example.com');
    const token = t.local.accessToken;
    const created = await t.request('POST', '/v1/code/projects', {
      token,
      body: { name: 'net', source: { kind: 'empty' } },
    });
    expect(created.statusCode, created.body).toBe(200);
    project = created.json<CodeProject>();
    ({ machineId } = await pairedWorker({ t, hub, root, machines, sides }, ownerId));
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('adds a target only with Direct on its worker, its secret by name and a host key that parses', async () => {
    // The worker sits at its Sandbox ceiling (pairing's default): below Direct.
    expect(await refusal(ssh.targets.create(actor(), request(), SECRETS))).toBe('level');
    await enableForOwner(machines, machineId, actor());
    expect(await refusal(ssh.targets.create(actor(), request({ credentialSecret: 'MISSING_KEY' }), SECRETS))).toBe(
      'credential',
    );
    expect(
      await refusal(ssh.targets.create(actor(), request({ hostKey: 'ssh-ed25519 bm90IGEga2V5IGF0IGFsbA==' }), SECRETS)),
    ).toBe('invalid');
    expect(await refusal(ssh.targets.create(actor(), request({ credentialSecret: 'not-a-name' }), SECRETS))).toBe(
      'invalid',
    );
    const target = await ssh.targets.create(actor(), request(), SECRETS);
    expect(target).toMatchObject({ projectId: project.id, ownerId, readCommands: ['show', 'uptime'] });
    expect(target.hostKey.fingerprint).toMatch(/^SHA256:/);
    expect(await ssh.targets.levelOf(target.id, ownerId)).toMatchObject({ level: 'write', reason: 'owner' });
  });

  it('a lease rides a Direct lease on the worker; the kill switch and off end leases; every change is an event', async () => {
    const [target] = await ssh.targets.listWithLevels(ownerId, project.id);
    if (target === undefined) throw new Error('no target');
    const id = target.target.id;
    const lease = await ssh.startLease(actor(), { targetId: id, level: 'write', purpose: 'look', sessionId: 's1' });
    const machineLeases = await openLeases(t.built.services.db.$extendTables<MachinesTables>(), machineId);
    expect(machineLeases.map((open) => open.id)).toContain(lease.machineLeaseId);
    expect(machineLeases.find((open) => open.id === lease.machineLeaseId)?.level).toBe('direct');
    expect((await ssh.leaseFor(id, ownerId, 's1'))?.id).toBe(lease.id);

    await ssh.startLease(actor(), { targetId: id, level: 'read', purpose: 'a', sessionId: 'k1' });
    await ssh.startLease(actor(), { targetId: id, level: 'write', purpose: 'b', sessionId: 'k2' });
    expect(await ssh.killSwitch(actor(), id)).toBe(3);
    expect(await ssh.leaseFor(id, ownerId, 'k1')).toBeNull();

    await ssh.targets.setDisabled(id, actor(), true);
    expect(await ssh.targets.levelOf(id, ownerId)).toMatchObject({ level: 'none', reason: 'disabled' });
    const events = await t.built.services.db
      .$extendTables<SshTables>()
      .selectFrom('ssh_target_events')
      .select(['action', 'details'])
      .where('target_id', '=', id)
      .orderBy('id')
      .execute();
    expect(events.map((event) => event.action)).toEqual([
      'ssh.target.added',
      'ssh.lease.started',
      'ssh.lease.started',
      'ssh.lease.started',
      'ssh.lease.ended',
      'ssh.lease.ended',
      'ssh.lease.ended',
      'ssh.killswitch',
      'ssh.target.disabled',
    ]);
    // Details are JSON text on SQLite.
    const started = events[1]?.details as unknown;
    const details = typeof started === 'string' ? (JSON.parse(started) as Record<string, unknown>) : started;
    expect(details).toMatchObject({ leaseId: lease.id, level: 'write' });
  });
});
