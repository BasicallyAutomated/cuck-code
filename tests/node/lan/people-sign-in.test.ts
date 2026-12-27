/**
 * Every person signs in to the LAN page by their own account (accounts phase 2c; server/core/lan/gateway.ts ›
 * `people`, core/auth/person-accounts.ts), once onboarding has made the admin:
 *  - a second person names themselves by email (any case) and signs in with their own password, and reaches the
 *    engine as themselves, with the sign-in's key (core/http/client-ip.ts › `forwardedSignInOf`);
 *  - an email-less sign-in (the linked desktop window sends only a password) still means the first person, so another
 *    person's password without their email, or under someone else's email, is refused;
 *  - a sign-in counts only while its person is enabled: disabled, their open page stops at its next request and they
 *    cannot sign in again;
 *  - `removeFor` ends one person's sign-ins, rows and cache, and keeps the one it is told to;
 *  - the page's own password change stays the admin's: another person's sign-in is refused there.
 * A real gateway on the machine's LAN address, a stand-in engine and stand-in people, as in ./account-sign-in.test.ts.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminAccount } from '../../../server/core/auth/admin-account.ts';
import { hashPassword } from '../../../server/core/auth/password.ts';
import { forwardedPersonOf, forwardedSignInOf } from '../../../server/core/http/client-ip.ts';
import { createGateway } from '../../../server/core/lan/gateway.ts';
import { lanAddress } from '../../../server/core/lan/network.ts';
import { createLanSessions, memoryLanSessionRows, sessionKey } from '../../../server/core/lan/sessions.ts';
import { PASSWORD_PATH } from '../../../server/core/lan/tls.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const LAN = lanAddress();
const lan = LAN === null ? it.skip : it;

const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const GRACE_ID = '7b1d3c52-6f0e-4c1a-9d0a-2f6b8e1c4a90';
const ADMIN_PASSWORD = 'the admin account password';
const GRACE_PASSWORD = 'grace has her own password';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function listen(server: Server, host: string): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, host, () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });
}

/** A stand-in engine on the loopback that records the headers that reach it. */
async function fakeEngine(): Promise<{ url: string; seen: IncomingMessage['headers'][] }> {
  const seen: IncomingMessage['headers'][] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  const port = await listen(server, '127.0.0.1');
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  );
  return { url: `http://127.0.0.1:${String(port)}`, seen };
}

async function setUp() {
  const engine = await fakeEngine();
  const rows = memoryLanSessionRows();
  const sessions = createLanSessions({ rows });
  const admin: AdminAccount = {
    userId: ADMIN_ID,
    email: 'owner@example.com',
    passwordHash: await hashPassword(ADMIN_PASSWORD),
  };
  const grace: AdminAccount = {
    userId: GRACE_ID,
    email: 'Grace@Example.com',
    passwordHash: await hashPassword(GRACE_PASSWORD),
  };
  /** Who is enabled now (the admin is always). */
  const enabled = new Set([ADMIN_ID, GRACE_ID]);
  const pageChanges: unknown[] = [];
  const gateway = createGateway({
    engineUrl: engine.url,
    engineToken: TOKEN,
    passwordHash: () => null,
    appName: 'Acme Code',
    sessions,
    account: () => Promise.resolve(admin),
    people: {
      byEmail: (email) =>
        Promise.resolve(
          enabled.has(GRACE_ID) && email.trim().toLowerCase() === grace.email.toLowerCase() ? grace : null,
        ),
      enabled: (userId) => Promise.resolve(enabled.has(userId)),
    },
    changePassword: (change) => {
      pageChanges.push(change);
      return Promise.resolve('changed');
    },
  });
  const port = await gateway.listen(LAN ?? '', 0);
  cleanups.push(() => gateway.close());
  return { base: `http://${LAN ?? ''}:${String(port)}`, engine, rows, sessions, enabled, pageChanges };
}

const signIn = (base: string, body: Readonly<Record<string, string>>) =>
  fetch(`${base}/__lan/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const cookieOf = (answer: Response) => (answer.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
const tokenOf = (cookie: string) => cookie.slice('cuck_lan='.length);
const statusWith = async (base: string, cookie: string) =>
  (await fetch(`${base}/v1/settings`, { headers: { cookie } })).status;

describe('the LAN page signs in every person by their own account (accounts phase 2c)', () => {
  lan(
    'a second person signs in by their email with their own password, and reaches the engine as themselves',
    async () => {
      const { base, engine, rows } = await setUp();
      const answer = await signIn(base, { email: ' grace@EXAMPLE.com ', password: GRACE_PASSWORD });
      expect(answer.status).toBe(204);
      const cookie = cookieOf(answer);
      const key = sessionKey(tokenOf(cookie));
      expect((await rows.get(key))?.userId).toBe(GRACE_ID);
      expect(await statusWith(base, cookie)).toBe(200);
      const headers = engine.seen.at(-1) ?? {};
      expect(forwardedPersonOf(headers)).toBe(GRACE_ID);
      expect(forwardedSignInOf(headers)).toBe(key);
    },
  );

  lan('an email-less sign-in is the first person; a password under another email is refused', async () => {
    const { base, engine, rows } = await setUp();
    const desktop = await signIn(base, { password: ADMIN_PASSWORD });
    expect(desktop.status).toBe(204);
    expect((await rows.get(sessionKey(tokenOf(cookieOf(desktop)))))?.userId).toBe(ADMIN_ID);
    expect(await statusWith(base, cookieOf(desktop))).toBe(200);
    expect(forwardedPersonOf(engine.seen.at(-1) ?? {})).toBe(ADMIN_ID);
    // Grace's password names nobody without her email, nor under the admin's; the admin's never opens Grace's.
    expect((await signIn(base, { password: GRACE_PASSWORD })).status).toBe(401);
    expect((await signIn(base, { email: 'owner@example.com', password: GRACE_PASSWORD })).status).toBe(401);
    const wrong = await signIn(base, { email: 'grace@example.com', password: ADMIN_PASSWORD });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: 'That email or password is not right.' });
  });

  lan('a disabled person cannot sign in, and their open sign-in stops counting', async () => {
    const { base, enabled } = await setUp();
    const grace = cookieOf(await signIn(base, { email: 'grace@example.com', password: GRACE_PASSWORD }));
    const admin = cookieOf(await signIn(base, { password: ADMIN_PASSWORD }));
    expect(await statusWith(base, grace)).toBe(200);
    enabled.delete(GRACE_ID);
    expect(await statusWith(base, grace)).toBe(401);
    expect((await signIn(base, { email: 'grace@example.com', password: GRACE_PASSWORD })).status).toBe(401);
    expect(await statusWith(base, admin)).toBe(200);
    // Enabled again, the same sign-in counts again (it was never deleted: the directory deletes it, removeFor below).
    enabled.add(GRACE_ID);
    expect(await statusWith(base, grace)).toBe(200);
  });

  lan("removeFor ends one person's sign-ins, rows and cache, and keeps the one it is told to", async () => {
    const { base, rows, sessions } = await setUp();
    const first = cookieOf(await signIn(base, { email: 'grace@example.com', password: GRACE_PASSWORD }));
    const second = cookieOf(await signIn(base, { email: 'grace@example.com', password: GRACE_PASSWORD }));
    const admin = cookieOf(await signIn(base, { password: ADMIN_PASSWORD }));
    // Each is seen once, so each is in the store's cache.
    for (const cookie of [first, second, admin]) expect(await statusWith(base, cookie)).toBe(200);
    expect(await sessions.removeFor(GRACE_ID, sessionKey(tokenOf(second)))).toBe(1);
    expect(await statusWith(base, first)).toBe(401);
    expect(await rows.get(sessionKey(tokenOf(first)))).toBeNull();
    expect(await statusWith(base, second)).toBe(200);
    expect(await statusWith(base, admin)).toBe(200);
    expect(await sessions.removeFor(GRACE_ID)).toBe(1);
    expect(await statusWith(base, second)).toBe(401);
    expect(await statusWith(base, admin)).toBe(200);
  });

  lan("the page's own password change stays the admin's: another person's sign-in is refused there", async () => {
    const { base, pageChanges } = await setUp();
    const change = (cookie: string, current: string) =>
      fetch(`${base}${PASSWORD_PATH}`, {
        method: 'POST',
        headers: { cookie, origin: base, 'content-type': 'application/json' },
        body: JSON.stringify({ current, password: 'a new password', confirm: 'a new password' }),
      });
    const grace = cookieOf(await signIn(base, { email: 'grace@example.com', password: GRACE_PASSWORD }));
    const refused = await change(grace, GRACE_PASSWORD);
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: 'signed-out' });
    expect(pageChanges).toEqual([]);
    // Control: the admin's own sign-in reaches the change.
    const admin = cookieOf(await signIn(base, { password: ADMIN_PASSWORD }));
    expect((await change(admin, ADMIN_PASSWORD)).status).toBe(200);
    expect(pageChanges).toHaveLength(1);
  });
});
