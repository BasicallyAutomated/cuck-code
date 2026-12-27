/**
 * L.17's proof: the LAN page on a real local-mode server (SQLite), end to end through its two listeners.
 *
 *  - The interface list holds a fake Docker bridge and a fake WSL switch BEFORE the machine's own card: both are
 *    listed and marked virtual, neither is picked, and the page binds the card's address (this machine's real
 *    private IPv4, so the requests below come from a network peer, not the loopback, exactly as a phone's do).
 *  - The web root is served marked as served by the engine, with the web build's CSP; the web app's choice of API
 *    base for such a page is the RELATIVE `/`, which resolves to the page's own origin, and the engine answers there.
 *  - A WebSocket through the gateway reaches the engine's real realtime hub (L.4): its `hello`, carrying no token
 *    (the web app's socket on the page since L.13: the upgrade carries the credential) or only the old placeholder,
 *    is let in, and a published event arrives (negative control: the same hellos straight to the engine are closed
 *    4401).
 *  - A preview answers on the page's own second origin, with none of the phone's or the engine's credentials, and
 *    the page's origin only redirects there.
 *  - No password: the settings answer carries the warning, and nothing is capped (the phone gets exactly the
 *    desktop's principal and permissions). With a password: the cookie gate, for HTTP and for the socket.
 *  - The network changes (same card, another network): the page turns off, and says why. The card only going away
 *    (sleep) stops it until it is back on the same network.
 *
 *  - TLS (L.17 with L.18's certificate): the page and its preview origin are HTTPS and present the certificate the
 *    worker gateway pins (its fingerprint matches, and every request below is made through that pin); plain HTTP on
 *    the same ports only redirects there, to the bound address (never the Host header); a sign-in sent over plain
 *    HTTP is refused before its password is read (it is never checked: a run of wrong ones locks nothing out), and
 *    the session cookie is `Secure`. Forcing plain HTTP is the person's choice, with its warning.
 *  - The page's own "Change password" (2026-11-19): over HTTPS with the cookie and the current password it
 *    changes the password, keeps that browser signed in and signs the other out, is stored as set in the app and is
 *    in the audit log without either password; over plain HTTP it is refused before it is read. Its refusals and
 *    mutants are in tests/node/lan/page-password.test.ts.
 *
 * Mutants and the negative control (server/features/lan/verify-lan-page-mutants.sh): a bridge auto-picked, the page
 * staying on after a network change, the preview forwarding the cookie, the redirect following the Host header, a
 * plain-HTTP sign-in redirected instead of refused, the page presenting a certificate other than the pinned one; and
 * the pre-change page (plain HTTP), which accepts a sign-in over HTTP. All are caught here.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { connect as tlsConnect } from 'node:tls';
import { networkInterfaces, tmpdir, type NetworkInterfaceInfo } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { chooseLocalEngine } from '../../../src/app/local-engine.ts';
import { ENGINE_PAGE_META, ENGINE_PAGE_TOKEN, localEngineBase } from '../../../src/api/worker/local-engine.ts';
import { listInterfaces } from '../../core/lan/network.ts';
import { defineModule } from '../../core/module.ts';
import { LOCAL_MODULES } from '../index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { auditDb } from '../audit/repo.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { pinnedFetch } from '../../../packages/cli/src/worker/pin.ts';
import { createLanModule } from './module.ts';

const TOKEN = 'f'.repeat(64);
const PAGE = 'http://__lan__';

/** This machine's real private IPv4 (the page must bind something a non-loopback peer can reach). */
const real = listInterfaces().find((i) => i.private && !i.virtual) ?? listInterfaces().find((i) => i.private) ?? null;
const realInfo = (): NetworkInterfaceInfo | null => {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && a.address === real?.address) return a;
  }
  return null;
};

const iface = (address: string, netmask: string, mac: string): NetworkInterfaceInfo => ({
  address,
  netmask,
  mac,
  family: 'IPv4',
  internal: false,
  cidr: null,
});

/** What the fake machine reports: Docker and WSL first (as on a box where they came up before the card). */
let fake: Record<string, NetworkInterfaceInfo[]> = {};
const card = 'eth-lab';
function machine(cardInfo: NetworkInterfaceInfo | null): void {
  fake = {
    docker0: [iface('172.31.250.1', '255.255.0.0', '02:42:ac:1f:fa:01')],
    'vEthernet (WSL)': [iface('172.30.250.1', '255.255.240.0', '00:15:5d:aa:bb:cc')],
    ...(cardInfo === null ? {} : { [card]: [cardInfo] }),
  };
}

/** A preview route stood in for the previews module (left out of the engine below): it says which credentials reached it. */
const previewRoute = defineModule({
  id: 'lan-proof-preview',
  http(app) {
    app.get('/p/:id/*', (request, reply) =>
      reply.type('text/plain').send(
        JSON.stringify({
          page: (request.params as { id: string }).id,
          cookie: request.headers.cookie ?? null,
          authorization: request.headers.authorization ?? null,
          forwarded: request.headers['x-forwarded-for'] ?? null,
        }),
      ),
    );
  },
});

/**
 * One realtime hello over a WebSocket, as the web app's socket sends it (`token: null` on the page, L.13; the
 * placeholder is an older page's): `ready` (and then `event <resource>` when
 * `publish` is given and its event arrives), `close <code>`, or `refused-upgrade <status>`.
 */
function hello(
  url: string,
  token: string | null,
  headers: Record<string, string> = {},
  publish?: () => Promise<void>,
): Promise<string> {
  return new Promise((resolve) => {
    // The page's certificate is checked by its fingerprint in its own test; a socket here only needs to open.
    const ws = new WebSocket(url, { headers, rejectUnauthorized: false });
    let answer = '';
    const done = (text: string) => {
      ws.terminate();
      resolve(text);
    };
    ws.on('open', () => {
      ws.send(JSON.stringify({ kind: 'hello', token, cursor: null }));
    });
    ws.on('message', (data: Buffer) => {
      const frame = JSON.parse(data.toString('utf8')) as { kind: string; event?: { resource?: string } };
      if (frame.kind === 'ready') {
        answer = 'ready';
        if (publish === undefined) done(answer);
        else void publish();
      } else if (frame.kind === 'event' && answer === 'ready') done(`ready event ${frame.event?.resource ?? ''}`);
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

/** The SHA-256 fingerprint (`AB:CD:…`) of the certificate an HTTPS origin presents. */
function presented(origin: string): Promise<string> {
  const url = new URL(origin);
  return new Promise((resolve, reject) => {
    // No authority vouches for the app's certificate: this reads what is presented, to compare with the pin.
    const socket = tlsConnect({ host: url.hostname, port: Number(url.port), rejectUnauthorized: false }, () => {
      const fingerprint = socket.getPeerCertificate().fingerprint256;
      socket.destroy();
      resolve(fingerprint);
    });
    socket.once('error', reject);
  });
}

/** One plain-HTTP request to the host and port of `origin` (whatever its scheme), as a phone typing the address sends. */
function plain(
  origin: string,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  const url = new URL(origin);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: url.hostname,
        port: Number(url.port),
        path,
        method: init.method ?? 'GET',
        headers: {
          ...init.headers,
          ...(init.body === undefined ? {} : { 'content-length': String(init.body.length) }),
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
        });
      },
    );
    req.once('error', reject);
    req.end(init.body);
  });
}

const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe.skipIf(real === null)('the LAN page on a real local-mode server (L.17)', () => {
  let t: TestServer;
  let engine: string;
  let webRoot: string;
  /** Requests to the page and its preview origin, through the pin on the certificate the page reports. */
  let pin: typeof fetch = () => Promise.reject(new Error('the page is not on yet'));
  const control = (method: 'GET' | 'PUT', body?: Record<string, unknown>) =>
    t.built.app.inject({
      method,
      url: '/v1/lan',
      remoteAddress: '127.0.0.1',
      headers: { host: 'localhost:1', authorization: `Bearer ${TOKEN}` },
      ...(body === undefined ? {} : { payload: body }),
    });
  const status = async () => (await control('GET')).json<Record<string, unknown>>();

  beforeAll(async () => {
    const info = realInfo();
    if (info === null) throw new Error('no private IPv4 on this machine');
    machine({ ...info, mac: 'a4:bb:6d:00:00:01' });
    webRoot = mkdtempSync(join(tmpdir(), 'lan-web-'));
    mkdirSync(join(webRoot, 'assets'));
    writeFileSync(
      join(webRoot, 'index.html'),
      '<!doctype html><html><head><title>App</title></head><body></body></html>',
    );
    writeFileSync(join(webRoot, 'assets', 'app.js'), 'export {};');
    const modules = [
      // The real previews module owns `/p/:id/*` and refuses an unknown page link (403); this proof is about the LAN
      // page's forwarding, so the stand-in route below answers instead.
      ...LOCAL_MODULES.filter((m) => m.id !== 'lan' && m.id !== 'previews'),
      createLanModule({ interfaces: () => fake, checkEveryMs: 50 }),
      previewRoute,
    ];
    t = await testServer(
      { LOCAL_TOKEN: TOKEN, LAN_PORT: '0', LAN_PREVIEW_PORT: '0', LAN_WEB_ROOT: webRoot, WORKER_GATEWAY_PORT: '0' },
      modules,
    );
    await t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const address = t.built.app.server.address();
    if (typeof address !== 'object' || address === null) throw new Error('the engine did not listen');
    engine = `http://127.0.0.1:${String(address.port)}`;
  });
  afterAll(async () => {
    await t.close();
    rmSync(webRoot, { recursive: true, force: true });
  });

  it('lists every interface, marks Docker and WSL virtual, and never picks them', async () => {
    const before = await status();
    expect(before).toMatchObject({ enabled: false, running: false, interface: null });
    const listed = before['interfaces'] as { name: string; virtual: boolean; address: string }[];
    expect(listed.map((i) => [i.name, i.virtual])).toEqual([
      ['docker0', true],
      ['vEthernet (WSL)', true],
      [card, false],
    ]);

    // Turned on with no password and no interface named: the one physical card is the only one it may take.
    const on = await control('PUT', { enabled: true, skipPassword: true });
    expect(on.statusCode).toBe(200);
    const lan = on.json<Record<string, unknown>>();
    expect(lan).toMatchObject({ enabled: true, running: true, interface: card, problem: null, tls: true });
    expect(String(lan['url'])).toMatch(new RegExp(`^https://${(real?.address ?? '').replaceAll('.', '\\.')}:\\d+$`));
    pin = pinnedFetch(String(lan['fingerprint']));
  });

  it('serves HTTPS, page and preview, with the certificate the worker gateway pins', async () => {
    const lan = await status();
    const fingerprint = String(lan['fingerprint']);
    expect(fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(lan['certificate']).toBe('app');
    expect(String(lan['previewUrl'])).toMatch(/^https:\/\//);
    // What the page and the preview origin present is that certificate.
    expect(await presented(String(lan['url']))).toBe(fingerprint);
    expect(await presented(String(lan['previewUrl']))).toBe(fingerprint);
    // And it is the one workers pin (L.18): Settings › Workers shows the same fingerprint.
    const gateway = await t.built.app.inject({
      method: 'GET',
      url: '/v1/worker-gateway',
      remoteAddress: '127.0.0.1',
      headers: { host: 'localhost:1', authorization: `Bearer ${TOKEN}` },
    });
    expect(gateway.statusCode).toBe(200);
    expect(gateway.json<{ fingerprint: string }>().fingerprint).toBe(fingerprint);
    // The pinned fetch refuses any other certificate (control: a wrong pin never reaches the page).
    await expect(pinnedFetch('00'.repeat(32))(`${String(lan['url'])}/`)).rejects.toThrow(/pinned/);
  });

  it('answers plain HTTP on its ports only with a redirect to HTTPS, at the bound address', async () => {
    const lan = await status();
    const [page, preview] = [String(lan['url']), String(lan['previewUrl'])];
    // A phone typing the address (a browser tries plain HTTP first), with a Host of someone else's.
    const typed = await plain(page, '/projects/x?tab=1', { headers: { host: 'evil.example', accept: 'text/html' } });
    expect(typed.status).toBe(308);
    expect(typed.headers['location']).toBe(`${page}/projects/x?tab=1`);
    expect(typed.headers['set-cookie']).toBeUndefined();
    const previewTyped = await plain(preview, '/p/page-1/c/cap/index.html', { headers: { host: 'evil.example' } });
    expect(previewTyped.status).toBe(308);
    expect(previewTyped.headers['location']).toBe(`${preview}/p/page-1/c/cap/index.html`);
    // Nothing else is answered over plain HTTP: not the API, not the socket.
    expect((await plain(page, '/v1/auth/session', { method: 'POST' })).status).toBe(403);
    expect(await hello(`${page.replace(/^https/, 'ws')}/v1/realtime`, ENGINE_PAGE_TOKEN)).toBe('refused-upgrade 426');
  });

  it('with no password: the settings answer carries the warning, and nothing is capped', async () => {
    const lan = await status();
    expect(lan['warnings']).toEqual(['no-password']);
    const page = String(lan['url']);
    // The phone's session through the gateway is the desktop's own, permissions and all.
    const desktop = await fetch(`${engine}/v1/auth/session`, { headers: { authorization: `Bearer ${TOKEN}` } });
    const phone = await pin(`${page}/v1/auth/session`, { headers: { authorization: `Bearer ${ENGINE_PAGE_TOKEN}` } });
    expect(phone.status).toBe(200);
    // The same person (the session's end is computed per request, so it is left out).
    const userOf = async (res: Response) => ((await res.json()) as { user: unknown }).user;
    expect(await userOf(phone)).toEqual(await userOf(desktop));
    const settings = (base: string, token: string, via: typeof fetch = fetch) =>
      via(`${base}/v1/settings`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json());
    expect(await settings(page, ENGINE_PAGE_TOKEN, pin)).toEqual(await settings(engine, TOKEN));
    expect(phone.headers.get('set-cookie')).toBeNull();
  });

  it('serves the web root marked as the engine’s page, and the app’s relative base resolves to it', async () => {
    const page = String((await status())['url']);
    const res = await pin(`${page}/projects/x`, { headers: { accept: 'text/html' } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`<meta name="${ENGINE_PAGE_META}" content="lan">`);
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self'");
    expect((await pin(`${page}/assets/app.js`)).status).toBe(200);

    // The web app on that page: the marker → the relative base `/` → the page's own origin (no build-time URL).
    const choice = await chooseLocalEngine(
      { log: () => undefined },
      { apiMode: 'http', code: { enabled: true, localMode: true }, servedByEngine: html.includes(ENGINE_PAGE_META) },
    );
    expect(choice).toEqual({ state: 'connected', endpoint: { baseUrl: '/', token: ENGINE_PAGE_TOKEN } });
    const base = choice.endpoint === undefined ? null : localEngineBase(choice.endpoint, new URL(page).origin);
    expect(base).toBe(page);
    expect(
      (await pin(`${base ?? PAGE}/v1/settings`, { headers: { authorization: `Bearer ${ENGINE_PAGE_TOKEN}` } })).status,
    ).toBe(200);
  });

  it('carries realtime through the gateway to the real hub; the same hello straight to the engine is refused', async () => {
    const page = String((await status())['url']).replace(/^https/, 'wss');
    const publish = async () => {
      await t.built.services.hooks.publishRealtime(
        t.handle.db,
        { users: [LOCAL_USER_ID] },
        { type: 'resource.changed', resource: 'through-the-lan-page' },
      );
    };
    // The web app's socket on the page sends no token (L.13: src/api/worker/realtime-socket.ts).
    expect(await hello(`${page}/v1/realtime`, null, {}, publish)).toBe('ready event through-the-lan-page');
    expect(await hello(`${page}/v1/realtime`, ENGINE_PAGE_TOKEN, {}, publish)).toBe('ready event through-the-lan-page');
    // Control: neither is a credential of its own (4401: unauthorized).
    expect(await hello(`${engine.replace(/^http/, 'ws')}/v1/realtime`, null)).toBe('close 4401');
    expect(await hello(`${engine.replace(/^http/, 'ws')}/v1/realtime`, ENGINE_PAGE_TOKEN)).toBe('close 4401');
  });

  it('answers a preview on its own origin, with no credential, and only points there from the page', async () => {
    const lan = await status();
    const [page, preview] = [String(lan['url']), String(lan['previewUrl'])];
    expect(new URL(preview).origin).not.toBe(new URL(page).origin);
    expect(new URL(preview).hostname).toBe(new URL(page).hostname);

    const pointed = await pin(`${page}/p/page-1/c/cap/index.html`, { redirect: 'manual' });
    expect(pointed.status).toBe(307);
    expect(pointed.headers.get('location')).toBe(`${preview}/p/page-1/c/cap/index.html`);

    const served = await pin(`${preview}/p/page-1/c/cap/index.html`, {
      headers: { cookie: 'cuck_lan=from-the-page', authorization: 'Bearer x', 'x-forwarded-for': '10.0.0.9' },
    });
    expect(served.status).toBe(200);
    // The client's own X-Forwarded-For is dropped; the origin names the real peer instead (core/http/client-ip.ts).
    const answer = (await served.json()) as Record<string, unknown>;
    expect(answer).toMatchObject({ page: 'page-1', cookie: null, authorization: null });
    expect(answer['forwarded']).not.toBe('10.0.0.9');
    // The preview origin reaches nothing but previews.
    expect((await pin(`${preview}/v1/auth/session`)).status).toBe(404);
    expect((await pin(`${preview}/`)).status).toBe(404);
  });

  it('with a password: the cookie gate, for HTTP and for the socket', async () => {
    const on = await control('PUT', { password: 'a-good-password' });
    const lan = on.json<Record<string, unknown>>();
    expect(lan).toMatchObject({ running: true, passwordSet: true, warnings: [] });
    const page = String(lan['url']);
    const refused = await pin(`${page}/v1/auth/session`);
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: 'password-required' });
    expect(await hello(`${page.replace(/^https/, 'wss')}/v1/realtime`, ENGINE_PAGE_TOKEN)).toBe('refused-upgrade 401');
    expect(await hello(`${page.replace(/^https/, 'wss')}/v1/realtime`, null)).toBe('refused-upgrade 401');

    const login = await pin(`${page}/__lan/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'a-good-password' }),
    });
    expect(login.status).toBe(204);
    // Secure: the browser never sends the session over plain HTTP.
    expect(login.headers.get('set-cookie') ?? '').toMatch(/; Secure;/);
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect((await pin(`${page}/v1/auth/session`, { headers: { cookie } })).status).toBe(200);
    expect(await hello(`${page.replace(/^https/, 'wss')}/v1/realtime`, ENGINE_PAGE_TOKEN, { cookie })).toBe('ready');
    expect(await hello(`${page.replace(/^https/, 'wss')}/v1/realtime`, null, { cookie })).toBe('ready');
  });

  it('refuses a sign-in sent over plain HTTP before its password is read', async () => {
    // Self-contained (the negative control runs it alone): on, with a password.
    const on = await control('PUT', { enabled: true, password: 'a-good-password' });
    expect(on.statusCode).toBe(200);
    const page = String(on.json<Record<string, unknown>>()['url']);
    const fingerprint = on.json<Record<string, unknown>>()['fingerprint'];
    const signIn = (password: string) =>
      plain(page, '/__lan/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      });
    // The right password over plain HTTP: refused, no session.
    const sent = await signIn('a-good-password');
    expect(sent.status).toBe(403);
    expect(JSON.parse(sent.body)).toMatchObject({ error: 'https-required' });
    expect(sent.headers['set-cookie']).toBeUndefined();
    expect(sent.headers['location']).toBeUndefined();
    // Never read: wrong ones over plain HTTP are not attempts (five would lock this address out for a minute).
    for (let i = 0; i < 6; i += 1) expect((await signIn('wrong-password-wrong')).status).toBe(403);
    // Over HTTPS the same address still signs in at once.
    const login = await pinnedFetch(String(fingerprint))(`${page}/__lan/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'a-good-password' }),
    });
    expect(login.status).toBe(204);
  });

  it('changes its own password from the page over HTTPS, audited without the password', async () => {
    // Self-contained: on, with a password (2026-11-19, core/lan/page-password.ts).
    const on = await control('PUT', { enabled: true, password: 'a-good-password' });
    const page = String(on.json<Record<string, unknown>>()['url']);
    const pinned = pinnedFetch(String(on.json<Record<string, unknown>>()['fingerprint']));
    const signIn = async () =>
      (
        (
          await pinned(`${page}/__lan/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password: 'a-good-password' }),
          })
        ).headers.get('set-cookie') ?? ''
      ).split(';')[0] ?? '';
    const [mine, phone] = [await signIn(), await signIn()];
    const body = JSON.stringify({
      current: 'a-good-password',
      password: 'a-page-password',
      confirm: 'a-page-password',
    });
    // Over plain HTTP: refused before it is read, like the sign-in.
    const clear = await plain(page, '/__lan/password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: mine, origin: page },
      body,
    });
    expect(clear.status).toBe(403);
    expect(JSON.parse(clear.body)).toMatchObject({ error: 'https-required' });
    const changed = await pinned(`${page}/__lan/password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: mine, origin: page },
      body,
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual({ changed: true, signedOut: 1 });
    expect((await pinned(`${page}/v1/auth/session`, { headers: { cookie: mine } })).status).toBe(200);
    expect((await pinned(`${page}/v1/auth/session`, { headers: { cookie: phone } })).status).toBe(401);
    expect(await status()).toMatchObject({ running: true, passwordSet: true, passwordSource: 'app' });
    // The audit log has it, by the page's address, and nothing of either password.
    const audit = await t.request('GET', '/v1/admin/audit?limit=50&action=lanPage.passwordChanged', { token: TOKEN });
    expect(audit.statusCode, audit.body).toBe(200);
    const events = audit.json<{ data: Record<string, unknown>[] }>().data;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: 'lanPage.passwordChanged', targetKind: 'lanPage', targetLabel: page });
    const stored = JSON.stringify(await auditDb(t.handle.db).selectFrom('audit_events').selectAll().execute());
    expect(stored).toContain('lanPage.passwordChanged');
    expect(stored).not.toContain('a-good-password');
    expect(stored).not.toContain('a-page-password');
    // Back to the password the cases below expect.
    expect((await control('PUT', { password: 'a-good-password' })).statusCode).toBe(200);
  });

  it('serves plain HTTP only when the person forces it, with the warning, and goes back to HTTPS', async () => {
    const forced = (await control('PUT', { plainHttp: true })).json<Record<string, unknown>>();
    expect(forced).toMatchObject({ running: true, tls: false, fingerprint: null, warnings: ['plain-http'] });
    expect(String(forced['url'])).toMatch(/^http:\/\//);
    expect(String(forced['previewUrl'])).toMatch(/^http:\/\//);
    expect((await fetch(`${String(forced['url'])}/v1/auth/session`)).status).toBe(401);
    const back = (await control('PUT', { plainHttp: false })).json<Record<string, unknown>>();
    expect(back).toMatchObject({ running: true, tls: true, warnings: [] });
    expect(await presented(String(back['url']))).toBe(String(back['fingerprint']));
  });

  it('stops while the card is away (sleep), then turns OFF when it comes back on another network', async () => {
    const info = realInfo();
    if (info === null) throw new Error('no private IPv4 on this machine');
    const page = String((await status())['url']);

    machine(null);
    await waitFor(async () => (await status())['problem'] === 'no-network');
    expect(await status()).toMatchObject({ enabled: true, running: false });
    machine({ ...info, mac: 'a4:bb:6d:00:00:01' });
    await waitFor(async () => (await status())['running'] === true);
    // Back on the same network, on the same address (the test's port is any free one, so it may differ).
    expect(new URL(String((await status())['url'])).hostname).toBe(new URL(page).hostname);
    const resumed = String((await status())['url']);
    expect((await pin(`${resumed}/`, { headers: { accept: 'text/html' }, redirect: 'manual' })).status).toBe(401);

    // Same card, another network (a laptop on another Wi-Fi).
    machine(iface('10.99.0.5', '255.255.0.0', 'a4:bb:6d:00:00:01'));
    await waitFor(async () => (await status())['problem'] === 'network-changed');
    expect(await status()).toMatchObject({ enabled: false, running: false, url: null, problem: 'network-changed' });
    await expect(pin(`${resumed}/`)).rejects.toThrow();
    // It stays off on its own, even back on the first network: turning it on again is the person's call.
    machine({ ...info, mac: 'a4:bb:6d:00:00:01' });
    await sleep(200);
    expect(await status()).toMatchObject({ enabled: false, running: false });
  });
});

async function waitFor(condition: () => Promise<boolean>, ms = 3_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await condition()) return;
    await sleep(25);
  }
  throw new Error('timed out waiting for the LAN page');
}
