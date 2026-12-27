/**
 * The page's own "Change password" (2026-11-19, server/core/lan/page-password.ts): the one write a page signed in
 * by password may make to its door. Through the real controller and gateway, bound to this machine's private address
 * (a request from there is a network peer, exactly as a phone is), over the saved state a restart reads again.
 *
 *  - it needs the signed-in cookie AND the current password; a wrong current password is a 401 that counts toward the
 *    sign-in's lockout (five, then a minute, for the sign-in too);
 *  - the Origin must be this page, and the body JSON;
 *  - the new password follows Settings' rules; it is stored as set in the app, so a served instance's start-up
 *    password does not overwrite it at the next start;
 *  - every OTHER signed-in cookie is signed out, the one that changed it stays in;
 *  - it is logged and audited without the password, and it never opens a page without one;
 *  - the rest of `/v1/lan` stays refused, signed in or not.
 *
 * Negative controls: each refusal is paired with the same request made right (the right origin, the cookie, the
 * current password), which goes through; a gateway not handed the controller's change answers 404 and changes
 * nothing. Run against the code before this change, all twelve cases fail (the gateway answered the route 405, stored
 * nothing, and redirected it over plain HTTP).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLanController, type LanController } from '../../../server/core/lan/controller.ts';
import { createGateway } from '../../../server/core/lan/gateway.ts';
import { lanAddress } from '../../../server/core/lan/network.ts';
import { plainAnswer } from '../../../server/core/lan/tls.ts';
import { hashPassword, verifyPassword } from '../../../server/core/lan/password.ts';
import { fileStateStore, memoryStateStore, type LanStateStore } from '../../../server/core/lan/state.ts';
import { ENGINE_PAGE_PASSWORD_PATH } from '../../../src/api/worker/local-engine.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const LAN = lanAddress();
const lan = LAN === null ? it.skip : it;
const FIRST = 'first-password-1';
const SECOND = 'second-password-2';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

/** A stand-in engine on the loopback that records the paths that reach it. */
async function fakeEngine(): Promise<{ url: string; seen: string[] }> {
  const seen: string[] = [];
  const server: Server = createServer((req: IncomingMessage, res) => {
    seen.push(req.url ?? '');
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  );
  const address = server.address();
  return {
    url: `http://127.0.0.1:${String(typeof address === 'object' && address !== null ? address.port : 0)}`,
    seen,
  };
}

interface Logged {
  readonly object: object;
  readonly message: string;
}

/** One start of the engine: the controller over `store`, on with FIRST unless the store already holds a choice. */
async function startPage(store: LanStateStore, audited: { peer: string }[] = [], logged: Logged[] = []) {
  const engine = await fakeEngine();
  const controller: LanController = createLanController({
    store,
    engineUrl: () => engine.url,
    engineToken: TOKEN,
    appName: 'Acme Code',
    port: 0,
    previewPort: 0,
    bindAddress: LAN ?? '',
    log: {
      warn: (object, message) => {
        logged.push({ object, message });
      },
      info: (object, message) => {
        logged.push({ object, message });
      },
    },
    onPagePasswordChange: (change) => {
      audited.push(change);
      return Promise.resolve();
    },
  });
  cleanups.push(async () => {
    await controller.stop();
  });
  const status = store.load().enabled
    ? await controller.start()
    : await controller.apply({ enabled: true, password: FIRST });
  const base = status.url ?? '';
  return { controller, engine, base, audited, logged };
}

const signIn = async (base: string, password: string): Promise<{ status: number; cookie: string }> => {
  const res = await fetch(`${base}/__lan/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  return { status: res.status, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '' };
};

interface ChangeInit {
  readonly cookie?: string;
  readonly origin?: string | null;
  readonly contentType?: string;
  readonly body?: unknown;
}

/** `POST /__lan/password` as the page's own script sends it, unless `init` says otherwise. */
async function change(base: string, init: ChangeInit): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'content-type': init.contentType ?? 'application/json' };
  if (init.cookie !== undefined) headers['cookie'] = init.cookie;
  const origin = init.origin === undefined ? base : init.origin;
  if (origin !== null) headers['origin'] = origin;
  const res = await fetch(`${base}${ENGINE_PAGE_PASSWORD_PATH}`, {
    method: 'POST',
    headers,
    body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body ?? {}),
  });
  const json = (res.headers.get('content-type') ?? '').includes('application/json');
  return {
    status: res.status,
    body: json ? ((await res.json()) as Record<string, unknown>) : { text: await res.text() },
  };
}

const asked = (current: string, password: string, confirm = password) => ({ current, password, confirm });

const storedIs = async (store: LanStateStore, password: string): Promise<boolean> => {
  const hash = store.load().passwordHash;
  return hash !== null && (await verifyPassword(password, hash));
};

const works = async (base: string, cookie: string): Promise<boolean> =>
  (await fetch(`${base}/v1/settings`, { headers: { cookie } })).status === 200;

describe('the page’s own password change', () => {
  lan('needs the signed-in cookie (control: the same request with it changes the password)', async () => {
    const store = memoryStateStore();
    const { base } = await startPage(store);
    expect(await change(base, { body: asked(FIRST, SECOND) })).toEqual({
      status: 401,
      body: { error: 'signed-out' },
    });
    expect((await change(base, { cookie: 'cuck_lan=forged', body: asked(FIRST, SECOND) })).status).toBe(401);
    expect(await storedIs(store, FIRST)).toBe(true);

    const { cookie } = await signIn(base, FIRST);
    expect(await change(base, { cookie, body: asked(FIRST, SECOND) })).toMatchObject({
      status: 200,
      body: { changed: true },
    });
    expect(await storedIs(store, SECOND)).toBe(true);
  });

  lan('needs the current password; a wrong one is a 401 that counts toward the sign-in lockout', async () => {
    const store = memoryStateStore();
    const { base } = await startPage(store);
    const { cookie } = await signIn(base, FIRST);
    expect(await change(base, { cookie, body: asked('', SECOND) })).toEqual({
      status: 401,
      body: { error: 'wrong-password' },
    });
    for (let i = 0; i < 4; i += 1) {
      expect((await change(base, { cookie, body: asked(`guess-${String(i)}-guess`, SECOND) })).status).toBe(401);
    }
    expect(await storedIs(store, FIRST)).toBe(true);
    // Five wrong: the address is locked out, for this route AND the sign-in, even with the right password.
    expect(await change(base, { cookie, body: asked(FIRST, SECOND) })).toEqual({
      status: 429,
      body: { error: 'locked' },
    });
    expect((await signIn(base, FIRST)).status).toBe(429);
    expect(await storedIs(store, FIRST)).toBe(true);
  });

  lan('a wrong current password counts even when the new one breaks the rules', async () => {
    const { base } = await startPage(memoryStateStore());
    const { cookie } = await signIn(base, FIRST);
    for (let i = 0; i < 5; i += 1) {
      expect(await change(base, { cookie, body: asked(`guess-${String(i)}-guess`, 'short') })).toMatchObject({
        status: 401,
        body: { error: 'wrong-password' },
      });
    }
    expect((await signIn(base, FIRST)).status).toBe(429);
  });

  lan('refuses another origin, no origin, `null` and a form body (control: this page, JSON)', async () => {
    const store = memoryStateStore();
    const { base } = await startPage(store);
    const { cookie } = await signIn(base, FIRST);
    for (const origin of ['http://evil.example', 'null', 'not a url', null]) {
      expect(await change(base, { cookie, origin, body: asked(FIRST, SECOND) }), String(origin)).toEqual({
        status: 403,
        body: { error: 'wrong-origin' },
      });
    }
    expect(
      await change(base, {
        cookie,
        contentType: 'application/x-www-form-urlencoded',
        body: `current=${FIRST}&password=${SECOND}&confirm=${SECOND}`,
      }),
    ).toEqual({ status: 415, body: { error: 'json-required' } });
    expect(await storedIs(store, FIRST)).toBe(true);
    expect((await change(base, { cookie, body: asked(FIRST, SECOND) })).status).toBe(200);
  });

  lan('keeps Settings’ rules for the new password, and stores nothing when they are broken', async () => {
    const store = memoryStateStore();
    const { base } = await startPage(store);
    const { cookie } = await signIn(base, FIRST);
    expect(await change(base, { cookie, body: asked(FIRST, 'short') })).toEqual({
      status: 400,
      body: { error: 'password-length' },
    });
    expect(await change(base, { cookie, body: asked(FIRST, 'x'.repeat(201)) })).toMatchObject({ status: 400 });
    expect(await change(base, { cookie, body: asked(FIRST, SECOND, `${SECOND}!`) })).toEqual({
      status: 400,
      body: { error: 'mismatch' },
    });
    expect(await change(base, { cookie, body: '{"current":1}' })).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await storedIs(store, FIRST)).toBe(true);
    // A right current password with a bad new one is not a wrong guess: no lockout after many.
    for (let i = 0; i < 5; i += 1)
      expect((await change(base, { cookie, body: asked(FIRST, 'short') })).status).toBe(400);
    expect((await signIn(base, FIRST)).status).toBe(204);
  });

  lan('signs out every other browser, keeps the one that changed it, and the new password signs in', async () => {
    const store = memoryStateStore();
    const { base, engine } = await startPage(store);
    const mine = (await signIn(base, FIRST)).cookie;
    const phone = (await signIn(base, FIRST)).cookie;
    const tablet = (await signIn(base, FIRST)).cookie;
    for (const cookie of [mine, phone, tablet]) expect(await works(base, cookie)).toBe(true);

    expect(await change(base, { cookie: mine, body: asked(FIRST, SECOND) })).toEqual({
      status: 200,
      body: { changed: true, signedOut: 2 },
    });
    expect(await works(base, mine)).toBe(true);
    expect(await works(base, phone)).toBe(false);
    expect(await works(base, tablet)).toBe(false);
    expect((await signIn(base, FIRST)).status).toBe(401);
    expect((await signIn(base, SECOND)).status).toBe(204);
    // The engine never saw the change: it is the gateway's.
    expect(engine.seen.some((path) => path.includes('lan'))).toBe(false);
  });

  lan('stores it as set in the app: a restart with a start-up password keeps it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lan-page-password-'));
    cleanups.push(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const file = join(dir, 'lan.json');
    // A served instance: the start-up password seeded the page's.
    const seeded = createLanController({
      store: fileStateStore(file),
      engineUrl: () => null,
      engineToken: TOKEN,
      appName: 'Acme Code',
      port: 0,
    });
    await seeded.apply({ enabled: true, startup: { password: FIRST } });
    await seeded.stop();
    expect(fileStateStore(file).load().passwordSource).toBe('startup');

    const { base, controller } = await startPage(fileStateStore(file));
    const { cookie } = await signIn(base, FIRST);
    expect((await change(base, { cookie, body: asked(FIRST, SECOND) })).status).toBe(200);
    expect(fileStateStore(file).load()).toMatchObject({ enabled: true, passwordSource: 'app' });
    expect(readFileSync(file, 'utf8')).not.toContain(SECOND);
    expect(controller.status()).toMatchObject({ passwordSet: true, passwordSource: 'app', running: true });
    await controller.stop();

    // The container restarts with the same SERVE_PASSWORD: the page's password wins.
    const again = createLanController({
      store: fileStateStore(file),
      engineUrl: () => null,
      engineToken: TOKEN,
      appName: 'Acme Code',
      port: 0,
    });
    expect(await again.apply({ enabled: true, startup: { password: FIRST } })).toMatchObject({ passwordSource: 'app' });
    expect(await storedIs(fileStateStore(file), SECOND)).toBe(true);
  });

  lan('is logged and audited once, without the password', async () => {
    const audited: { peer: string }[] = [];
    const logged: Logged[] = [];
    const { base } = await startPage(memoryStateStore(), audited, logged);
    const { cookie } = await signIn(base, FIRST);
    expect((await change(base, { cookie, body: asked('wrong-guess-1', SECOND) })).status).toBe(401);
    expect(audited).toEqual([]);
    expect((await change(base, { cookie, body: asked(FIRST, SECOND) })).status).toBe(200);
    expect(audited).toEqual([{ peer: LAN }]);
    expect(logged.some((line) => line.message.includes('changed from the page'))).toBe(true);
    const everything = JSON.stringify(logged);
    expect(everything).not.toContain(FIRST);
    expect(everything).not.toContain(SECOND);
  });

  lan('never opens a page without a password: no password, nothing to change', async () => {
    const store = memoryStateStore();
    const engine = await fakeEngine();
    const controller = createLanController({
      store,
      engineUrl: () => engine.url,
      engineToken: TOKEN,
      appName: 'Acme Code',
      port: 0,
      previewPort: 0,
      bindAddress: LAN ?? '',
    });
    cleanups.push(async () => {
      await controller.stop();
    });
    const base = (await controller.apply({ enabled: true, skipPassword: true })).url ?? '';
    expect(await change(base, { body: asked('', SECOND) })).toEqual({ status: 409, body: { error: 'no-password' } });
    expect(store.load().passwordHash).toBeNull();
    // An empty new password is not a way to remove one either.
    const { controller: withOne, base: guarded } = await startPage(memoryStateStore());
    const { cookie } = await signIn(guarded, FIRST);
    expect((await change(guarded, { cookie, body: asked(FIRST, '') })).status).toBe(400);
    expect(withOne.status().passwordSet).toBe(true);
  });

  lan('leaves every other door closed: /v1/lan stays refused, signed in, before and after', async () => {
    const store = memoryStateStore();
    const { base, engine } = await startPage(store);
    const { cookie } = await signIn(base, FIRST);
    const tries = async () => {
      for (const path of ['/v1/lan', '/V1/Lan', '/v1/%6Can', '/v1/lan/password']) {
        for (const method of ['GET', 'PUT', 'POST']) {
          const res = await fetch(`${base}${path}`, {
            method,
            headers: { cookie, origin: base, 'content-type': 'application/json' },
            ...(method === 'GET' ? {} : { body: JSON.stringify({ skipPassword: true, enabled: false }) }),
          });
          expect(res.status, `${method} ${path}`).toBe(403);
        }
      }
    };
    await tries();
    expect((await change(base, { cookie, body: asked(FIRST, SECOND) })).status).toBe(200);
    await tries();
    expect(engine.seen).toEqual([]);
    expect(store.load()).toMatchObject({ enabled: true });
    expect(store.load().passwordHash).not.toBeNull();
  });

  it('is refused over plain HTTP on a TLS port before it is read, like the sign-in', () => {
    expect(plainAnswer('POST', ENGINE_PAGE_PASSWORD_PATH)).toBe('refuse');
    expect(plainAnswer('GET', ENGINE_PAGE_PASSWORD_PATH)).toBe('refuse');
    expect(plainAnswer('GET', '/__lan/elsewhere')).toBe('redirect');
  });

  lan('negative control: a gateway not handed the change answers 404 and changes nothing', async () => {
    const engine = await fakeEngine();
    const hash = await hashPassword(FIRST);
    const gateway = createGateway({
      engineUrl: engine.url,
      engineToken: TOKEN,
      passwordHash: () => hash,
      appName: 'Acme Code',
    });
    cleanups.push(async () => {
      await gateway.close();
    });
    const base = `http://${LAN ?? ''}:${String(await gateway.listen(LAN ?? '', 0))}`;
    const { cookie } = await signIn(base, FIRST);
    expect((await change(base, { cookie, body: asked(FIRST, SECOND) })).status).toBe(404);
    expect(await verifyPassword(FIRST, hash)).toBe(true);
    expect(await works(base, cookie)).toBe(true);
  });
});
