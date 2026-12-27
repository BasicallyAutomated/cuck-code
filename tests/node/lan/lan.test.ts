/**
 * The LAN page (A1.20): the password, the gateway in front of the engine, and the controller that switches it on.
 *
 * The network cases bind the gateway to this machine's real private address, so the peer a request comes from is not
 * the loopback — exactly what a phone is. A machine with no such address skips them (and says so).
 */
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createLanController, LanError } from '../../../server/core/lan/controller.ts';
import { acceptedEncoding } from '../../../server/core/lan/compress.ts';
import { createGateway, isControlPath, type Gateway } from '../../../server/core/lan/gateway.ts';
import { isLoopbackPeer, lanAddress } from '../../../server/core/lan/network.ts';
import { hashPassword, verifyPassword } from '../../../server/core/lan/password.ts';
import { fileStateStore, memoryStateStore } from '../../../server/core/lan/state.ts';

const TOKEN = 'launch-token-launch-token-launch-token';
const LAN = lanAddress();
const lan = LAN === null ? it.skip : it;

interface Seen {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly cookie: string | undefined;
}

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

/** A stand-in engine on the loopback that records what reaches it. */
async function fakeEngine(): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    seen.push({ url: req.url ?? '', authorization: req.headers.authorization, cookie: req.headers.cookie });
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'engine=1' });
    res.end(JSON.stringify({ ok: true }));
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

async function gatewayOn(
  host: string,
  engine: string,
  hash: string | null,
  webRoot?: string,
): Promise<{ base: string; gateway: Gateway }> {
  const gateway = createGateway({
    engineUrl: engine,
    engineToken: TOKEN,
    webRoot,
    passwordHash: () => hash,
    appName: 'Acme Code',
  });
  const port = await gateway.listen(host, 0);
  cleanups.push(async () => {
    await gateway.close();
  });
  return { base: `http://${host}:${String(port)}`, gateway };
}

const login = (base: string, password: string) =>
  fetch(`${base}/__lan/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });

describe('password', () => {
  it('stores a salted scrypt hash that verifies only the right password', async () => {
    const stored = await hashPassword('correct horse');
    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(stored).not.toContain('correct horse');
    expect(await verifyPassword('correct horse', stored)).toBe(true);
    expect(await verifyPassword('correct horsE', stored)).toBe(false);
    expect(await hashPassword('correct horse')).not.toBe(stored);
  });

  it('answers false, never throws, for a malformed hash', async () => {
    for (const bad of ['', 'plain', 'scrypt$1$2', 'scrypt$x$8$1$aa$bb', 'scrypt$32768$8$1$$']) {
      expect(await verifyPassword('anything', bad)).toBe(false);
    }
  });
});

describe('control paths', () => {
  it('recognises the engine control route however it is spelled', () => {
    for (const p of [
      '/v1/lan',
      '/v1/lan/',
      '/V1/LAN',
      '/v1/%6Can',
      '//v1//lan',
      '/v1/lan?x=1',
      '/v1/./lan',
      '/v1/x/../lan',
      '/%',
    ])
      expect(isControlPath(p), p).toBe(true);
    for (const p of ['/v1/settings', '/v1/landing', '/', '/assets/lan.js']) expect(isControlPath(p), p).toBe(false);
  });

  it('knows loopback peers', () => {
    expect(isLoopbackPeer('127.0.0.1')).toBe(true);
    expect(isLoopbackPeer('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackPeer('::1')).toBe(true);
    expect(isLoopbackPeer('10.1.2.5')).toBe(false);
    expect(isLoopbackPeer(undefined)).toBe(false);
  });
});

describe('gateway', () => {
  lan(
    'refuses a network request without the password, and never reaches the engine (negative control: no password set)',
    async () => {
      const engine = await fakeEngine();
      const hash = await hashPassword('hunter2-hunter2');
      const { base } = await gatewayOn(LAN ?? '', engine.url, hash);

      const refused = await fetch(`${base}/v1/settings`);
      expect(refused.status).toBe(401);
      expect(await refused.json()).toEqual({ error: 'password-required' });
      const page = await fetch(base, { headers: { accept: 'text/html' } });
      expect(page.status).toBe(401);
      expect(await page.text()).toContain('type="password"');
      expect(engine.seen).toHaveLength(0);

      // Control: with no password configured the very same request goes through. The refusal above is the password's.
      const open = await gatewayOn(LAN ?? '', engine.url, null);
      expect((await fetch(`${open.base}/v1/settings`)).status).toBe(200);
      expect(engine.seen).toHaveLength(1);
    },
  );

  lan('lets a phone in with the password: cookie, then the engine sees only the launch token', async () => {
    const engine = await fakeEngine();
    const { base } = await gatewayOn(LAN ?? '', engine.url, await hashPassword('hunter2-hunter2'));

    expect((await login(base, 'wrong-password')).status).toBe(401);
    const ok = await login(base, 'hunter2-hunter2');
    expect(ok.status).toBe(204);
    const cookie = ok.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^cuck_lan=\S+; HttpOnly; SameSite=Strict; Path=\//);

    const answer = await fetch(`${base}/v1/settings`, {
      headers: { cookie: cookie.split(';')[0] ?? '', authorization: 'Bearer phone-forged-token-phone-forged' },
    });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('set-cookie')).toBeNull();
    expect(engine.seen).toEqual([{ url: '/v1/settings', authorization: `Bearer ${TOKEN}`, cookie: undefined }]);
    // A made-up session is not a session.
    expect((await fetch(`${base}/v1/settings`, { headers: { cookie: 'cuck_lan=forged' } })).status).toBe(401);
  });

  lan(
    'answers the sign-in form: the page again with a message when wrong, a redirect and cookie when right',
    async () => {
      const engine = await fakeEngine();
      const { base } = await gatewayOn(LAN ?? '', engine.url, await hashPassword('hunter2-hunter2'));
      const post = (password: string) =>
        fetch(`${base}/__lan/login`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
          body: new URLSearchParams({ password }),
        });
      const wrong = await post('nope-nope-nope');
      expect(wrong.status).toBe(401);
      expect(wrong.headers.get('content-type')).toContain('text/html');
      const html = await wrong.text();
      expect(html).toContain('That password is not right.');
      expect(html).toContain('type="password"');
      // A browser form post sends `Origin: null`; a malformed or foreign Origin is refused. None of it may crash the engine.
      const send = (originHeader: string) =>
        fetch(`${base}/__lan/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: originHeader },
          body: 'password=nope-nope-nope',
        });
      expect((await send('null')).status).toBe(401);
      expect((await send('not a url')).status).toBe(403);
      expect((await send('http://evil.example')).status).toBe(403);
      const right = await post('hunter2-hunter2');
      expect(right.status).toBe(303);
      expect(right.headers.get('location')).toBe('/');
      expect(right.headers.get('set-cookie')).toContain('HttpOnly');
    },
  );

  lan('never forwards the engine control routes, even signed in', async () => {
    const engine = await fakeEngine();
    const { base } = await gatewayOn(LAN ?? '', engine.url, await hashPassword('hunter2-hunter2'));
    const cookie = ((await login(base, 'hunter2-hunter2')).headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    for (const path of ['/v1/lan', '/V1/Lan', '/v1/%6Can']) {
      const res = await fetch(`${base}${path}`, { method: 'PUT', headers: { cookie }, body: '{}' });
      expect([403, 405]).toContain(res.status);
    }
    expect((await fetch(`${base}/v1/lan`, { headers: { cookie } })).status).toBe(403);
    expect(engine.seen).toHaveLength(0);
  });

  lan('locks an address out after five wrong passwords, even for the right one', async () => {
    const engine = await fakeEngine();
    const { base } = await gatewayOn(LAN ?? '', engine.url, await hashPassword('hunter2-hunter2'));
    for (let i = 0; i < 5; i++) expect((await login(base, `nope-${String(i)}`)).status).toBe(401);
    expect((await login(base, 'hunter2-hunter2')).status).toBe(429);
  });

  it('never asks the loopback (localhost) for the password', async () => {
    const engine = await fakeEngine();
    const { base } = await gatewayOn('127.0.0.1', engine.url, await hashPassword('hunter2-hunter2'));
    expect((await fetch(`${base}/v1/settings`)).status).toBe(200);
    expect(engine.seen).toHaveLength(1);
    // The control routes stay closed even to the loopback side of the gateway.
    expect((await fetch(`${base}/v1/lan`)).status).toBe(403);
  });

  lan('serves the web build, falls back to index.html for app routes and refuses traversal', async () => {
    const engine = await fakeEngine();
    const root = mkdtempSync(join(tmpdir(), 'lan-web-'));
    cleanups.push(() => {
      rmSync(root, { recursive: true, force: true });
    });
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>Acme Code</title>');
    writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)');
    writeFileSync(join(root, '..', `${root.split('/').pop() ?? 'x'}-secret.txt`), 'secret');
    const { base } = await gatewayOn(LAN ?? '', engine.url, null, root);

    expect(await (await fetch(`${base}/code/some-route`)).text()).toContain('<title>Acme Code</title>');
    const js = await fetch(`${base}/assets/app.js`);
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
    // Raw request: fetch would normalise the dots away.
    const status = await new Promise<number>((resolve) => {
      const url = new URL(base);
      httpRequest(
        { host: url.hostname, port: url.port, path: `/..%2F${root.split('/').pop() ?? ''}-secret.txt` },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      ).end();
    });
    expect(status).not.toBe(200);
    rmSync(`${root}-secret.txt`, { force: true });
  });
});

describe('compression (P6)', () => {
  /** A raw GET (fetch would decode the body and hide what crossed the wire). */
  const raw = (base: string, path: string, headers: Record<string, string>) =>
    new Promise<{ status: number; headers: IncomingMessage['headers']; body: Buffer }>((resolve, reject) => {
      const url = new URL(base);
      httpRequest({ host: url.hostname, port: url.port, path, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
        });
      })
        .on('error', reject)
        .end();
    });

  it('reads Accept-Encoding: Brotli first, then gzip, and a q=0 refuses one', () => {
    expect(acceptedEncoding('gzip, deflate, br')).toBe('br');
    expect(acceptedEncoding('gzip;q=1, br;q=0')).toBe('gzip');
    expect(acceptedEncoding('identity')).toBeNull();
    expect(acceptedEncoding(undefined)).toBeNull();
  });

  it('sends text assets, the page and large JSON compressed, the page with an ETag, and nothing to a browser that takes none', async () => {
    const big = { rows: Array.from({ length: 200 }, (_, index) => ({ index, text: 'the walker sorts the leaves' })) };
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(big));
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
    const root = mkdtempSync(join(tmpdir(), 'lan-gzip-'));
    cleanups.push(() => {
      rmSync(root, { recursive: true, force: true });
    });
    mkdirSync(join(root, 'assets'));
    const script = `export const words = ${JSON.stringify('the walker visits each node once '.repeat(400))};`;
    writeFileSync(join(root, 'index.html'), `<!doctype html><title>Acme Code</title>${'<p>page</p>'.repeat(200)}`);
    writeFileSync(join(root, 'assets', 'app.js'), script);
    const { base } = await gatewayOn('127.0.0.1', `http://127.0.0.1:${String(port)}`, null, root);

    const js = await raw(base, '/assets/app.js', { 'accept-encoding': 'gzip, br' });
    expect(js.headers['content-encoding']).toBe('br');
    expect(js.headers.vary).toContain('accept-encoding');
    expect(js.body.byteLength).toBeLessThan(script.length / 4);
    expect(brotliDecompressSync(js.body).toString()).toBe(script);
    const plain = await raw(base, '/assets/app.js', {});
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body.toString()).toBe(script);

    const page = await raw(base, '/', { 'accept-encoding': 'gzip' });
    expect(page.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(page.body).toString()).toContain('<title>Acme Code</title>');
    const etag = page.headers.etag;
    expect(etag).toMatch(/^"/);
    expect((await raw(base, '/', { 'if-none-match': etag ?? '', 'accept-encoding': 'gzip' })).status).toBe(304);
    // Each encoding is its own representation with its own validator: the gzip tag does not revalidate the plain page.
    const identity = await raw(base, '/', { 'if-none-match': etag ?? '' });
    expect(identity.status).toBe(200);
    expect(identity.headers.etag).not.toBe(etag);
    expect((await raw(base, '/', { 'accept-encoding': 'br' })).headers.etag).not.toBe(etag);

    const json = await raw(base, '/v1/anything', { 'accept-encoding': 'gzip' });
    expect(json.headers['content-encoding']).toBe('gzip');
    expect(JSON.parse(gunzipSync(json.body).toString())).toEqual(big);
  });
});

describe('controller', () => {
  const make = (store = memoryStateStore(), engineUrl: string | null = 'http://127.0.0.1:1', bind = '127.0.0.1') =>
    createLanController({
      store,
      engineUrl: () => engineUrl,
      engineToken: TOKEN,
      appName: 'Acme Code',
      port: 0,
      bindAddress: bind,
    });

  it('is off by default and refuses to turn on without a password or an explicit skip', async () => {
    const c = make();
    expect(c.status()).toMatchObject({ enabled: false, running: false, passwordSet: false, url: null });
    await expect(c.apply({ enabled: true })).rejects.toMatchObject({ code: 'password-required' });
    expect(c.status().running).toBe(false);
    await expect(c.apply({ enabled: true, password: 'short' })).rejects.toBeInstanceOf(LanError);
    await expect(c.apply({ enabled: true, password: 'long-enough-1', skipPassword: true })).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('serves while on, stores only a hash at owner-only permissions, and stops when switched off', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lan-state-'));
    cleanups.push(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const file = join(dir, 'lan.json');
    const engine = await fakeEngine();
    const c = make(fileStateStore(file), engine.url);
    cleanups.push(async () => {
      await c.stop();
    });

    const on = await c.apply({ enabled: true, password: 'a-good-password' });
    expect(on).toMatchObject({ enabled: true, running: true, passwordSet: true, problem: null });
    expect(on.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const raw = readFileSync(file, 'utf8');
    expect(raw).toContain('scrypt$');
    expect(raw).not.toContain('a-good-password');
    expect(statSync(file).mode & 0o777).toBe(0o600);

    // A new launch reads the saved choice.
    const again = make(fileStateStore(file), engine.url);
    cleanups.push(async () => {
      await again.stop();
    });
    await again.stop();
    expect(await again.start()).toMatchObject({ enabled: true, running: true });
    await again.stop();

    const off = await c.apply({ enabled: false });
    expect(off).toMatchObject({ enabled: false, running: false, url: null });
    await expect(fetch(`${on.url ?? ''}/v1/x`)).rejects.toThrow();
  });

  lan('signs phones out when the password changes, and says why when it cannot run', async () => {
    const engine = await fakeEngine();
    const c = make(memoryStateStore(), engine.url, LAN ?? '');
    cleanups.push(async () => {
      await c.stop();
    });
    const first = await c.apply({ enabled: true, password: 'first-password-1' });
    const cookie =
      ((await login(first.url ?? '', 'first-password-1')).headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect((await fetch(`${first.url ?? ''}/v1/x`, { headers: { cookie } })).status).toBe(200);
    const second = await c.apply({ password: 'second-password-2' });
    expect((await fetch(`${second.url ?? ''}/v1/x`, { headers: { cookie } })).status).toBe(401);

    const noEngine = make(memoryStateStore(), null);
    expect(await noEngine.apply({ enabled: true, skipPassword: true })).toMatchObject({
      enabled: true,
      running: false,
      problem: 'engine-unavailable',
    });
  });
});
