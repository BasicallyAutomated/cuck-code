/**
 * The desktop app's link to a server running this app (docs/recipes/connect-the-desktop-app-to-a-server.md): the address the
 * person types, the session file, the realtime hello check, and the relay end to end against the real LAN gateway
 * (server/core/lan/gateway.ts) serving HTTPS with a self-signed certificate, in front of a stand-in engine.
 *
 * The gateway is bound to this machine's private address, so its peer is not the loopback and the password gate is
 * real (a loopback peer is never asked). A machine with no such address skips those cases and says so.
 *
 * Negative controls: a relay pinned to another certificate writes NOTHING to the server (a raw TLS listener counts
 * the bytes it received after the handshake), and a realtime hello with another token never reaches the engine.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect as tlsConnect, createServer as createTlsServer, type TLSSocket } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';
import { makeGatewayCertificate } from '../../features/machines/certificate.ts';
import { createGateway, type Gateway } from '../lan/gateway.ts';
import { lanAddress } from '../lan/network.ts';
import { hashPassword } from '../lan/password.ts';
import { parseServerAddress } from './address.ts';
import { probeServer, sessionFromSetCookie, signInToServer, signOutOfServer } from './client.ts';
import { createRelay, type Relay, type RelayState } from './relay.ts';
import { deleteSession, readSession, writeSession } from './session-file.ts';
import { checkHello, closeFrame, maskedTextFrame, readClientTextFrame } from './ws-hello.ts';

/** An HTTPS stand-in for the server (no gateway): holds `/v1/hold` open, drops a reused connection on `/v1/drop`. */
async function heldServer(): Promise<{
  url: string;
  pin: string;
  connections: () => number;
  close: () => Promise<void>;
}> {
  const certificate = makeGatewayCertificate('the app', new Date());
  const served = new WeakMap<Socket, number>();
  const held: ServerResponse[] = [];
  let connections = 0;
  const server = createHttpsServer({ cert: certificate.certificate, key: certificate.privateKey }, (req, res) => {
    const count = (served.get(req.socket) ?? 0) + 1;
    served.set(req.socket, count);
    if (req.url === '/v1/drop' && count > 1) {
      // The server closing a kept-alive connection as the relay reuses it: the request is never answered.
      req.socket.destroy();
      return;
    }
    if (req.url === '/v1/hold') {
      // A turn's event stream: headers and a first event, then open until the end.
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': open\n\n');
      held.push(res);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, url: req.url }));
  });
  server.on('secureConnection', () => {
    connections += 1;
  });
  const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });
  return {
    url: `https://127.0.0.1:${String(port)}`,
    pin: normalizePin(certificate.fingerprint) ?? '',
    connections: () => connections,
    close: () =>
      new Promise<void>((resolve) => {
        for (const res of held) res.end();
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

describe('the relay’s connections to the server', () => {
  async function relayTo(server: Awaited<ReturnType<typeof heldServer>>, states: RelayState[]) {
    const relay = createRelay({
      serverUrl: server.url,
      pin: server.pin,
      token: RELAY_TOKEN,
      webviewOrigins: [WEBVIEW],
      session: () => 'a-session-value-0000000',
      forgetSession: () => undefined,
      onState: (state) => states.push(state),
      timeoutMs: 3000,
    });
    const port = await relay.listen(0);
    return { relay, base: `http://127.0.0.1:${String(port)}` };
  }
  const auth = { authorization: `Bearer ${RELAY_TOKEN}` };

  it('reuses one connection for reads, and a dozen open streams never hold up a short answer', async () => {
    const server = await heldServer();
    const states: RelayState[] = [];
    const { relay, base } = await relayTo(server, states);
    const streams: Response[] = [];
    try {
      for (let index = 0; index < 5; index += 1) {
        const answer = await fetch(`${base}/v1/projects`, { headers: auth });
        expect(answer.status).toBe(200);
        await answer.json();
      }
      // Five reads, one after another: one TLS connection (its handshake paid once).
      expect(server.connections()).toBe(1);
      // Six streamed reads and six streamed writes (a turn's reply), all still open.
      for (let index = 0; index < 12; index += 1) {
        const method = index % 2 === 0 ? 'GET' : 'POST';
        const answer = await fetch(`${base}/v1/hold`, {
          method,
          headers: auth,
          ...(method === 'POST' ? { body: '{}' } : {}),
          signal: AbortSignal.timeout(2000),
        });
        expect(answer.status).toBe(200);
        streams.push(answer);
      }
      const short = await fetch(`${base}/v1/projects`, { headers: auth, signal: AbortSignal.timeout(2000) });
      expect(short.status).toBe(200);
      expect(await short.json()).toEqual({ ok: true, url: '/v1/projects' });
      expect(states).not.toContain('unreachable');
    } finally {
      for (const stream of streams) await stream.body?.cancel();
      await relay.close();
      await server.close();
    }
  });

  it('sends a read again, on a fresh connection, when the server had just closed the reused one', async () => {
    const server = await heldServer();
    const states: RelayState[] = [];
    const { relay, base } = await relayTo(server, states);
    try {
      expect((await fetch(`${base}/v1/projects`, { headers: auth })).status).toBe(200);
      const again = await fetch(`${base}/v1/drop`, { headers: auth });
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual({ ok: true, url: '/v1/drop' });
      expect(server.connections()).toBe(2);
      expect(states).toEqual(['ready']);
    } finally {
      await relay.close();
      await server.close();
    }
  });
});

const WEBVIEW = 'tauri://localhost';
const RELAY_TOKEN = 'a'.repeat(64);
const ENGINE_TOKEN = 'engine-token-engine-token-engine-token';
const PASSWORD = 'correct horse battery';
const LAN = lanAddress();
const MAIN = join(import.meta.dirname, 'main.ts');

/** Runs the entry with `args`, `stdin` written and closed; its exit code and its one line of output. */
function run(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  stdin = '',
): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [MAIN, ...args], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.once('exit', (code) => {
      resolve({ code, out: out.trim() });
    });
    child.stdin.end(stdin);
  });
}
const lan = LAN === null ? it.skip : it;

describe('parseServerAddress', () => {
  it('takes the address as the server prints it, with or without https://', () => {
    expect(parseServerAddress('192.0.2.6:47800')).toEqual({ ok: true, url: 'https://192.0.2.6:47800' });
    expect(parseServerAddress(' https://Box.Local:47800/ ')).toEqual({ ok: true, url: 'https://box.local:47800' });
    expect(parseServerAddress('https://code.example.com')).toEqual({ ok: true, url: 'https://code.example.com' });
  });

  it('refuses plain HTTP, paths, credentials and anything that is not an origin', () => {
    expect(parseServerAddress('http://192.0.2.6:47800')).toEqual({ ok: false, code: 'plain-http' });
    for (const bad of [
      '',
      'https://a:b@host',
      'https://host/app',
      'https://host?x=1',
      'ftp://host',
      'host name',
      'https://',
      'https://[::1]:47800',
    ]) {
      expect(parseServerAddress(bad)).toEqual({ ok: false, code: 'invalid-address' });
    }
  });
});

describe('the session file', () => {
  it('keeps only a session value, readable by its owner only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuck-session-'));
    const file = join(dir, 'server-session');
    try {
      expect(readSession(file)).toBeNull();
      writeSession(file, 'abcDEF012345_-xyzABCDEF');
      expect(readSession(file)).toBe('abcDEF012345_-xyzABCDEF');
      if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(() => {
        writeSession(file, 'not a session; Path=/');
      }).toThrow();
      writeFileSync(file, 'x=1; evil');
      expect(readSession(file)).toBeNull();
      deleteSession(file);
      expect(readSession(file)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the cookie the gateway sets, and nothing else', () => {
    expect(sessionFromSetCookie(['cuck_lan=abcdefghijklmnopqrstuvwxyz; HttpOnly; Secure'])).toBe(
      'abcdefghijklmnopqrstuvwxyz',
    );
    expect(sessionFromSetCookie(['other=abcdefghijklmnopqrstuvwxyz'])).toBeNull();
    expect(sessionFromSetCookie(['cuck_lan=; Max-Age=0'])).toBeNull();
    expect(sessionFromSetCookie(undefined)).toBeNull();
  });
});

describe('the realtime hello', () => {
  it('reads a masked text frame, and lets through only a hello with the token, minus the token', () => {
    const frame = maskedTextFrame(JSON.stringify({ kind: 'hello', token: RELAY_TOKEN, cursor: 7 }));
    const read = readClientTextFrame(Buffer.concat([frame, Buffer.from('rest')]));
    if (read === 'incomplete' || read === 'invalid') throw new Error(`frame ${read}`);
    expect(read.rest.toString()).toBe('rest');
    expect(checkHello(read.payload, RELAY_TOKEN)).toEqual({
      ok: true,
      forward: JSON.stringify({ kind: 'hello', token: null, cursor: 7 }),
    });
    expect(checkHello(read.payload, 'b'.repeat(64))).toEqual({ ok: false });
    expect(checkHello(Buffer.from(JSON.stringify({ kind: 'ping', token: RELAY_TOKEN })), RELAY_TOKEN)).toEqual({
      ok: false,
    });
    expect(checkHello(Buffer.from('nope'), RELAY_TOKEN)).toEqual({ ok: false });
    expect(readClientTextFrame(frame.subarray(0, 5))).toBe('incomplete');
    // An unmasked frame (what a server sends) is never a client's hello.
    expect(readClientTextFrame(Buffer.from([0x81, 0x02, 0x7b, 0x7d]))).toBe('invalid');
    expect(closeFrame(4401)).toEqual(Buffer.from([0x88, 2, 0x11, 0x31]));
  });
});

interface Seen {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly cookie: string | undefined;
  readonly origin: string | undefined;
}

/** Reads one masked frame's text from a socket (the stand-in engine's side of a WebSocket). */
function firstFrame(socket: Socket): Promise<string> {
  return new Promise((resolve) => {
    let buffered = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const frame = readClientTextFrame(buffered);
      if (frame !== 'incomplete' && frame !== 'invalid') resolve(frame.payload.toString('utf8'));
    });
  });
}

/** A stand-in engine on the loopback: answers JSON, accepts a WebSocket and records its first frame. */
async function fakeEngine(): Promise<{
  url: string;
  seen: Seen[];
  hellos: string[];
  upgrades: Seen[];
  server: Server;
  open: Set<Socket>;
}> {
  const seen: Seen[] = [];
  const hellos: string[] = [];
  const upgrades: Seen[] = [];
  const record = (req: IncomingMessage): Seen => ({
    url: req.url ?? '',
    authorization: req.headers.authorization,
    cookie: req.headers.cookie,
    origin: req.headers.origin,
  });
  const server = createServer((req, res) => {
    seen.push(record(req));
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'engine=1' });
    res.end(JSON.stringify({ ok: true, url: req.url }));
  });
  const open = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    open.add(socket);
    socket.once('close', () => open.delete(socket));
  });
  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    upgrades.push(record(req));
    const accept = createHash('sha1')
      .update(`${String(req.headers['sec-websocket-key'])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    void firstFrame(socket).then((text) => {
      hellos.push(text);
    });
  });
  const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });
  return { url: `http://127.0.0.1:${String(port)}`, seen, hellos, upgrades, server, open };
}

describe.skipIf(LAN === null)('the relay, against the real LAN gateway over HTTPS', () => {
  const certificate = makeGatewayCertificate('the app', new Date());
  const pin = normalizePin(certificate.fingerprint) ?? '';
  const other = normalizePin(makeGatewayCertificate('Someone else', new Date()).fingerprint) ?? '';
  let engine: Awaited<ReturnType<typeof fakeEngine>>;
  let gateway: Gateway;
  let serverUrl = '';
  let dir = '';
  const toClose: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    if (LAN === null) console.warn('no private IPv4 on this machine: the relay cases are skipped');
    dir = mkdtempSync(join(tmpdir(), 'cuck-relay-'));
    engine = await fakeEngine();
    const hash = await hashPassword(PASSWORD);
    gateway = createGateway({
      engineUrl: engine.url,
      engineToken: ENGINE_TOKEN,
      passwordHash: () => hash,
      appName: 'the app',
      tls: { ...certificate, source: 'app' },
    });
    const port = await gateway.listen(LAN ?? '127.0.0.1', 0);
    serverUrl = `https://${LAN ?? '127.0.0.1'}:${String(port)}`;
  });

  afterAll(async () => {
    for (const close of toClose.splice(0).reverse()) await close();
    // Upgraded sockets leave the server's own connection list: end them, or nothing can close.
    for (const socket of engine.open) socket.destroy();
    await gateway.close();
    await new Promise<void>((resolve) => {
      engine.server.closeAllConnections();
      engine.server.close(() => {
        resolve();
      });
    });
    rmSync(dir, { recursive: true, force: true });
  });

  async function relayWith(
    session: () => string | null,
    pinned = pin,
  ): Promise<{ base: string; relay: Relay; states: RelayState[]; forgot: () => number; url: string }> {
    const states: RelayState[] = [];
    let forgotten = 0;
    const relay = createRelay({
      serverUrl,
      pin: pinned,
      token: RELAY_TOKEN,
      webviewOrigins: [WEBVIEW],
      session,
      forgetSession: () => {
        forgotten += 1;
      },
      onState: (state) => states.push(state),
      timeoutMs: 3000,
    });
    const port = await relay.listen(0);
    toClose.push(() => relay.close());
    return { base: `http://127.0.0.1:${String(port)}`, relay, states, forgot: () => forgotten, url: serverUrl };
  }

  lan('the probe reads the certificate the server presents', async () => {
    expect(await probeServer(serverUrl)).toEqual({ ok: true, fingerprint: pin });
  });

  lan('signs in with the password through the pin, and says why when it cannot', async () => {
    expect(await signInToServer(serverUrl, pin, 'wrong password')).toEqual({ ok: false, code: 'wrong-password' });
    expect(await signInToServer(serverUrl, other, PASSWORD)).toEqual({ ok: false, code: 'pin-mismatch' });
    const signed = await signInToServer(serverUrl, pin, PASSWORD);
    expect(signed.ok).toBe(true);
  });

  lan('relays the app’s requests with the session, never its token, cookies or origin', async () => {
    const signed = await signInToServer(serverUrl, pin, PASSWORD);
    if (!signed.ok) throw new Error(signed.code);
    const { base, states } = await relayWith(() => signed.session);
    const before = engine.seen.length;
    const ok = await fetch(`${base}/v1/projects?x=1`, {
      headers: { authorization: `Bearer ${RELAY_TOKEN}`, origin: WEBVIEW, cookie: 'mine=1' },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(WEBVIEW);
    expect(ok.headers.get('set-cookie')).toBeNull();
    expect(await ok.json()).toEqual({ ok: true, url: '/v1/projects?x=1' });
    const reached = engine.seen.slice(before);
    expect(reached).toEqual([
      { url: '/v1/projects?x=1', authorization: `Bearer ${ENGINE_TOKEN}`, cookie: undefined, origin: undefined },
    ]);
    expect(states).toContain('ready');

    // Not the app: no token, a wrong token, another origin. None of them reaches the server.
    expect((await fetch(`${base}/v1/projects`)).status).toBe(401);
    expect(
      (await fetch(`${base}/v1/projects`, { headers: { authorization: `Bearer ${'b'.repeat(64)}` } })).status,
    ).toBe(401);
    const foreign = await fetch(`${base}/v1/projects`, {
      headers: { authorization: `Bearer ${RELAY_TOKEN}`, origin: 'https://evil.example' },
    });
    expect(foreign.status).toBe(403);
    // The server's own control route, and anything outside /v1.
    expect((await fetch(`${base}/v1/lan`, { headers: { authorization: `Bearer ${RELAY_TOKEN}` } })).status).toBe(403);
    expect((await fetch(`${base}/index.html`, { headers: { authorization: `Bearer ${RELAY_TOKEN}` } })).status).toBe(
      404,
    );
    expect(engine.seen.length).toBe(before + 1);

    // The webview's preflight needs no token.
    const preflight = await fetch(`${base}/v1/projects`, {
      method: 'OPTIONS',
      headers: { origin: WEBVIEW, 'access-control-request-method': 'POST' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(WEBVIEW);
  });

  lan('says the server must be signed in to again when it refuses the session, and forgets it', async () => {
    const { base, states, forgot, relay } = await relayWith(() => 'stale-session-value-0000');
    const answer = await fetch(`${base}/v1/projects`, { headers: { authorization: `Bearer ${RELAY_TOKEN}` } });
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({ error: 'server-sign-in-needed' });
    expect(states).toEqual(['signed-out']);
    expect(forgot()).toBe(1);
    expect(await relay.check()).toBe('signed-out');
    const none = await relayWith(() => null);
    expect(
      (await fetch(`${none.base}/v1/projects`, { headers: { authorization: `Bearer ${RELAY_TOKEN}` } })).status,
    ).toBe(503);
  });

  lan('relays the realtime socket: the hello needs the app’s token, and goes on without it', async () => {
    const signed = await signInToServer(serverUrl, pin, PASSWORD);
    if (!signed.ok) throw new Error(signed.code);
    const { base } = await relayWith(() => signed.session);
    const wsBase = base.replace('http:', 'ws:');
    const hellosBefore = engine.hellos.length;
    const good = new WebSocket(`${wsBase}/v1/realtime`, { origin: WEBVIEW });
    await new Promise<void>((resolve, reject) => {
      good.once('open', () => {
        good.send(JSON.stringify({ kind: 'hello', token: RELAY_TOKEN, cursor: null }));
        resolve();
      });
      good.once('error', reject);
    });
    await expect.poll(() => engine.hellos.length).toBe(hellosBefore + 1);
    expect(JSON.parse(engine.hellos.at(-1) ?? '{}')).toEqual({ kind: 'hello', token: null, cursor: null });
    expect(engine.upgrades.at(-1)).toMatchObject({ authorization: `Bearer ${ENGINE_TOKEN}`, cookie: undefined });
    good.close();

    // Another token: closed 4401 (the worker re-asks where its engine is), and the engine never sees the frame.
    const bad = new WebSocket(`${wsBase}/v1/realtime`, { origin: WEBVIEW });
    const code = await new Promise<number>((resolve, reject) => {
      bad.once('open', () => {
        bad.send(JSON.stringify({ kind: 'hello', token: 'c'.repeat(64), cursor: null }));
      });
      bad.once('close', (closed) => {
        resolve(closed);
      });
      bad.once('error', reject);
    });
    expect(code).toBe(4401);
    expect(engine.hellos.length).toBe(hellosBefore + 1);

    // Another origin: refused before the server is even dialled.
    const upgradesBefore = engine.upgrades.length;
    const foreign = new WebSocket(`${wsBase}/v1/realtime`, { origin: 'https://evil.example' });
    await new Promise<void>((resolve) => {
      foreign.once('error', () => {
        resolve();
      });
    });
    expect(engine.upgrades.length).toBe(upgradesBefore);
  });

  lan('the entry the desktop app starts: probe, sign-in (password on stdin), relay, sign-out', async () => {
    const sessionFile = join(dir, 'server-session');
    const env = {
      ...process.env,
      REMOTE_URL: serverUrl.replace('https://', ''),
      REMOTE_PIN: pin,
      REMOTE_SESSION_FILE: sessionFile,
    };
    expect(await run(['probe'], env)).toEqual({ code: 0, out: `remote-probe fingerprint=${pin}` });
    expect(await run(['sign-in'], env, 'wrong\n')).toEqual({ code: 1, out: 'remote-sign-in error=wrong-password' });
    expect(readSession(sessionFile)).toBeNull();
    expect(await run(['sign-in'], env, `${PASSWORD}\n`)).toEqual({ code: 0, out: 'remote-sign-in ok' });
    const session = readSession(sessionFile);
    expect(session).not.toBeNull();
    if (process.platform !== 'win32') expect(statSync(sessionFile).mode & 0o777).toBe(0o600);
    // The relay role: says where it listens the way the engine does, and that the session holds.
    const relay = spawn(process.execPath, [MAIN], {
      env: { ...env, LOCAL_TOKEN: RELAY_TOKEN, CORS_ORIGINS: WEBVIEW, ENGINE_PARENT_PIPE: '1' },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const lines: string[] = [];
    relay.stdout.setEncoding('utf8');
    relay.stdout.on('data', (chunk: string) => lines.push(...chunk.split('\n').filter((line) => line !== '')));
    await expect.poll(() => lines, { timeout: 10_000 }).toContain('relay-state ready');
    const port = Number(
      /^engine-ready port=(\d+)$/.exec(lines.find((line) => line.startsWith('engine-ready')) ?? '')?.[1],
    );
    const answer = await fetch(`http://127.0.0.1:${String(port)}/v1/x`, {
      headers: { authorization: `Bearer ${RELAY_TOKEN}` },
    });
    expect(answer.status).toBe(200);
    // Its lifeline: when the app's end of stdin closes, it stops.
    const exited = new Promise<number | null>((resolve) => relay.once('exit', resolve));
    relay.stdin.end();
    expect(await exited).toBe(0);
    expect(await run(['sign-out'], env)).toEqual({ code: 0, out: 'remote-sign-out done' });
    expect(readSession(sessionFile)).toBeNull();
    expect(await run(['probe'], { ...env, REMOTE_URL: 'http://example.com' })).toEqual({
      code: 2,
      out: 'remote-probe error=plain-http',
    });
  });

  lan('signs out on the server', async () => {
    const signed = await signInToServer(serverUrl, pin, PASSWORD);
    if (!signed.ok) throw new Error(signed.code);
    expect(await signOutOfServer(serverUrl, pin, signed.session)).toBe(true);
    const { base } = await relayWith(() => signed.session);
    expect((await fetch(`${base}/v1/projects`, { headers: { authorization: `Bearer ${RELAY_TOKEN}` } })).status).toBe(
      503,
    );
  });
});

describe('a server presenting another certificate', () => {
  it('is refused, and gets not one byte of the app’s', async () => {
    const certificate = makeGatewayCertificate('Impostor', new Date());
    const pinned = normalizePin(makeGatewayCertificate('The real one', new Date()).fingerprint) ?? '';
    let received = 0;
    const impostor = createTlsServer({ cert: certificate.certificate, key: certificate.privateKey }, (socket) => {
      socket.on('data', (chunk: Buffer) => {
        received += chunk.length;
      });
      socket.on('error', () => undefined);
    });
    const port = await new Promise<number>((resolve) => {
      impostor.listen(0, '127.0.0.1', () => {
        const address = impostor.address();
        resolve(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
    const serverUrl = `https://127.0.0.1:${String(port)}`;
    const states: RelayState[] = [];
    const relay = createRelay({
      serverUrl,
      pin: pinned,
      token: RELAY_TOKEN,
      webviewOrigins: [WEBVIEW],
      session: () => 'a-session-value-0000000',
      forgetSession: () => undefined,
      onState: (state) => states.push(state),
      timeoutMs: 3000,
    });
    let toDestroy: TLSSocket | null = null;
    try {
      const relayPort = await relay.listen(0);
      const answer = await fetch(`http://127.0.0.1:${String(relayPort)}/v1/projects`, {
        method: 'POST',
        headers: { authorization: `Bearer ${RELAY_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ secret: 'never sent' }),
      });
      expect(answer.status).toBe(502);
      expect(await answer.json()).toEqual({ error: 'server-certificate-changed' });
      expect(states).toEqual(['pin-mismatch']);
      expect(await signInToServer(serverUrl, pinned, PASSWORD)).toEqual({ ok: false, code: 'pin-mismatch' });
      expect(received).toBe(0);
      // Negative control: the same listener does count what an unpinned client writes (so 0 above means something).
      const unpinned = tlsConnect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
        unpinned.write('GET / HTTP/1.1\r\n\r\n');
      });
      unpinned.on('error', () => undefined);
      toDestroy = unpinned;
      await expect.poll(() => received).toBeGreaterThan(0);
    } finally {
      toDestroy?.destroy();
      await relay.close();
      await new Promise<void>((resolve) => {
        impostor.close(() => {
          resolve();
        });
      });
    }
  });
});
