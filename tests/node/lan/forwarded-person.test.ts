/**
 * The LAN page names the person who signed in to the engine (accounts phase 2; server/core/lan/gateway.ts ›
 * `personOf`, core/http/client-ip.ts › `forwardedPerson`): a request with a sign-in that counts reaches the engine with
 * `x-cuck-signed-in` and this process's forwarder mark, and only that pair names a person there (`forwardedPersonOf`).
 * A browser's own `x-cuck-signed-in` (or any `x-cuck-*`) never reaches the engine; the header without the mark names
 * nobody. A real gateway on the machine's LAN address and a stand-in engine, as in ./account-sign-in.test.ts.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminAccount } from '../../../server/core/auth/admin-account.ts';
import { hashPassword } from '../../../server/core/auth/password.ts';
import { forwardedPerson, forwardedPersonOf } from '../../../server/core/http/client-ip.ts';
import { createGateway } from '../../../server/core/lan/gateway.ts';
import { lanAddress } from '../../../server/core/lan/network.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const LAN = lanAddress();
const lan = LAN === null ? it.skip : it;
const PASSWORD = 'the admin account password';
const ADMIN_ID = '00000000-0000-4000-8000-000000000001';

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

async function setUp() {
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
    account: () => Promise.resolve(account),
  });
  const port = await gateway.listen(LAN ?? '', 0);
  cleanups.push(() => gateway.close());
  const base = `http://${LAN ?? ''}:${String(port)}`;
  const signIn = await fetch(`${base}/__lan/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
  });
  const cookie = (signIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return { base, seen, cookie };
}

describe('the person the LAN page names to the engine', () => {
  lan('a counted sign-in reaches the engine as that person, with the mark', async () => {
    const { base, seen, cookie } = await setUp();
    expect((await fetch(`${base}/v1/settings`, { headers: { cookie } })).status).toBe(200);
    const headers = seen.at(-1) ?? {};
    expect(headers['x-cuck-signed-in']).toBe(ADMIN_ID);
    expect(forwardedPersonOf(headers)).toBe(ADMIN_ID);
  });

  lan('a browser naming someone else never gets that name through', async () => {
    const { base, seen, cookie } = await setUp();
    await fetch(`${base}/v1/settings`, {
      headers: { cookie, 'x-cuck-signed-in': 'someone-else', 'x-cuck-forwarded-by': 'forged' },
    });
    const headers = seen.at(-1) ?? {};
    expect(headers['x-cuck-signed-in']).toBe(ADMIN_ID);
    expect(forwardedPersonOf(headers)).toBe(ADMIN_ID);
  });

  it("the header without this process's mark names nobody", () => {
    const marked = forwardedPerson('someone') as Record<string, string>;
    expect(forwardedPersonOf(marked)).toBe('someone');
    expect(forwardedPersonOf({ 'x-cuck-signed-in': 'someone' })).toBeNull();
    expect(forwardedPersonOf({ ...marked, 'x-cuck-forwarded-by': 'f'.repeat(64) })).toBeNull();
    expect(forwardedPersonOf({ ...marked, 'x-cuck-signed-in': '' })).toBeNull();
  });
});
