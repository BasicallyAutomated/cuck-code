/**
 * The proof that the LAN page's sign-ins outlive a restart of the app (2026-11-23: the owner's home server was restarted
 * ~7 times in one day for deploys, and every restart signed out every browser, phone and linked desktop window, which the desktop
 * window then showed as on every panel).
 *
 * A real local-mode engine on a SQLite file, its LAN page bound to this machine's real private IPv4 (so the requests
 * come from a network peer, as a phone's do) over HTTPS, then the SAME data folder booted again as a second engine:
 *  - a sign-in made on the first engine still opens `/v1` and the realtime socket on the second;
 *  - the database holds the token's SHA-256 only, never the token;
 *  - signing out ends it, and it stays ended after a restart;
 *  - a password change from the page keeps that browser and ends the others; one set in the app ends every one;
 *    either way the ended ones stay ended after a restart;
 *  - an expired sign-in is refused and its row deleted, whether the clock passes it while the engine runs or it is
 *    found expired at start (the housekeeping);
 *  - turning the page off ends every sign-in, and so does turning plain HTTP on or off (a sign-in made over plain
 *    HTTP never outlives the switch back to HTTPS);
 *
 * and, on the controller and the store alone:
 *  - the page turning itself off on another network ends every sign-in;
 *  - a start-up reset to the password already stored (SERVE_PASSWORD_RESET=1 kept in a container) is no change, and
 *    signs nobody out;
 *  - a sign-out that starts while a request's row is being read is never undone by that read (the cache).
 *
 * Mutants (server/features/lan/verify-lan-sessions-mutants.sh): the sign-ins kept in memory again, a password set in
 * the app leaving them standing, an expired one accepted, the token stored as is, the page turned off leaving them,
 * another network leaving them, plain HTTP leaving them, a reset re-hashing the same password, a read in flight
 * caching an ended sign-in. All are caught here.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { pinnedFetch } from '../../../packages/cli/src/worker/pin.ts';
import { buildApp, migrationSources, type BuiltApp } from '../../core/app.ts';
import { loadConfig } from '../../core/config.ts';
import { createDb, type DbHandle } from '../../core/db/port.ts';
import { createLanController } from '../../core/lan/controller.ts';
import { listInterfaces, type RawInterfaces } from '../../core/lan/network.ts';
import {
  createLanSessions,
  memoryLanSessionRows,
  sessionKey,
  type LanSessionRow,
  type LanSessionRows,
} from '../../core/lan/sessions.ts';
import { memoryStateStore } from '../../core/lan/state.ts';
import { LOCAL_MODULES } from '../index.ts';
import { lanDb } from './sessions.ts';

const TOKEN = 'e'.repeat(64);
const PASSWORD = 'a-good-password';
const DAY = 86_400_000;

/** This machine's real private IPv4 (a loopback peer is never asked for the password). */
const real = listInterfaces().find((i) => i.private && !i.virtual) ?? listInterfaces().find((i) => i.private) ?? null;

interface Engine {
  readonly built: BuiltApp;
  readonly handle: DbHandle;
  /** The page's address (`https://<address>:<port>`); a change that restarts the page moves its port. */
  readonly page: string;
  /** Requests to the page, through the pin on the certificate it reports. */
  readonly fetch: typeof fetch;
  control(method: 'GET' | 'PUT', body?: Record<string, unknown>): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** The realtime socket through the page: `ready`, or how it was refused. */
function hello(page: string, cookie: string): Promise<string> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${page.replace(/^https/, 'wss')}/v1/realtime`, {
      headers: { cookie },
      rejectUnauthorized: false,
    });
    const done = (text: string) => {
      ws.terminate();
      resolve(text);
    };
    ws.on('open', () => {
      ws.send(JSON.stringify({ kind: 'hello', token: null, cursor: null }));
    });
    ws.on('message', (data: Buffer) => {
      const frame = JSON.parse(data.toString('utf8')) as { kind: string };
      if (frame.kind === 'ready') done('ready');
    });
    ws.on('close', (code) => {
      done(`close ${String(code)}`);
    });
    ws.on('unexpected-response', (_req, res) => {
      done(`refused-upgrade ${String(res.statusCode)}`);
    });
    ws.on('error', () => {
      done('error');
    });
  });
}

describe.skipIf(real === null)('the LAN page keeps its sign-ins across a restart', () => {
  let dir: string;
  let offset = 0;
  let engine: Engine | null = null;

  /** Boots an engine on the one data folder (the database file and lan.json beside it), its page on. */
  async function boot(): Promise<Engine> {
    if (real === null) throw new Error('no private IPv4 on this machine');
    const file = join(dir, 'local.db');
    const handle = createDb({ url: file });
    await handle.migrate(migrationSources(LOCAL_MODULES));
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: `sqlite:${file}`,
      SERVER_SECRET: 'test-secret-test-secret-test-secret',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LLM_FAKE_DELAY_MS: '0',
      LOCAL_TOKEN: TOKEN,
      LAN_BIND: real.address,
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      WORKER_GATEWAY_PORT: '0',
    });
    const built = buildApp({
      config,
      database: handle,
      modules: LOCAL_MODULES,
      now: () => new Date(Date.now() + offset),
    });
    await built.app.ready();
    await built.app.listen({ host: '127.0.0.1', port: 0 });
    let page = '';
    const control = async (method: 'GET' | 'PUT', body?: Record<string, unknown>) => {
      const status = (
        await built.app.inject({
          method,
          url: '/v1/lan',
          remoteAddress: '127.0.0.1',
          headers: { host: 'localhost:1', authorization: `Bearer ${TOKEN}` },
          ...(body === undefined ? {} : { payload: body }),
        })
      ).json<Record<string, unknown>>();
      if (typeof status['url'] === 'string') page = status['url'];
      return status;
    };
    let status = await control('GET');
    for (let i = 0; i < 100 && status['running'] !== true; i++) {
      await sleep(20);
      status = await control('GET');
    }
    return {
      built,
      handle,
      get page() {
        return page;
      },
      fetch: pinnedFetch(String(status['fingerprint'])),
      control,
      async close() {
        await built.app.close();
        await handle.close();
      },
    };
  }

  /** Stops the running engine and boots the same data folder again: a restart of the app. */
  async function restart(): Promise<Engine> {
    await engine?.close();
    engine = await boot();
    return engine;
  }

  const current = (): Engine => {
    if (engine === null) throw new Error('no engine');
    return engine;
  };

  async function signIn(e: Engine = current()): Promise<string> {
    const answer = await e.fetch(`${e.page}/__lan/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    });
    expect(answer.status).toBe(204);
    return (answer.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  /** What `/v1` answers this cookie through the page: 200 signed in, 401 refused. */
  const opens = async (cookie: string, e: Engine = current()): Promise<number> =>
    (await e.fetch(`${e.page}/v1/auth/session`, { headers: { cookie } })).status;

  const rows = (e: Engine = current()) => lanDb(e.handle.db).selectFrom('lan_sessions').selectAll().execute();

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'lan-sessions-'));
    engine = await boot();
    const on = await current().control('PUT', { enabled: true, password: PASSWORD });
    expect(on).toMatchObject({ enabled: true, running: true, passwordSet: true });
    engine = await restart();
  });
  afterAll(async () => {
    await engine?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps a sign-in across a restart, for HTTP and for the realtime socket, storing only its hash', async () => {
    const cookie = await signIn();
    expect(await opens(cookie)).toBe(200);
    const token = cookie.slice('cuck_lan='.length);
    const stored = await rows();
    expect(stored.map((row) => row.token_hash)).toContain(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(stored)).not.toContain(token);

    const second = await restart();
    expect(await opens(cookie, second)).toBe(200);
    expect(await hello(second.page, cookie)).toBe('ready');
    // A cookie nobody signed in with is still refused.
    expect(await opens('cuck_lan=not-a-sign-in', second)).toBe(401);
  });

  it('ends a sign-in on sign-out, and it stays ended after a restart', async () => {
    const cookie = await signIn();
    const out = await current().fetch(`${current().page}/__lan/logout`, { method: 'POST', headers: { cookie } });
    expect(out.status).toBe(204);
    expect(await opens(cookie)).toBe(401);
    expect(await opens(cookie, await restart())).toBe(401);
  });

  it('a password change from the page keeps that browser and ends the others, across a restart', async () => {
    const changer = await signIn();
    const other = await signIn();
    const e = current();
    const change = await e.fetch(`${e.page}/__lan/password`, {
      method: 'POST',
      headers: { cookie: changer, origin: e.page, 'content-type': 'application/json' },
      body: JSON.stringify({ current: PASSWORD, password: 'a-newer-password', confirm: 'a-newer-password' }),
    });
    expect(change.status).toBe(200);
    expect(await opens(changer)).toBe(200);
    expect(await opens(other)).toBe(401);
    const next = await restart();
    expect(await opens(changer, next)).toBe(200);
    expect(await opens(other, next)).toBe(401);
    // Back to the test's password, set in the app: that ends every sign-in, the changer's too.
    await next.control('PUT', { password: PASSWORD });
    expect(await opens(changer, next)).toBe(401);
  });

  it('a password set in the app ends every sign-in, and they stay ended after a restart', async () => {
    const first = await signIn();
    const second = await signIn();
    const set = await current().control('PUT', { password: 'another-good-password' });
    expect(set).toMatchObject({ running: true, passwordSet: true });
    expect(await opens(first)).toBe(401);
    expect(await opens(second)).toBe(401);
    expect(await rows()).toEqual([]);
    const next = await restart();
    expect(await opens(first, next)).toBe(401);
    await next.control('PUT', { password: PASSWORD });
  });

  it('refuses an expired sign-in and deletes its row (while running, and at start)', async () => {
    const cookie = await signIn();
    expect(await opens(cookie)).toBe(200);
    // The clock passes the 30 days while the engine runs.
    offset += 31 * DAY;
    expect(await opens(cookie)).toBe(401);
    const hash = createHash('sha256').update(cookie.slice('cuck_lan='.length)).digest('hex');
    expect((await rows()).map((row) => row.token_hash)).not.toContain(hash);

    // A row found expired at start is deleted by the housekeeping, before anyone asks for it.
    const stale = 'a'.repeat(64);
    const at = Date.now() + offset;
    await lanDb(current().handle.db)
      .insertInto('lan_sessions')
      .values({
        token_hash: stale,
        created_at: new Date(at - 40 * DAY),
        last_used_at: new Date(at - 35 * DAY),
        expires_at: new Date(at - 10 * DAY),
      })
      .execute();
    const next = await restart();
    expect((await rows(next)).map((row) => row.token_hash)).not.toContain(stale);
    // A fresh one made now still opens.
    expect(await opens(await signIn(next), next)).toBe(200);
  });

  it('turning the page off ends every sign-in, and they stay ended when it is turned on again', async () => {
    const cookie = await signIn();
    expect(await opens(cookie)).toBe(200);
    expect(await current().control('PUT', { enabled: false })).toMatchObject({ enabled: false, running: false });
    expect(await rows()).toEqual([]);
    expect(await current().control('PUT', { enabled: true })).toMatchObject({ enabled: true, running: true });
    expect(await opens(cookie)).toBe(401);
  });

  it('turning plain HTTP on or off ends every sign-in: one made in clear never outlives the switch back', async () => {
    const before = await signIn();
    expect(await current().control('PUT', { plainHttp: true })).toMatchObject({ running: true, tls: false });
    expect(await rows()).toEqual([]);
    // A sign-in made over plain HTTP (its token crossed the network in clear).
    const answer = await fetch(`${current().page}/__lan/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    });
    expect(answer.status).toBe(204);
    const clear = (answer.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect((await fetch(`${current().page}/v1/auth/session`, { headers: { cookie: clear } })).status).toBe(200);
    expect(await current().control('PUT', { plainHttp: false })).toMatchObject({ running: true, tls: true });
    expect(await rows()).toEqual([]);
    expect(await opens(clear)).toBe(401);
    expect(await opens(before)).toBe(401);
    // A sign-in made over HTTPS now works as before.
    expect(await opens(await signIn())).toBe(200);
  });
});

describe.skipIf(real === null)('the controller ends the sign-ins when it should, and only then', () => {
  /** The machine's interfaces as the controller sees them: the real address, on a network the test can move. */
  const interfacesOn = (netmask: { value: string }) => (): RawInterfaces => ({
    eth7: [
      {
        family: 'IPv4',
        internal: false,
        address: real?.address ?? '',
        netmask: netmask.value,
        mac: '3c:7c:3f:12:34:56',
        cidr: null,
      },
    ],
  });

  it('the page turning itself off on another network ends every sign-in', async () => {
    const sessions = createLanSessions({ rows: memoryLanSessionRows() });
    const netmask = { value: '255.255.255.0' };
    const c = createLanController({
      store: memoryStateStore(),
      engineUrl: () => 'http://127.0.0.1:1',
      engineToken: TOKEN,
      appName: 'Acme Code',
      port: 0,
      interfaces: interfacesOn(netmask),
      checkEveryMs: 3_600_000,
      sessions,
    });
    try {
      expect(await c.apply({ enabled: true, password: PASSWORD })).toMatchObject({ running: true });
      const token = await sessions.create();
      expect(await sessions.find(token)).toBe(sessionKey(token));
      // The same interface name, on another network (a laptop on another Wi-Fi).
      netmask.value = '255.255.0.0';
      expect(await c.check()).toMatchObject({ enabled: false, running: false, problem: 'network-changed' });
      expect(await sessions.find(token)).toBeNull();
    } finally {
      await c.stop();
    }
  });

  it('a start-up reset to the password already stored is no change, and signs nobody out', async () => {
    const sessions = createLanSessions({ rows: memoryLanSessionRows() });
    const store = memoryStateStore();
    const start = () =>
      createLanController({
        store,
        engineUrl: () => 'http://127.0.0.1:1',
        engineToken: TOKEN,
        appName: 'Acme Code',
        port: 0,
        bindAddress: real?.address ?? '',
        sessions,
      });
    const first = start();
    await first.apply({ enabled: true, startup: { password: PASSWORD, reset: true } });
    await first.stop();
    const hash = store.load().passwordHash;
    const token = await sessions.create();
    // The next start of the same container: SERVE_PASSWORD_RESET=1 still set, the same SERVE_PASSWORD.
    const second = start();
    try {
      expect(await second.apply({ enabled: true, startup: { password: PASSWORD, reset: true } })).toMatchObject({
        running: true,
        passwordSource: 'startup',
      });
      expect(store.load().passwordHash).toBe(hash);
      expect(await sessions.find(token)).toBe(sessionKey(token));
      // A reset to ANOTHER password still ends them.
      await second.apply({ startup: { password: 'a-different-password', reset: true } });
      expect(await sessions.find(token)).toBeNull();
    } finally {
      await second.stop();
    }
  });
});

describe('a sign-out is never undone by a read in flight', () => {
  /** Rows whose reads wait until the test lets them go: a sign-out runs while one is in flight. */
  function slowRows(): { rows: LanSessionRows; release: () => void } {
    const inner = memoryLanSessionRows();
    let gate: (() => void) | null = null;
    const waiting = new Promise<void>((resolve) => {
      gate = resolve;
    });
    let slow = false;
    return {
      rows: {
        ...inner,
        async get(hash): Promise<LanSessionRow | null> {
          const row = await inner.get(hash);
          if (slow) await waiting;
          return row;
        },
        insert: (row) => {
          slow = true;
          return inner.insert(row);
        },
      },
      release: () => {
        gate?.();
      },
    };
  }

  it('signing everyone out while a request reads its row leaves that sign-in ended, also for later requests', async () => {
    const { rows, release } = slowRows();
    const sessions = createLanSessions({ rows });
    const stolen = await sessions.create();
    // A fresh store over the same rows has nothing cached: the stolen cookie's next request reads the row.
    const fresh = createLanSessions({ rows });
    const inFlight = fresh.find(stolen);
    await Promise.resolve();
    // The owner changes the password: every sign-in ends while that read is still in flight.
    expect(await fresh.removeAll()).toBe(1);
    release();
    expect(await inFlight).toBeNull();
    expect(await fresh.find(stolen)).toBeNull();
  });

  it('signing one out while its row is read leaves it ended', async () => {
    const { rows, release } = slowRows();
    const sessions = createLanSessions({ rows });
    const token = await sessions.create();
    const fresh = createLanSessions({ rows });
    const inFlight = fresh.find(token);
    await Promise.resolve();
    const out = fresh.remove(token);
    release();
    await out;
    expect(await inFlight).toBeNull();
    expect(await fresh.find(token)).toBeNull();
  });

  it('a sign-out of OTHERS does not refuse the sign-in it keeps', async () => {
    const { rows, release } = slowRows();
    const sessions = createLanSessions({ rows });
    const kept = await sessions.create();
    const other = await sessions.create();
    const fresh = createLanSessions({ rows });
    const inFlight = fresh.find(kept);
    await Promise.resolve();
    const out = fresh.removeAll(sessionKey(kept));
    release();
    expect(await out).toBe(1);
    expect(await inFlight).toBe(sessionKey(kept));
    expect(await fresh.find(other)).toBeNull();
  });
});
