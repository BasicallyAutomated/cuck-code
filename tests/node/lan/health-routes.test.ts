/**
 * D.7: the LAN page's anonymous routes for the deploy runner (server/core/lan/health-routes.ts), through the real
 * gateway WITH a password set and from a non-loopback peer (this machine's private address, as the runner on the host
 * and the watchdog on another machine are): the build id, the engine's readiness, the sign-in form, and the alert
 * channel passed on with the caller's own token. Nothing else answers without the password (negative control).
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createGateway } from '../../../server/core/lan/gateway.ts';
import { lanAddress } from '../../../server/core/lan/network.ts';
import { hashPassword } from '../../../server/core/lan/password.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const LAN = lanAddress();
const lan = LAN === null ? it.skip : it;

const cleanups: (() => Promise<void>)[] = [];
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

async function fakeEngine(ready: () => boolean) {
  const seen: { url: string; authorization: string | undefined; body: string }[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', authorization: req.headers.authorization, body });
      if (req.url === '/readyz') {
        res.writeHead(ready() ? 200 : 503, { 'content-type': 'application/json' });
        res.end(ready() ? '{"status":"ready"}' : '{"error":"unavailable"}');
      } else {
        res.writeHead(202, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      }
    });
  });
  const port = await listen(server, '127.0.0.1');
  cleanups.push(
    () =>
      new Promise<void>((r) => {
        server.close(() => {
          r();
        });
      }),
  );
  return { url: `http://127.0.0.1:${String(port)}`, seen };
}

async function gateway(engineUrl: string, buildId: string | null) {
  const hash = await hashPassword('a long enough password');
  const g = createGateway({ engineUrl, engineToken: TOKEN, passwordHash: () => hash, appName: 'Acme Code', buildId });
  const port = await g.listen(LAN ?? '127.0.0.1', 0);
  cleanups.push(() => g.close());
  return `http://${LAN ?? '127.0.0.1'}:${String(port)}`;
}

describe('the deploy runner’s anonymous routes on the LAN page', () => {
  lan('answer the build, the readiness and the sign-in form without the password; nothing else does', async () => {
    let ready = true;
    const engine = await fakeEngine(() => ready);
    const base = await gateway(engine.url, 'cc-0123456789ab');

    const build = await fetch(`${base}/__lan/build`);
    expect(build.status).toBe(200);
    expect(await build.json()).toEqual({ build: 'cc-0123456789ab' });

    const readyNow = await fetch(`${base}/__lan/ready`);
    expect([readyNow.status, await readyNow.json()]).toEqual([200, { ready: true }]);
    ready = false;
    const notReady = await fetch(`${base}/__lan/ready`);
    expect([notReady.status, await notReady.json()]).toEqual([503, { ready: false }]);
    // Asked with the launch token on loopback, never with anything the caller sent.
    expect(engine.seen.filter((s) => s.url === '/readyz').every((s) => s.authorization === `Bearer ${TOKEN}`)).toBe(
      true,
    );

    const login = await fetch(`${base}/__lan/login`);
    expect(login.status).toBe(200);
    expect(await login.text()).toContain('id="sign-in"');

    // Negative control: the API and the page itself still want the password.
    expect((await fetch(`${base}/v1/code/projects`)).status).toBe(401);
    expect(engine.seen.some((s) => s.url.startsWith('/v1/code'))).toBe(false);
  });

  lan('pass an alert on with the caller’s own token, never the launch token', async () => {
    const engine = await fakeEngine(() => true);
    const base = await gateway(engine.url, null);
    const alert = await fetch(`${base}/__lan/deploys/alerts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer alert-token' },
      body: JSON.stringify({ severity: 'critical', title: 'rolled back' }),
    });
    expect(alert.status).toBe(202);
    const seen = engine.seen.find((s) => s.url === '/v1/deploys/incidents/alerts');
    expect(seen?.authorization).toBe('Bearer alert-token');
    expect(seen?.body).toContain('rolled back');
    // A hand build answers no id: the runner's version check fails on it.
    expect(await (await fetch(`${base}/__lan/build`)).json()).toEqual({ build: null });
  });
});
