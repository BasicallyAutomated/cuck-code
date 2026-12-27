/**
 * The LAN page lets the device's organisation choice through (accounts phase 2d; server/core/lan/gateway.ts ›
 * `proxyHeaders`, core/http/client-ip.ts › `crossesForwarder`): `x-cuck-account` reaches the engine unchanged, for a
 * page signed in by account and for an open page alike, and every other `x-cuck-*` or X-Forwarded-* the browser sends
 * is still dropped: only the gateway names the person and the sign-in, with its mark. It grants nothing there: the
 * engine honours the choice only for a member (server/features/organizations/organizations.test.ts).
 * A real gateway on the machine's LAN address and a stand-in engine, as in ./forwarded-person.test.ts.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminAccount } from '../../../server/core/auth/admin-account.ts';
import { hashPassword } from '../../../server/core/auth/password.ts';
import { crossesForwarder, forwardedPersonOf, forwardedSignInOf } from '../../../server/core/http/client-ip.ts';
import { createGateway } from '../../../server/core/lan/gateway.ts';
import { lanAddress } from '../../../server/core/lan/network.ts';
import { sessionKey } from '../../../server/core/lan/sessions.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const LAN = lanAddress();
const lan = LAN === null ? it.skip : it;
const PASSWORD = 'the admin account password';
const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const ORG = '4f0c8a52-1d6e-4b7a-9c3e-0a1b2c3d4e5f';

/** What a browser sends of its own besides the choice: every one must be dropped. */
const FORGED: Readonly<Record<string, string>> = {
  'x-cuck-signed-in': 'someone-else',
  'x-cuck-sign-in': 'forged-sign-in',
  'x-cuck-forwarded-by': 'f'.repeat(64),
  'x-cuck-user': 'someone-else',
  'x-forwarded-for': '203.0.113.9',
};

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

async function setUp(options: { readonly byAccount: boolean }) {
  const seen: IncomingMessage['headers'][] = [];
  const engine = createServer((req, res) => {
    seen.push(req.headers);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  const enginePort = await listen(engine, '127.0.0.1');
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        engine.close(() => {
          resolve();
        });
      }),
  );
  const account: AdminAccount = {
    userId: ADMIN_ID,
    email: 'owner@example.com',
    passwordHash: await hashPassword(PASSWORD),
  };
  const gateway = createGateway({
    engineUrl: `http://127.0.0.1:${String(enginePort)}`,
    engineToken: TOKEN,
    passwordHash: () => null,
    appName: 'Acme Code',
    account: () => Promise.resolve(options.byAccount ? account : null),
  });
  const port = await gateway.listen(LAN ?? '', 0);
  cleanups.push(() => gateway.close());
  return { base: `http://${LAN ?? ''}:${String(port)}`, seen };
}

describe("the LAN page and the device's organisation choice (accounts phase 2d)", () => {
  lan('a signed-in page keeps x-cuck-account and loses every other x-cuck-* and X-Forwarded-*', async () => {
    const { base, seen } = await setUp({ byAccount: true });
    const signIn = await fetch(`${base}/__lan/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
    });
    const cookie = (signIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const answer = await fetch(`${base}/v1/organizations/mine`, {
      headers: { cookie, ...FORGED, 'x-cuck-account': ORG },
    });
    expect(answer.status).toBe(200);
    const headers = seen.at(-1) ?? {};
    expect(headers['x-cuck-account']).toBe(ORG);
    expect(headers['x-cuck-user']).toBeUndefined();
    expect(headers['x-forwarded-for']).not.toBe(FORGED['x-forwarded-for']);
    // Only the gateway names the person and the sign-in, with its mark.
    expect(forwardedPersonOf(headers)).toBe(ADMIN_ID);
    expect(forwardedSignInOf(headers)).toBe(sessionKey(cookie.slice('cuck_lan='.length)));
  });

  lan('an open page passes the choice too, and names nobody', async () => {
    const { base, seen } = await setUp({ byAccount: false });
    expect(
      (await fetch(`${base}/v1/organizations/mine`, { headers: { ...FORGED, 'x-cuck-account': ORG } })).status,
    ).toBe(200);
    const headers = seen.at(-1) ?? {};
    expect(headers['x-cuck-account']).toBe(ORG);
    expect(headers['x-cuck-signed-in']).toBeUndefined();
    expect(headers['x-cuck-sign-in']).toBeUndefined();
    expect(forwardedPersonOf(headers)).toBeNull();
  });

  it('the rule itself: x-cuck-account in any case crosses; no other x-cuck-* or X-Forwarded-* does', () => {
    expect(crossesForwarder('x-cuck-account')).toBe(true);
    expect(crossesForwarder('X-Cuck-Account')).toBe(true);
    for (const name of [...Object.keys(FORGED), 'x-cuck-person-press', 'x-cuck-accounts', 'x-forwarded-proto']) {
      expect(crossesForwarder(name), name).toBe(false);
    }
    expect(crossesForwarder('accept-language')).toBe(true);
  });
});
