/**
 * Hub API 2.8 (`hostedUi`): the page door (./page-door.ts) and the page tunnels (../machines/hub-tunnel.ts with
 * `kinds: 'page'`, ./hosted-ui.ts) against a real engine stand-in on loopback. What reaches the engine, what never does,
 * that an event stream is written on as the engine writes it, that the realtime upgrade is forwarded, and that a page
 * tunnel is served only when both sides agreed `hostedUi`.
 */
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { Duplex, duplexPair } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
  workerTunnelBytes,
  workerTunnelChunks,
  type AppLinkWorkerTunnelUpItem,
} from '../../../packages/sdk/src/hub/app-link/worker-tunnel.ts';
import { personPressHeaders, PERSON_PRESS_HEADER } from '../../core/auth/person-press.ts';
import { HubTunnels } from '../machines/hub-tunnel.ts';
import { tunnelsFor } from './hosted-ui.ts';
import { createPageDoor, pageClientAddress, type PageDoor } from './page-door.ts';

const TOKEN = 'launch-token-for-the-test';
const quiet = { debug: () => undefined, warn: () => undefined };
const id = (n: number): string => `wt_${String(n).padStart(22, 'A')}`;

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage['headers'];
}

/** The engine: records every request; `/v1/stream` writes one event, then a second only once `release` is called. */
async function startEngine() {
  const seen: Seen[] = [];
  let release: () => void = () => undefined;
  const server: Server = createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    if (req.url === '/v1/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('data: one\n\n');
      release = () => {
        res.end('data: two\n\n');
      };
      return;
    }
    if (req.url === '/v1/big') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(Buffer.alloc(900 * 1024, 7));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'engine=1' });
    res.end(JSON.stringify({ ok: true, url: req.url }));
  });
  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    seen.push({ method: 'UPGRADE', url: req.url ?? '', headers: req.headers });
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', (chunk: Buffer) => socket.write(Buffer.concat([Buffer.from('echo:'), chunk])));
  });
  // Upgraded sockets are no longer the HTTP server's: they are ended by hand at close.
  const sockets = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    seen,
    release: () => {
      release();
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}

type Engine = Awaited<ReturnType<typeof startEngine>>;

/** One HTTP exchange over a connection the test hands to the door (`connect` makes it). */
function exchange(
  connect: () => Duplex,
  path: string,
  options: { method?: string; headers?: Record<string, string>; onChunk?: (chunk: string) => void } = {},
): Promise<{ status: number; headers: IncomingMessage['headers']; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: 'page.invalid',
        path,
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
        createConnection: connect,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
          options.onChunk?.(chunk);
        });
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** A connection straight into the door (no tunnel): the door's own rules. */
function direct(door: PageDoor, agentId = 'person-1'): () => Duplex {
  let n = 0;
  return () => {
    const [client, server] = duplexPair();
    n += 1;
    door.accept(server, { tunnelId: id(n), agentId, kind: 'page' });
    return client;
  };
}

/** The upgrade's first answer and what came after it, over a connection into the door. */
function upgrade(connect: () => Duplex, path: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect();
    let got = '';
    socket.on('data', (chunk: Buffer) => {
      got += chunk.toString('utf8');
      if (got.includes('\r\n\r\n') && !got.startsWith('HTTP/1.1 101')) resolve(got);
      if (got.includes('echo:ping')) resolve(got);
      if (got.startsWith('HTTP/1.1 101') && got.endsWith('\r\n\r\n')) socket.write('ping');
    });
    socket.write(
      `GET ${path} HTTP/1.1\r\nHost: page.invalid\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
        'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
  });
}

describe('the page door (hub API 2.8)', () => {
  let engine: Engine;
  let door: PageDoor;
  beforeEach(async () => {
    engine = await startEngine();
    door = createPageDoor({ engineUrl: () => engine.url, engineToken: TOKEN, log: quiet });
  });
  afterEach(async () => {
    door.closeAll();
    await engine.close();
  });

  it('forwards /v1 with the launch token and the owner’s press key, and drops what the tunnel sent of its own', async () => {
    const answer = await exchange(direct(door), '/v1/conversations?limit=5', {
      headers: {
        cookie: '__Host-access=hub-session',
        authorization: 'Bearer from-the-browser',
        origin: 'https://hub.example',
        'x-cuck-person-press': 'forged',
        'x-forwarded-for': '203.0.113.9',
        'accept-language': 'es',
      },
    });
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ ok: true, url: '/v1/conversations?limit=5' });
    expect(answer.headers['set-cookie']).toBeUndefined();
    const seen = engine.seen[0];
    expect(seen?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(seen?.headers[PERSON_PRESS_HEADER]).toBe(personPressHeaders()[PERSON_PRESS_HEADER]);
    expect(seen?.headers.cookie).toBeUndefined();
    expect(seen?.headers.origin).toBeUndefined();
    expect(seen?.headers['x-forwarded-for']).toBe(pageClientAddress('person-1'));
    expect(seen?.headers['accept-language']).toBe('es');
  });

  it('refuses /v1/lan and /v1/app-link with 403 local-only: the engine never hears them', async () => {
    for (const path of ['/v1/lan', '/v1/lan/', '/v1/LAN?x=1', '/v1/app-link', '/v1/app-link/pair']) {
      const answer = await exchange(direct(door), path, { method: path.includes('pair') ? 'POST' : 'GET' });
      expect(answer.status, path).toBe(403);
      expect(JSON.parse(answer.body), path).toEqual({ error: 'local-only' });
    }
    expect(engine.seen).toEqual([]);
  });

  it('refuses everything outside /v1 (the page files, previews) and any path read two ways', async () => {
    for (const path of ['/', '/index.html', '/assets/app.js', '/p/build-1/', '/pv/x/y', '/__lan/login']) {
      expect((await exchange(direct(door), path)).status, path).toBe(404);
    }
    for (const path of ['/v1/%2e%2e/lan', '/v1/a%2Fb', '/v1//lan', '/v1/./lan', '/v1/a%00']) {
      expect((await exchange(direct(door), path)).status, path).toBe(400);
    }
    expect(engine.seen).toEqual([]);
  });

  it('2.10: a preview capability path goes to the engine with NO launch token, NO press key and none of the browser’s credentials', async () => {
    const cap = `${'e'.repeat(80)}.${'s'.repeat(43)}`;
    const path = `/pf/0b3a8c8e-4c1f-4a6e-9a43-1d2f3e4a5b6c/c/${cap}/css/site.css?cuck=1`;
    const answer = await exchange(direct(door), path, {
      headers: {
        cookie: '__Host-access=hub-session',
        authorization: 'Bearer from-the-browser',
        origin: 'https://hub.example',
        'x-cuck-person-press': 'forged',
        'x-forwarded-for': '203.0.113.9',
        accept: 'text/css',
      },
    });
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ ok: true, url: path });
    expect(answer.headers['set-cookie']).toBeUndefined();
    const seen = engine.seen[0];
    expect(seen?.method).toBe('GET');
    expect(seen?.headers.authorization).toBeUndefined();
    expect(seen?.headers[PERSON_PRESS_HEADER]).toBeUndefined();
    expect(seen?.headers.cookie).toBeUndefined();
    expect(seen?.headers.origin).toBeUndefined();
    expect(seen?.headers['x-forwarded-for']).toBe(pageClientAddress('person-1'));
    expect(seen?.headers.accept).toBe('text/css');
  });

  it('2.10: a preview is read only, and only its capability path crosses (negative controls)', async () => {
    const cap = `${'e'.repeat(80)}.${'s'.repeat(43)}`;
    const base = `/pf/0b3a8c8e-4c1f-4a6e-9a43-1d2f3e4a5b6c/c/${cap}`;
    expect((await exchange(direct(door), `${base}/__cc/storage`, { method: 'PUT' })).status).toBe(403);
    expect((await exchange(direct(door), `${base}/x`, { method: 'POST' })).status).toBe(403);
    expect((await exchange(direct(door), '/pf/0b3a8c8e-4c1f-4a6e-9a43-1d2f3e4a5b6c/')).status).toBe(404);
    expect((await exchange(direct(door), `${base}/../../../v1/lan`)).status).toBe(400);
    expect((await exchange(direct(door), `${base}/a%2Fb`)).status).toBe(400);
    expect(engine.seen).toEqual([]);
  });

  it('writes an event stream on as the engine writes it (the second event waits for the first to arrive)', async () => {
    const chunks: string[] = [];
    const answer = await exchange(direct(door), '/v1/stream', {
      onChunk: (chunk) => {
        chunks.push(chunk);
        // The engine writes its second event only once the first reached the browser end: a door that buffered the
        // answer would never get here, and the test would time out.
        if (chunk.includes('one')) engine.release();
      },
    });
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe('text/event-stream');
    expect(answer.headers['content-encoding']).toBeUndefined();
    expect(chunks[0]).toBe('data: one\n\n');
    expect(answer.body).toBe('data: one\n\ndata: two\n\n');
  });

  it('forwards the realtime upgrade with the token and the press key, and refuses any other', async () => {
    const got = await upgrade(direct(door), '/v1/realtime');
    expect(got.startsWith('HTTP/1.1 101')).toBe(true);
    expect(got).toContain('echo:ping');
    const seen = engine.seen.find((entry) => entry.method === 'UPGRADE');
    expect(seen?.url).toBe('/v1/realtime');
    expect(seen?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(seen?.headers[PERSON_PRESS_HEADER]).toBe(personPressHeaders()[PERSON_PRESS_HEADER]);
    expect(await upgrade(direct(door), '/v1/lan')).toMatch(/^HTTP\/1\.1 403/);
    expect(await upgrade(direct(door), '/v1/conversations')).toMatch(/^HTTP\/1\.1 403/);
    expect(engine.seen.filter((entry) => entry.method === 'UPGRADE')).toHaveLength(1);
  });

  it('answers engine-unavailable while the engine is not serving', async () => {
    const early = createPageDoor({ engineUrl: () => null, engineToken: TOKEN, log: quiet });
    const answer = await exchange(direct(early), '/v1/conversations');
    expect(answer.status).toBe(503);
    expect(JSON.parse(answer.body)).toEqual({ error: 'engine-unavailable' });
  });

  it('ends a connection idle between requests', async () => {
    const short = createPageDoor({ engineUrl: () => engine.url, engineToken: TOKEN, log: quiet, idleMs: 50 });
    const [, server] = duplexPair();
    short.accept(server, { tunnelId: id(1), agentId: 'p', kind: 'page' });
    expect(short.open).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(server.destroyed).toBe(true);
    expect(short.open).toBe(0);
  });
});

/**
 * The hub's end of page tunnels, by hand: opens a tunnel down, turns a Duplex's writes into `data` frames down and the
 * app's `data` items up into the Duplex's reads, and grants credit back as the hub's plugin would.
 */
function fakeHub(tunnels: HubTunnels) {
  const up: AppLinkWorkerTunnelUpItem[] = [];
  const ends = new Map<string, { stream: Duplex; seq: number; received: number }>();
  const send = async (items: readonly AppLinkWorkerTunnelUpItem[]) => {
    await Promise.resolve();
    up.push(...items);
    for (const item of items) {
      const end = ends.get(item.tunnelId);
      if (end === undefined) continue;
      if (item.type === 'workerTunnel.data') {
        const bytes = workerTunnelBytes(item.data);
        end.stream.push(Buffer.from(bytes));
        end.received += bytes.byteLength;
        if (end.received >= 64 * 1024) {
          tunnels.onFrame({ type: 'workerTunnel.credit', tunnelId: item.tunnelId, bytes: end.received });
          end.received = 0;
        }
      }
      if (item.type === 'workerTunnel.end') end.stream.push(null);
      if (item.type === 'workerTunnel.close') end.stream.destroy();
    }
  };
  let n = 0;
  const open = (kind: 'page' | 'socket' = 'page'): Duplex => {
    n += 1;
    const tunnelId = id(n);
    const stream = new Duplex({
      read: () => undefined,
      write: (chunk: Buffer, _encoding, done) => {
        const end = ends.get(tunnelId);
        if (end === undefined) {
          done();
          return;
        }
        for (const data of workerTunnelChunks(chunk)) {
          end.seq += 1;
          tunnels.onFrame({ type: 'workerTunnel.data', tunnelId, seq: end.seq, data });
        }
        done();
      },
      final: (done) => {
        tunnels.onFrame({ type: 'workerTunnel.end', tunnelId });
        done();
      },
    });
    ends.set(tunnelId, { stream, seq: 0, received: 0 });
    tunnels.onFrame({
      type: 'workerTunnel.open',
      tunnelId,
      agentId: 'person-1',
      kind,
      window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
    });
    return stream;
  };
  return { up, send, open };
}

describe('page tunnels (hub API 2.8)', () => {
  let engine: Engine;
  beforeEach(async () => {
    engine = await startEngine();
  });
  afterEach(async () => {
    await engine.close();
  });

  const pageTunnels = (door: PageDoor | null, accepting = true) =>
    new HubTunnels({
      kinds: 'page',
      limits: { perLink: 64, perAgent: null },
      accepting: () => accepting,
      door: () => door,
      log: quiet,
    });

  it('carries the UI’s calls through the link into the page door, end to end', async () => {
    const door = createPageDoor({ engineUrl: () => engine.url, engineToken: TOKEN, log: quiet });
    const tunnels = pageTunnels(door);
    const hub = fakeHub(tunnels);
    tunnels.connect(hub.send, true);
    const small = await exchange(() => hub.open(), '/v1/models');
    expect(small.status).toBe(200);
    expect(JSON.parse(small.body)).toEqual({ ok: true, url: '/v1/models' });
    // An answer larger than the first window: credit flows back and the whole answer arrives.
    const big = await exchange(() => hub.open(), '/v1/big');
    expect(big.status).toBe(200);
    expect(big.body.length).toBe(900 * 1024);
    expect(engine.seen.map((entry) => entry.url)).toEqual(['/v1/models', '/v1/big']);
    expect(hub.up.find((item) => item.type === 'workerTunnel.opened')).toMatchObject({
      window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
    });
    door.closeAll();
  });

  it('merges an answer’s small writes into few data items', async () => {
    const door = createPageDoor({ engineUrl: () => engine.url, engineToken: TOKEN, log: quiet });
    const tunnels = pageTunnels(door);
    const hub = fakeHub(tunnels);
    tunnels.connect(hub.send, true);
    await exchange(() => hub.open(), '/v1/models');
    // The answer's head, its chunk-size line, the body and the trailer are several writes: they ride at most two items
    // (the first goes at once, the rest join while it is in flight).
    expect(hub.up.filter((item) => item.type === 'workerTunnel.data').length).toBeLessThanOrEqual(2);
    door.closeAll();
  });

  // The negative control: the same open, on a link that did not agree `hostedUi`.
  it('a page tunnel without hostedUi agreed is refused: nothing reaches the door or the engine', async () => {
    let handed = 0;
    const door = { accept: () => (handed += 1) };
    const pages = pageTunnels(door as unknown as PageDoor);
    const hub = fakeHub(pages);
    pages.connect(hub.send, false);
    hub.open();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(handed).toBe(0);
    expect(hub.up).toEqual([]);
    // The runner then hands a page open to the worker tunnels, which refuse a page kind `no-route` when they are
    // agreed (and stay silent when they are not), so the hub does not wait for its open to time out.
    const workers = new HubTunnels({ accepting: () => true, door: () => door, log: quiet });
    expect(tunnelsFor({ type: 'workerTunnel.open', kind: 'page' }, workers, pages)).toBe(workers);
    const workerHub = fakeHub(workers);
    workers.connect(workerHub.send, true);
    workerHub.open('page');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workerHub.up).toEqual([{ type: 'workerTunnel.close', tunnelId: id(1), reason: 'no-route' }]);
    expect(handed).toBe(0);
    expect(engine.seen).toEqual([]);
  });

  it('a worker kind never reaches the page door, and the switch off refuses not-accepting', async () => {
    let handed = 0;
    const door = { accept: () => (handed += 1) } as unknown as PageDoor;
    const pages = pageTunnels(door);
    const hub = fakeHub(pages);
    pages.connect(hub.send, true);
    hub.open('socket');
    const off = pageTunnels(door, false);
    const offHub = fakeHub(off);
    off.connect(offHub.send, true);
    offHub.open();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(hub.up).toEqual([{ type: 'workerTunnel.close', tunnelId: id(1), reason: 'no-route' }]);
    expect(offHub.up).toEqual([{ type: 'workerTunnel.close', tunnelId: id(1), reason: 'not-accepting' }]);
    expect(handed).toBe(0);
  });

  it('routes a page open to the page tunnels only when they agreed, and every other frame by tunnel id', () => {
    const pages = pageTunnels(null);
    const workers = new HubTunnels({ accepting: () => true, door: () => null, log: quiet });
    pages.connect(() => Promise.resolve(), true);
    expect(tunnelsFor({ type: 'workerTunnel.open', kind: 'page' }, workers, pages)).toBe(pages);
    expect(tunnelsFor({ type: 'workerTunnel.open', kind: 'socket' }, workers, pages)).toBe(workers);
    expect(tunnelsFor({ type: 'workerTunnel.data', tunnelId: id(7) }, workers, pages)).toBe(workers);
  });
});
