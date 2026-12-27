/**
 * Once first-run onboarding is done, every way of setting the LAN page's password sets the admin account's instead
 * (accounts plan, phase 1c; server/core/lan/controller.ts › `setAccountPassword`), and the browser that onboarded
 * stays signed in (gateway.ts › `adoptOnboarder`):
 *  - onboarding from a LAN browser: its sign-in becomes the account's before the answer reaches it; every other
 *    sign-in made with the shared password ends;
 *  - the page's own change checks and sets the account's password, keeps this browser in, ends the others;
 *  - the app's Settings (the admin's reset from the desktop) sets it and signs every browser out; "no password" is
 *    refused, and turning the page on needs no page password;
 *  - start-up: a seed never touches the account; only a reset with a password (`--reset-password`) sets it.
 * A real controller and gateway on the machine's LAN address, a stand-in engine and a stand-in account.
 */
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminAccount } from '../../../server/core/auth/admin-account.ts';
import { hashPassword, verifyPassword } from '../../../server/core/auth/password.ts';
import { createLanController, type LanController } from '../../../server/core/lan/controller.ts';
import { lanAddress } from '../../../server/core/lan/network.ts';
import { createLanSessions, memoryLanSessionRows, sessionKey } from '../../../server/core/lan/sessions.ts';
import { memoryStateStore } from '../../../server/core/lan/state.ts';
import { PASSWORD_PATH } from '../../../server/core/lan/tls.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const LAN = lanAddress();
const lan = LAN === null ? it.skip : it;
const PAGE_PASSWORD = 'the-old-page-password';
const ADMIN_PASSWORD = 'the admin account password';
const USER_ID = '00000000-0000-4000-8000-000000000001';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });
}

/** A stand-in engine: 200 to everything; an onboarding POST first runs `onboard` (the engine making the admin). */
async function fakeEngine(onboard: () => Promise<void>): Promise<string> {
  const server = createServer((req, res) => {
    const answer = () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };
    if (req.method === 'POST' && req.url === '/v1/auth/onboarding') void onboard().then(answer);
    else answer();
  });
  const port = await listen(server);
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  );
  return `http://127.0.0.1:${String(port)}`;
}

/** The page, with the account made already (`onboarded`) or once a browser onboards through it. */
async function setUp(options: { readonly onboarded: boolean }) {
  let account: AdminAccount | null = null;
  const makeAdmin = async () => {
    account = { userId: USER_ID, email: 'owner@example.com', passwordHash: await hashPassword(ADMIN_PASSWORD) };
  };
  if (options.onboarded) await makeAdmin();
  const engineUrl = await fakeEngine(makeAdmin);
  const rows = memoryLanSessionRows();
  const logged: string[] = [];
  const controller: LanController = createLanController({
    store: memoryStateStore(),
    engineUrl: () => engineUrl,
    engineToken: TOKEN,
    appName: 'Acme Code',
    port: 0,
    previewPort: 0,
    bindAddress: LAN ?? '',
    sessions: createLanSessions({ rows }),
    account: Object.assign(() => Promise.resolve(account), { forget: () => undefined }),
    setAccountPassword: async (password) => {
      if (account === null) throw new Error('no account');
      account = { ...account, passwordHash: await hashPassword(password) };
    },
    log: {
      warn: (_object, message) => {
        logged.push(message);
      },
      info: (_object, message) => {
        logged.push(message);
      },
    },
  });
  cleanups.push(async () => {
    await controller.stop();
  });
  const status = await controller.apply(
    options.onboarded ? { enabled: true } : { enabled: true, password: PAGE_PASSWORD },
  );
  return {
    controller,
    rows,
    logged,
    base: status.url ?? '',
    accountPasswordIs: async (password: string) =>
      account !== null && (await verifyPassword(password, account.passwordHash)),
  };
}

const signIn = async (base: string, password: string) => {
  const res = await fetch(`${base}/__lan/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  return { status: res.status, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '' };
};
const works = async (base: string, cookie: string) =>
  (await fetch(`${base}/v1/settings`, { headers: { cookie } })).status === 200;

describe('the LAN page’s passwords once the admin account exists', () => {
  lan('keeps the browser that onboarded signed in, as the account, and ends the other shared sign-ins', async () => {
    const { base, rows } = await setUp({ onboarded: false });
    const mine = await signIn(base, PAGE_PASSWORD);
    const other = await signIn(base, PAGE_PASSWORD);
    expect([mine.status, other.status]).toEqual([204, 204]);
    const done = await fetch(`${base}/v1/auth/onboarding`, {
      method: 'POST',
      headers: { cookie: mine.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'Ada', email: 'owner@example.com', password: ADMIN_PASSWORD }),
    });
    expect(done.status).toBe(200);
    expect(await works(base, mine.cookie)).toBe(true);
    expect((await rows.get(sessionKey(mine.cookie.slice('cuck_lan='.length))))?.userId).toBe(USER_ID);
    expect(await works(base, other.cookie)).toBe(false);
    expect((await signIn(base, PAGE_PASSWORD)).status).toBe(401);
    expect((await signIn(base, ADMIN_PASSWORD)).status).toBe(204);
  });

  lan('the page’s own change sets the account’s password and keeps only this browser in', async () => {
    const { base, accountPasswordIs } = await setUp({ onboarded: true });
    const mine = await signIn(base, ADMIN_PASSWORD);
    const other = await signIn(base, ADMIN_PASSWORD);
    const change = (current: string, password: string) =>
      fetch(`${base}${PASSWORD_PATH}`, {
        method: 'POST',
        headers: { cookie: mine.cookie, origin: base, 'content-type': 'application/json' },
        body: JSON.stringify({ current, password, confirm: password }),
      });
    expect((await change('not the password', 'a brand new password')).status).toBe(401);
    expect(await accountPasswordIs(ADMIN_PASSWORD)).toBe(true);
    const changed = await change(ADMIN_PASSWORD, 'a brand new password');
    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual({ changed: true, signedOut: 1 });
    expect(await accountPasswordIs('a brand new password')).toBe(true);
    expect(await works(base, mine.cookie)).toBe(true);
    expect(await works(base, other.cookie)).toBe(false);
    expect((await signIn(base, ADMIN_PASSWORD)).status).toBe(401);
    expect((await signIn(base, 'a brand new password')).status).toBe(204);
  });

  lan('the app’s Settings reset the account’s password, sign everyone out, and never open the page', async () => {
    const { base, controller, accountPasswordIs } = await setUp({ onboarded: true });
    // By account the page always has its password: never the "open to everyone" warning (plain HTTP here: no TLS).
    expect(controller.status()).toMatchObject({ passwordSet: true, warnings: ['plain-http'] });
    const browser = await signIn(base, ADMIN_PASSWORD);
    const status = await controller.apply({ password: 'reset from the desktop' });
    expect(status).toMatchObject({ running: true, passwordSet: true });
    expect(await accountPasswordIs('reset from the desktop')).toBe(true);
    expect(await works(base, browser.cookie)).toBe(false);
    await expect(controller.apply({ skipPassword: true })).rejects.toMatchObject({ code: 'conflict' });
    expect((await fetch(`${base}/v1/settings`)).status).toBe(401);
  });

  lan('start-up: a seed leaves the account alone; only a reset with a password sets it', async () => {
    const { controller, accountPasswordIs, logged } = await setUp({ onboarded: true });
    await controller.apply({ startup: { password: 'a start-up password' } });
    expect(await accountPasswordIs(ADMIN_PASSWORD)).toBe(true);
    await controller.apply({ startup: { none: true, reset: true } });
    expect(await accountPasswordIs(ADMIN_PASSWORD)).toBe(true);
    await controller.apply({ startup: { password: 'the reset password', reset: true } });
    expect(await accountPasswordIs('the reset password')).toBe(true);
    expect(logged).toContain('the admin account password was reset to the start-up password');
    expect(logged.join('\n')).not.toContain('the reset password');
  });
});
