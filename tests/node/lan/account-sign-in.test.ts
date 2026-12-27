/**
 * The LAN page signs in by account once first-run onboarding is done (accounts plan, phase 1c;
 * server/core/lan/gateway.ts › `account`). Before onboarding the page keeps its shared password, untouched (the other
 * tests in this folder). After it:
 *  - the page is never open, and its sign-in form asks for an email and a password;
 *  - the account's password (argon2id) signs in; the email, when given, must be the account's; a sign-in remembers
 *    whose it is;
 *  - the old shared password no longer opens it, and a sign-in made with it no longer counts;
 *  - a wrong password counts toward the per-address lockout, as before;
 *  - whatever the browser sends as `x-cuck-*` never reaches the engine.
 * A real gateway on the machine's LAN address and a stand-in engine, as in ./lan.test.ts.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminAccount } from '../../../server/core/auth/admin-account.ts';
import { hashPassword as hashAccountPassword } from '../../../server/core/auth/password.ts';
import { createGateway } from '../../../server/core/lan/gateway.ts';
import { lanAddress } from '../../../server/core/lan/network.ts';
import { hashPassword as hashPagePassword } from '../../../server/core/lan/password.ts';
import { createLanSessions, memoryLanSessionRows, sessionKey } from '../../../server/core/lan/sessions.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const LAN = lanAddress();
const lan = LAN === null ? it.skip : it;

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

const PAGE_PASSWORD = 'the-old-page-password';
const ACCOUNT_PASSWORD = 'the admin account password';

async function setUp(options: { readonly account: boolean }) {
  const engine = await fakeEngine();
  const rows = memoryLanSessionRows();
  const sessions = createLanSessions({ rows });
  const admin: AdminAccount = {
    userId: '00000000-0000-4000-8000-000000000001',
    email: 'Owner@Example.com',
    passwordHash: await hashAccountPassword(ACCOUNT_PASSWORD),
  };
  let account: AdminAccount | null = options.account ? admin : null;
  const pageHash = await hashPagePassword(PAGE_PASSWORD);
  const gateway = createGateway({
    engineUrl: engine.url,
    engineToken: TOKEN,
    passwordHash: () => pageHash,
    appName: 'Acme Code',
    sessions,
    account: () => Promise.resolve(account),
  });
  const port = await gateway.listen(LAN ?? '', 0);
  cleanups.push(() => gateway.close());
  return {
    base: `http://${LAN ?? ''}:${String(port)}`,
    engine,
    rows,
    admin,
    onboard: () => {
      account = admin;
    },
  };
}

const signIn = (base: string, body: Readonly<Record<string, string>>) =>
  fetch(`${base}/__lan/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const cookieOf = (answer: Response) => (answer.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

describe('the LAN page by account (after onboarding)', () => {
  lan('is never open, and its form asks for an email and a password', async () => {
    const { base, engine } = await setUp({ account: true });
    const refused = await fetch(`${base}/v1/settings`);
    expect(refused.status).toBe(401);
    const page = await fetch(base, { headers: { accept: 'text/html' } });
    expect(page.status).toBe(401);
    const html = await page.text();
    expect(html).toContain('type="email"');
    expect(html).toContain('type="password"');
    expect(html).toContain('Sign in with your Acme Code account.');
    expect(engine.seen).toHaveLength(0);
  });

  lan('signs in with the account password, by email or without one, and remembers whose it is', async () => {
    const { base, engine, rows, admin } = await setUp({ account: true });
    const byEmail = await signIn(base, { email: ' owner@example.COM ', password: ACCOUNT_PASSWORD });
    expect(byEmail.status).toBe(204);
    const cookie = cookieOf(byEmail);
    const token = cookie.slice('cuck_lan='.length);
    expect((await rows.get(sessionKey(token)))?.userId).toBe(admin.userId);
    expect((await fetch(`${base}/v1/settings`, { headers: { cookie } })).status).toBe(200);
    expect(engine.seen).toHaveLength(1);
    // Phase 1 has one account: the desktop window linked to this server sends only the password.
    expect((await signIn(base, { password: ACCOUNT_PASSWORD })).status).toBe(204);
  });

  lan('refuses a wrong password, another email, and the old page password', async () => {
    const { base } = await setUp({ account: true });
    const wrong = await signIn(base, { email: 'owner@example.com', password: 'not the password' });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: 'That email or password is not right.' });
    expect((await signIn(base, { email: 'someone@else.com', password: ACCOUNT_PASSWORD })).status).toBe(401);
    expect((await signIn(base, { password: PAGE_PASSWORD })).status).toBe(401);
    // Five wrong tries lock the address for a minute, the right password included.
    expect((await signIn(base, { password: 'not the password' })).status).toBe(401);
    expect((await signIn(base, { password: 'not the password' })).status).toBe(401);
    expect((await signIn(base, { password: ACCOUNT_PASSWORD })).status).toBe(429);
  });

  lan('no longer counts a sign-in made with the shared password once onboarding is done', async () => {
    const { base, onboard } = await setUp({ account: false });
    const before = await signIn(base, { password: PAGE_PASSWORD });
    expect(before.status).toBe(204);
    const cookie = cookieOf(before);
    expect((await fetch(`${base}/v1/settings`, { headers: { cookie } })).status).toBe(200);
    onboard();
    expect((await fetch(`${base}/v1/settings`, { headers: { cookie } })).status).toBe(401);
    expect((await signIn(base, { password: PAGE_PASSWORD })).status).toBe(401);
  });

  lan('passes no x-cuck-* the browser sends, and adds the press only for a counted sign-in', async () => {
    const { base, engine } = await setUp({ account: true });
    const cookie = cookieOf(await signIn(base, { password: ACCOUNT_PASSWORD }));
    await fetch(`${base}/v1/settings`, {
      headers: { cookie, 'x-cuck-user': 'someone-else', 'x-cuck-person-press': 'forged' },
    });
    const headers = engine.seen.at(-1) ?? {};
    expect(headers['x-cuck-user']).toBeUndefined();
    expect(headers['x-cuck-person-press']).not.toBe('forged');
    expect(headers['x-cuck-person-press']).toBeDefined();
    expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
  });
});
