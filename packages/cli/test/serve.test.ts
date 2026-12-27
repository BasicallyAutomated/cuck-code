/**
 * L.16's proof: `cuck serve` on a real app folder, with the real engine (`buildApp(LOCAL_MODULES)` on its SQLite
 * file), the real LAN page on this machine's real private IPv4 (so the requests below come from a network peer, as a
 * phone's do), the real worker gateway and a real `cuck worker` dialling it.
 *
 *  1. `cuck serve --lan --interface <card> --no-password` boots the engine with no window; the web UI is served on
 *     the chosen interface (marked as served by the engine) and the output says the page has no password, loudly.
 *  2. No password: a control change from the LAN page (a pairing code) works without a cookie and the answer carries
 *     the `no-password` warning (header and body); the `pair` and `status` subcommands print it too.
 *  3. The subcommands change the running engine: `pair` makes a code a real worker pairs with through the gateway
 *     (and `machines` lists it); `ceiling` raises it, a lease starts, `ceiling sandbox` lowers it and the lease
 *     ends; `accept-workers off` refuses a connect (`not_accepting`) and `on` lets the worker back.
 *  4. `password` (on stdin) sets a password: the page now needs the LAN cookie, and a control change from the LAN
 *     without it is REFUSED (the negative control); with the cookie it works, with no warning.
 *  5. A second `cuck serve` (a real process) attaches to the running engine instead of booting one, and exits 0.
 *  6. With no engine running, a subcommand says so (exit 1) and boots nothing.
 *
 * Mutant: the warning dropped. The same `pair` on an engine whose control answers lose `no-password` (seam
 * `dropWarnings`) no longer prints it, which is exactly what check 2 looks for, so check 2 would fail on it.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listInterfaces } from '../../../server/core/lan/network.ts';
import { defineModule } from '../../../server/core/module.ts';
import { LOCAL_USER_ID } from '../../../server/features/auth/local.ts';
import { until, workerReport } from '../../../server/features/machines/fixture.ts';
import { machinesOf } from '../../../server/features/machines/module.ts';
import type { MachineEntry, MachinePairingCode, WorkerGateway } from '../../../src/api/contract/machines.ts';
import { memoryJournal, WorkerSide } from '../../tool-host/src/wire/worker.ts';
import { envName } from '../src/brand.ts';
import { reachEngine } from '../src/commands/serve/control.ts';
import { serveMain } from '../src/commands/serve/index.ts';
import type { MainIo } from '../src/main.ts';
import { hostFactory } from '../src/worker/command.ts';
import { connectUrl, dial } from '../src/worker/connection.ts';
import { newIdentity, type Identity } from '../src/worker/identity.ts';
import { pinnedFetch } from '../src/worker/pin.ts';
import { normalizePin } from '../src/worker/pin.ts';

const CLI = path.join(import.meta.dirname, '..', 'src', 'cli.ts');
const real = listInterfaces().find((i) => i.private && !i.virtual) ?? listInterfaces().find((i) => i.private) ?? null;

const temps: string[] = [];
const sides: WorkerSide[] = [];
afterAll(async () => {
  for (const side of sides) await side.close();
  for (const dir of temps) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

interface Captured {
  readonly io: MainIo;
  out(): string;
  err(): string;
}
function capture(env: Record<string, string | undefined>, stdin = '', signal?: AbortSignal): Captured {
  let out = '';
  let err = '';
  const io: MainIo = {
    env,
    cwd: process.cwd(),
    stdin: Readable.from(stdin === '' ? [] : [stdin]),
    stdout: {
      write: (text: string) => {
        out += text;
        return true;
      },
    },
    stderr: {
      write: (text: string) => {
        err += text;
        return true;
      },
    },
    ...(signal === undefined ? {} : { signal }),
  };
  return { io, out: () => out, err: () => err };
}

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

describe.skipIf(real === null)('cuck serve (L.16)', () => {
  let home: string;
  let appDir: string;
  let webRoot: string;
  let workRoot: string;
  let env: Record<string, string | undefined>;
  const stop = new AbortController();
  let serving: Promise<number> | undefined;
  let serveOut: Captured;
  let page = '';
  /** The LAN page is HTTPS with the app's pinned certificate (L.17): every request to it checks that fingerprint. */
  let pageFetch: typeof fetch = () => Promise.reject(new Error('the page is not up yet'));
  let token = '';
  let engineUrl = '';

  const warningProof = (text: string): boolean => text.includes('WARNING') && text.includes('no password');

  async function lanPost(route: string, headers: Record<string, string> = {}) {
    const response = await pageFetch(`${page}${route}`, { method: 'POST', headers, redirect: 'manual' });
    const text = await response.text();
    return { status: response.status, warning: response.headers.get('x-cuck-warning'), body: text };
  }
  const sub = async (args: string[], stdin = '') => {
    const c = capture(env, stdin);
    const code = await serveMain(args, c.io);
    return { code, out: c.out(), err: c.err() };
  };
  const engineGet = async <T>(route: string): Promise<T> =>
    (await (await fetch(`${engineUrl}${route}`, { headers: bearer(token) })).json()) as T;

  beforeAll(async () => {
    if (real === null) return;
    home = await mkdtemp(path.join(os.tmpdir(), 'serve-'));
    temps.push(home);
    appDir = path.join(home, 'app');
    webRoot = path.join(home, 'web');
    workRoot = path.join(home, 'work');
    await mkdir(webRoot);
    await mkdir(workRoot);
    await writeFile(
      path.join(webRoot, 'index.html'),
      '<!doctype html><html><head><title>App</title></head><body></body></html>',
    );
    env = {
      PATH: process.env['PATH'],
      HOME: home,
      [envName('APP_DIR')]: appDir,
      [envName('CONFIG_DIR')]: path.join(home, 'config'),
      [envName('STATE_DIR')]: path.join(home, 'state'),
      LOCAL_VAULT_STORE: 'file',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      WORKER_GATEWAY_PORT: '0',
      NO_COLOR: '1',
    };
    // A stand-in route that starts a lease (the app's own sessions do that through the same service).
    const leaseRoute = defineModule({
      id: 'serve-proof-lease',
      http(app, services) {
        app.post('/v1/proof/lease/:machineId', async (request, reply) => {
          if (request.headers.authorization !== `Bearer ${services.config.LOCAL_TOKEN ?? ''}`) {
            return reply.code(401).send({ error: 'unauthorized' });
          }
          const machines = machinesOf(services);
          if (machines === undefined) return reply.code(503).send({ error: 'not-ready' });
          await machines.startLease(
            { userId: LOCAL_USER_ID, serverAdmin: false },
            {
              machineId: (request.params as { machineId: string }).machineId,
              level: 'direct',
              purpose: 'cuck serve proof',
              root: workRoot,
              mode: 'acceptEdits',
              onPermission: () => Promise.resolve('allow_once'),
            },
          );
          return reply.send({ ok: true });
        });
      },
    });
    serveOut = capture(env, '', stop.signal);
    serving = serveMain(['--lan', '--interface', real.name, '--no-password', '--web-root', webRoot], serveOut.io, {
      extraModules: [leaseRoute],
    });
    await until(() => serveOut.out().includes('is on the network at'), 'the page to come up', 60_000);
    const reached = await reachEngine(env);
    token = reached.attach.token;
    engineUrl = reached.url;
    const lan = await engineGet<{ url: string; fingerprint: string }>('/v1/lan');
    page = lan.url;
    pageFetch = pinnedFetch(lan.fingerprint);
  }, 90_000);

  afterAll(async () => {
    stop.abort();
    await serving?.catch(() => undefined);
  });

  it('1: the engine runs with no window and serves the web UI on the chosen interface, with the warning', async () => {
    expect(page).toContain(real?.address ?? '?');
    const html = await pageFetch(`${page}/`, { headers: { accept: 'text/html' } });
    expect(html.status).toBe(200);
    expect(await html.text()).toContain('cuck-served-by-engine');
    expect(serveOut.out()).toContain(`It serves on ${real?.name ?? '?'}`);
    expect(warningProof(serveOut.out())).toBe(true);
  });

  it('2: with no password a control change from the LAN page works and answers the warning; the subcommands print it', async () => {
    const made = await lanPost('/v1/machines/pairing-codes');
    expect(made.status).toBe(200);
    expect(made.warning).toBe('no-password');
    expect((JSON.parse(made.body) as MachinePairingCode).warnings).toEqual(['no-password']);

    const pair = await sub(['pair']);
    expect(pair.code).toBe(0);
    expect(pair.out).toMatch(/Pairing code: \S+/);
    expect(warningProof(pair.err)).toBe(true);
    const status = await sub(['status']);
    expect(status.code).toBe(0);
    expect(status.out).toContain('Machines: 0 paired');
    expect(warningProof(status.out)).toBe(true);
  });

  it('mutant: a dropped warning is seen (the same pair, silenced, no longer passes check 2)', async () => {
    const c = capture(env);
    expect(await serveMain(['pair'], c.io, { dropWarnings: true })).toBe(0);
    expect(c.out()).toMatch(/Pairing code: \S+/);
    expect(warningProof(c.err())).toBe(false);
  });

  it('3: the subcommands change the running engine: pair, machines, ceiling and its leases, accept-workers', async () => {
    const gateway = await engineGet<WorkerGateway>('/v1/worker-gateway');
    expect(gateway.running).toBe(true);
    const hub = gateway.url ?? '';
    const pin = normalizePin(gateway.fingerprint ?? '') ?? 'none';
    const pair = await sub(['pair', '--json']);
    const code = (JSON.parse(pair.out) as MachinePairingCode).code;

    const identity = await newIdentity(hub);
    const report = workerReport();
    const paired = await dial({ url: connectUrl(hub), identity, report, pairingCode: code, pin });
    paired.socket.close();
    const live: Identity = {
      stored: { ...identity.stored, machineId: paired.machineId, pin },
      sign: (payload) => identity.sign(payload),
    };
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: hostFactory([workRoot], false, process.env, null),
    });
    sides.push(side);
    // Port 0: the gateway comes back on another port after Accept workers is turned off and on.
    const connect = async (url = hub) => {
      const { socket } = await dial({ url: connectUrl(url), identity: live, report, pin });
      side.attach(socket);
    };
    await connect();
    const listed = async () =>
      (JSON.parse((await sub(['machines', '--json'])).out) as { machines: MachineEntry[] }).machines;
    await until(async () => (await listed()).some((m) => m.online), 'the worker online', 10_000);
    const row = (await listed())[0];
    if (row === undefined) throw new Error('no machine listed');
    expect((await sub(['machines'])).out).toContain(row.id);

    // Raise the ceiling, lease the machine at Direct, then lower the ceiling: the lease ends.
    expect((await sub(['ceiling', row.name, 'direct'])).code).toBe(0);
    const leased = await fetch(`${engineUrl}/v1/proof/lease/${row.id}`, { method: 'POST', headers: bearer(token) });
    expect(leased.status).toBe(200);
    expect((await listed())[0]?.leases.length).toBe(1);
    const lowered = await sub(['ceiling', row.id, 'sandbox']);
    expect(lowered.code).toBe(0);
    expect(lowered.out).toContain('1 lease(s) above it ended');
    expect((await listed())[0]?.leases.length).toBe(0);
    await expect(sub(['ceiling', row.id, 'bogus'])).rejects.toMatchObject({ code: 2 });

    // Accept workers off drops the worker and refuses a connect; on lets it back.
    expect((await sub(['accept-workers', 'off'])).code).toBe(0);
    await expect(dial({ url: connectUrl(engineUrl), identity: live, report })).rejects.toMatchObject({
      reason: 'not_accepting',
    });
    expect((await sub(['status'])).out).toContain('Workers: not accepted');
    expect((await sub(['accept-workers', 'on'])).code).toBe(0);
    const again = await engineGet<WorkerGateway>('/v1/worker-gateway');
    expect(again).toMatchObject({ acceptWorkers: true, running: true, fingerprint: gateway.fingerprint });
    await connect(again.url ?? '');
    await until(async () => (await listed()).some((m) => m.online), 'the worker back online', 10_000);
  }, 60_000);

  it('4: with a password the LAN control needs the cookie (negative control: refused without it)', async () => {
    const set = await sub(['password'], 'a-good-password\n');
    expect(set.code).toBe(0);
    expect(set.out).toContain('password was changed');
    // The page restarts with its new password (on a new port: the proof's port is 0).
    page = (await engineGet<{ url: string }>('/v1/lan')).url;
    // Without the cookie: the page refuses, the control change included.
    const refused = await lanPost('/v1/machines/pairing-codes');
    expect(refused.status).toBe(401);
    expect(refused.body).toContain('password-required');
    expect((await pageFetch(`${page}/`, { headers: { accept: 'text/html' } })).status).toBe(401);
    // With it: it works, and the answer carries no warning (a password is set).
    const login = await pageFetch(`${page}/__lan/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'a-good-password' }),
    });
    expect(login.status).toBe(204);
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const made = await lanPost('/v1/machines/pairing-codes', { cookie });
    expect(made.status).toBe(200);
    expect(made.warning).toBeNull();
    // The subcommands (this machine, the launch token) print no warning either.
    expect((await sub(['pair'])).err).not.toContain('WARNING');
  });

  it('5: a second `cuck serve` attaches to the running engine instead of booting one', async () => {
    const child = spawn(process.execPath, [CLI, 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
    expect(code).toBe(0);
    expect(out).toContain('already runs');
    const attach = JSON.parse(await readFile(path.join(appDir, 'engine.attach.json'), 'utf8')) as { pid: number };
    expect(attach.pid).toBe(process.pid);
    expect(out).toContain(`pid ${String(attach.pid)}`);
  }, 60_000);

  it('6: with no engine running a subcommand says so (exit 1) and boots nothing', async () => {
    const empty = await mkdtemp(path.join(os.tmpdir(), 'serve-empty-'));
    temps.push(empty);
    const c = capture({ ...env, [envName('APP_DIR')]: path.join(empty, 'app') });
    await expect(serveMain(['status'], c.io)).rejects.toMatchObject({
      code: 1,
      message: expect.stringContaining('No ') as unknown,
    });
    await expect(readFile(path.join(empty, 'app', 'engine.attach.json'))).rejects.toThrow();
  });
});
