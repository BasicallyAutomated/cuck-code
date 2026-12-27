/**
 * An SSH machine an agent asks about is tested again when its last test is old (2026-11-30: list_machines
 * answered `connected: false` for every SSH machine whose probe had passed more than five minutes before, and an
 * agent asked said no). The probe is stood in for (./ssh/scan.ts `probe`, keyed
 * by host) so each machine answers as the case needs; the rest is the real local app (SQLite, the machines module).
 *
 *  - list_machines: a stale machine whose new test passes is listed connected; one whose test fails is not, with why;
 *  - a test that does not finish in time answers the last test's result, however old;
 *  - a session placed on the machine (../sessions/on-machine.ts) says "cannot be reached" only when a test failed;
 *  - the Machines page (`GET /v1/machines`) answers at once with the last test's result while a stale one is redone,
 *    so a machine whose last test passed stays online there (its terminal offered), and one whose test failed does not.
 */
import { randomBytes } from 'node:crypto';
import type { MachinesData } from '../../../src/api/contract/index.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { machineView } from '../sessions/on-machine.ts';
import { machinesOf } from './module.ts';
import type { MachinesService } from './service.ts';
import type { ProbeResult } from './ssh/scan.ts';
import { PROBE_FRESH_MS, PROBE_MESSAGE, type SshMachines } from './ssh/service.ts';
import { machinesToolPort } from './tool-port.ts';

const answers = vi.hoisted(() => new Map<string, () => Promise<ProbeResult>>());
const probed = vi.hoisted((): string[] => []);

vi.mock('./ssh/scan.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./ssh/scan.ts')>();
  return {
    ...original,
    probe: (endpoint: { readonly host: string }) => {
      probed.push(endpoint.host);
      const answer = answers.get(endpoint.host);
      if (answer === undefined) throw new Error(`no probe answer for ${endpoint.host}`);
      return answer();
    },
  };
});

const passed: ProbeResult = {
  ok: true,
  problem: null,
  presented: null,
  whoami: 'root',
  system: 'Linux x86_64',
  git: 'git version 2.43.0',
  folder: '/root/projects',
  platform: 'linux',
  arch: 'x86_64',
};
const failed = (problem: 'auth_failed' | 'unreachable'): ProbeResult => ({
  ...passed,
  ok: false,
  problem,
  whoami: null,
  system: null,
  git: null,
  folder: null,
});
const never = (): Promise<ProbeResult> => new Promise<ProbeResult>(() => undefined);

const hostKeyLine = (): string => {
  const type = Buffer.from('ssh-ed25519');
  const key = randomBytes(32);
  const length = (value: Buffer): Buffer => {
    const out = Buffer.alloc(4);
    out.writeUInt32BE(value.length);
    return out;
  };
  return `ssh-ed25519 ${Buffer.concat([length(type), type, length(key), key]).toString('base64')}`;
};

const session = { id: 's-1', parentId: null } as unknown as AgentSession;

describe('an SSH machine an agent asks about is tested again when its last test is old', () => {
  let t: TestServer;
  let machines: MachinesService;
  let ssh: SshMachines;

  const add = async (host: string): Promise<string> => {
    answers.set(host, () => Promise.resolve(passed));
    return ssh.create({
      name: host,
      ownerId: t.local.userId,
      ceiling: 'full',
      host,
      port: 22,
      username: 'root',
      credential: { kind: 'key', privateKey: 'a key the stand-in probe never reads' },
      hostKey: hostKeyLine(),
      folder: '/root/projects',
    });
  };
  const listed = async () => {
    const { visible } = await machinesToolPort(machines, t.local.userId).list(session);
    return new Map(visible.map((view) => [view.name, view]));
  };

  beforeAll(async () => {
    t = await testServer();
    const service = machinesOf(t.built.services);
    if (service?.ssh === null || service?.ssh === undefined) throw new Error('SSH machines are not ready');
    machines = service;
    ssh = service.ssh;
  });
  afterAll(async () => {
    await t.close();
  });

  it('lists a stale machine that answers as connected, and one whose test fails as not, with why', async () => {
    await add('droplet.example');
    await add('gone.example');
    t.advance(PROBE_FRESH_MS + 60_000);
    answers.set('droplet.example', () => Promise.resolve(passed));
    answers.set('gone.example', () => Promise.resolve(failed('auth_failed')));
    probed.length = 0;

    const views = await listed();
    expect(views.get('droplet.example')).toMatchObject({ reachedBy: 'ssh', connected: true });
    expect(views.get('droplet.example')?.notConnectedBecause).toBeUndefined();
    expect(views.get('gone.example')).toMatchObject({
      connected: false,
      notConnectedBecause: PROBE_MESSAGE.auth_failed,
    });
    expect([...probed].sort()).toEqual(['droplet.example', 'gone.example']);

    // Tested just now: the next list answers from those tests and probes nothing.
    probed.length = 0;
    const again = await listed();
    expect(again.get('droplet.example')?.connected).toBe(true);
    expect(again.get('gone.example')).toMatchObject({
      connected: false,
      notConnectedBecause: PROBE_MESSAGE.auth_failed,
    });
    expect(probed).toEqual([]);
  });

  it('answers the last test when the new one does not finish in time', async () => {
    const slowOk = await add('slow.example');
    const slowFailed = await add('slow-failed.example');
    answers.set('slow-failed.example', () => Promise.resolve(failed('unreachable')));
    await ssh.retest(slowFailed);
    t.advance(PROBE_FRESH_MS + 60_000);
    answers.set('slow.example', never);
    answers.set('slow-failed.example', never);

    const ok = await ssh.record(slowOk);
    const bad = await ssh.record(slowFailed);
    if (ok === null || bad === null) throw new Error('the machines were not saved');
    expect(ssh.online(ok)).toBe(false);
    await expect(ssh.reachability(ok, 50)).resolves.toEqual({ online: true, reason: null });
    await expect(ssh.reachability(bad, 50)).resolves.toEqual({ online: false, reason: PROBE_MESSAGE.unreachable });
  });

  it('a session on the machine says it cannot be reached only when a test failed', async () => {
    const up = await add('session-up.example');
    const down = await add('session-down.example');
    t.advance(PROBE_FRESH_MS + 60_000);
    answers.set('session-up.example', () => Promise.resolve(passed));
    answers.set('session-down.example', () => Promise.resolve(failed('unreachable')));
    const on = (machineId: string, name: string) =>
      machineView(t.built.services, { kind: 'machine', machineId, name, folder: '/root/projects' });

    await expect(on(up, 'session-up.example')).resolves.toMatchObject({ state: 'ready', reason: null });
    const unavailable = await on(down, 'session-down.example');
    expect(unavailable?.state).toBe('unavailable');
    expect(unavailable?.reason).toContain(PROBE_MESSAGE.unreachable);
  });

  it('the Machines page keeps a machine whose last test passed online while its stale test is redone', async () => {
    const up = await add('page-up.example');
    const down = await add('page-down.example');
    answers.set('page-down.example', () => Promise.resolve(failed('unreachable')));
    await ssh.retest(down);
    t.advance(PROBE_FRESH_MS + 60_000);
    answers.set('page-up.example', never);
    answers.set('page-down.example', never);
    probed.length = 0;

    const response = await t.request('GET', '/v1/machines', { token: '' });
    expect(response.statusCode, response.body).toBe(200);
    const byId = new Map(response.json<MachinesData>().machines.map((entry) => [entry.id, entry]));
    expect(byId.get(up)).toMatchObject({ online: true, connection: { route: 'ssh' } });
    expect(byId.get(up)?.ssh?.state).toBe('reachable');
    expect(byId.get(down)).toMatchObject({ online: false, connection: null });
    // Both stale tests are redone in the background.
    await vi.waitFor(() => {
      expect(probed).toEqual(expect.arrayContaining(['page-down.example', 'page-up.example']));
    });
  });
});
