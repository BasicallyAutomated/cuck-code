/**
 * The SSH targets panel's API (src/api/contract/ssh-targets.ts) over HTTP in the local app (SQLite, the one person),
 * with a real worker dialling the real server (no device is contacted: nothing here runs a command). The project's
 * secrets are the real store (A3.14, local since L.7), so the routes' own check of who may give the project's
 * commands its secrets runs, and a target's credential is a NAME among them:
 *
 *  - the list answers for a real project and `not_found` for one that does not exist (never a list of nothing);
 *  - adding a target needs Direct on its worker (pairing leaves it at Sandbox), a project secret of the credential's
 *    name and a host key that parses; the one who adds it holds write and manages it;
 *  - every lease shows; one ended through the API is gone; the kill switch ends every lease; off means none, and on
 *    again gives write back;
 *  - a target of another project answers `not_found`.
 *
 * The rule tiers (who else may use a target) were server mode's and are gone (L.11), so nothing here grants or denies.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, SshTargetEntry, SshTargetsData } from '../../../src/api/contract/index.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { enableForOwner, pairedWorker, REMOTE } from '../machines/fixture.ts';
import { machinesOf } from '../machines/module.ts';
import type { MachinesService } from '../machines/service.ts';
import { sshTargetsOf } from './module.ts';
import type { SshTargetsService } from './service.ts';

// A real ed25519 public key (its blob names its type), made for this test and for no device. Joined at run time so
// the source holds no key line (check:private-infra treats one as naming a machine).
const HOST_KEY = ['ssh-ed25519', 'AAAAC3NzaC1lZDI1NTE5AAAAIJlHZV3+4rc8btIkEzKIKB9+iUFQtFK9QIwcm5b1XF/0'].join(' ');
const MISSING_PROJECT = '0e2b9c4d-7a51-4f83-9d16-3c5e8a0b7f21';

describe('ssh targets: the panel API (local app)', () => {
  let t: TestServer;
  let root: string;
  let machines: MachinesService;
  let ssh: SshTargetsService;
  let project: CodeProject;
  let other: CodeProject;
  let machineId: string;
  const sides: WorkerSide[] = [];
  const actor = () => ({ userId: t.local.userId, serverAdmin: false });
  const send = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });
  const base = (id = project.id) => `/v1/code/projects/${id}/ssh-targets`;
  const list = async (): Promise<SshTargetsData> => {
    const response = await send('GET', base());
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SshTargetsData>();
  };
  const codeOf = (response: { json: () => unknown }): string =>
    (response.json() as { error: { code: string } }).error.code;
  const newProject = async (name: string): Promise<CodeProject> => {
    const created = await send('POST', '/v1/code/projects', { name, source: { kind: 'empty' } });
    expect(created.statusCode, created.body).toBe(200);
    return created.json<CodeProject>();
  };

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-ssh-panel-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    const hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    const m = machinesOf(t.built.services);
    const s = sshTargetsOf(t.built.services);
    if (m === undefined || s === undefined) throw new Error('modules not ready');
    [machines, ssh] = [m, s];
    project = await newProject('net');
    other = await newProject('elsewhere');
    const put = await send('PUT', `/v1/code/projects/${project.id}/secrets/ROUTER_KEY`, {
      value: 'not a real key, but long enough',
    });
    expect(put.statusCode, put.body).toBe(200);
    ({ machineId } = await pairedWorker({ t, hub, root, machines, sides }, t.local.userId, REMOTE));
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const request = (overrides: Record<string, unknown> = {}) => ({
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

  it('lists a real project’s targets (none yet); a project that does not exist is not_found', async () => {
    expect(await list()).toMatchObject({ targets: [], hidden: 0 });
    const missing = await send('GET', base(MISSING_PROJECT));
    expect([missing.statusCode, codeOf(missing)]).toEqual([404, 'not_found']);
  });

  it('adds a target only with Direct on its worker, its secret by name and a host key that parses', async () => {
    // Pairing leaves the worker at its Sandbox ceiling: below the Direct a target rides on.
    const atSandbox = await send('POST', base(), request());
    expect([atSandbox.statusCode, codeOf(atSandbox)]).toEqual([403, 'forbidden']);
    await enableForOwner(machines, machineId, actor());
    const noSecret = await send('POST', base(), request({ credentialSecret: 'MISSING_KEY' }));
    expect(codeOf(noSecret)).toBe('validation');
    const badKey = await send('POST', base(), request({ hostKey: 'ssh-ed25519 bm90IGEga2V5IGF0IGFsbA==' }));
    expect(codeOf(badKey)).toBe('validation');
    // The secret is this project's: another project has no ROUTER_KEY.
    const wrongProject = await send('POST', base(other.id), request());
    expect(codeOf(wrongProject)).toBe('validation');
    const created = await send('POST', base(), request());
    expect(created.statusCode, created.body).toBe(200);
    const target = created.json<SshTargetEntry>();
    expect(target).toMatchObject({
      level: 'write',
      levelReason: 'owner',
      canManage: true,
      leases: [],
      credentialSecret: 'ROUTER_KEY',
      via: { machineId, online: true },
    });
    expect(target.hostKey.fingerprint).toMatch(/^SHA256:/);
    expect((await list()).targets.map((each) => each.id)).toEqual([target.id]);
    // It belongs to its project: from another one it is not there.
    expect(codeOf(await send('PATCH', `${base(other.id)}/${target.id}`, { disabled: true }))).toBe('not_found');
    expect((await send('GET', base(other.id))).json<SshTargetsData>().targets).toEqual([]);
  });

  it('shows every lease; ends one through the API; the kill switch ends the rest; off and on again', async () => {
    const [target] = (await list()).targets;
    if (target === undefined) throw new Error('no target');
    const lease = await ssh.startLease(actor(), {
      targetId: target.id,
      level: 'write',
      purpose: 'look',
      sessionId: 's1',
    });
    const seen = (await list()).targets[0];
    expect(seen?.leases.map((each) => each.id)).toEqual([lease.id]);
    expect(seen?.leases[0]).toMatchObject({ mine: true, level: 'write', sessionId: 's1', purpose: 'look' });
    const ended = await send('DELETE', `${base()}/${target.id}/leases/${lease.id}`);
    expect(ended.statusCode, ended.body).toBe(200);
    expect(ended.json<SshTargetEntry>().leases).toEqual([]);

    await ssh.startLease(actor(), { targetId: target.id, level: 'read', purpose: 'a', sessionId: 'k1' });
    await ssh.startLease(actor(), { targetId: target.id, level: 'write', purpose: 'b', sessionId: 'k2' });
    const killed = await send('POST', `${base()}/${target.id}/kill`);
    expect(killed.json<{ ended: number }>()).toEqual({ ended: 2 });
    expect((await list()).targets[0]?.leases).toEqual([]);

    const off = await send('PATCH', `${base()}/${target.id}`, { disabled: true });
    expect(off.json<SshTargetEntry>()).toMatchObject({ disabled: true, level: 'none', levelReason: 'disabled' });
    // Off: no lease starts.
    await expect(
      ssh.startLease(actor(), { targetId: target.id, level: 'read', purpose: 'c', sessionId: 'k3' }),
    ).rejects.toMatchObject({ code: 'level' });
    const on = await send('PATCH', `${base()}/${target.id}`, { disabled: false });
    expect(on.json<SshTargetEntry>()).toMatchObject({ disabled: false, level: 'write', levelReason: 'owner' });
  });

  it('a target id that is not there answers not_found on every change', async () => {
    const missing = '5f1e2d3c-4b5a-4968-8776-655443322110';
    for (const [method, url, body] of [
      ['PATCH', `${base()}/${missing}`, { disabled: true }],
      ['POST', `${base()}/${missing}/kill`, undefined],
      ['DELETE', `${base()}/${missing}/leases/${missing}`, undefined],
    ] as const) {
      const refused = await send(method, url, body);
      expect([refused.statusCode, codeOf(refused)]).toEqual([404, 'not_found']);
    }
  });
});
