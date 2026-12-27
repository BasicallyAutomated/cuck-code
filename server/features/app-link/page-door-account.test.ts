/**
 * The page door lets the device's organisation choice through (accounts phase 2d; ./page-door.ts, core/http/client-ip.ts
 * › `crossesForwarder`): `x-cuck-account` reaches the engine unchanged, on a request and on the realtime upgrade, and
 * every other `x-cuck-*` the tunnel sends is still dropped (no person, no forwarder mark, no press of its own). A real
 * engine stand-in on loopback and a connection straight into the door, as in ./page-door.test.ts.
 */
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { duplexPair, type Duplex } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { personPressHeaders, PERSON_PRESS_HEADER } from '../../core/auth/person-press.ts';
import { forwardedPersonOf } from '../../core/http/client-ip.ts';
import { createPageDoor, type PageDoor } from './page-door.ts';

const TOKEN = 'launch-token-for-the-test';
const quiet = { debug: () => undefined, warn: () => undefined };
const ORG = '4f0c8a52-1d6e-4b7a-9c3e-0a1b2c3d4e5f';

/** What the tunnel sends of its own besides the choice: every one must be dropped. */
const FORGED: Readonly<Record<string, string>> = {
  'x-cuck-signed-in': 'someone-else',
  'x-cuck-sign-in': 'forged-sign-in',
  'x-cuck-forwarded-by': 'f'.repeat(64),
  'x-cuck-user': 'someone-else',
  [PERSON_PRESS_HEADER]: 'forged',
};

interface Seen {
  readonly kind: 'request' | 'upgrade';
  readonly headers: IncomingMessage['headers'];
}

async function startEngine() {
  const seen: Seen[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((req, res) => {
    seen.push({ kind: 'request', headers: req.headers });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    seen.push({ kind: 'upgrade', headers: req.headers });
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    seen,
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

function connectTo(door: PageDoor): () => Duplex {
  return () => {
    const [client, server] = duplexPair();
    door.accept(server, { tunnelId: `wt_${'A'.repeat(22)}`, agentId: 'person-1', kind: 'page' });
    return client;
  };
}

function get(connect: () => Duplex, path: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: 'page.invalid', path, headers, createConnection: connect }, (res) => {
      res.resume();
      res.on('end', () => {
        resolve(res.statusCode ?? 0);
      });
    });
    req.on('error', reject);
    req.end();
  });
}

/** Sends an upgrade and resolves once the engine's 101 comes back. */
function upgrade(connect: () => Duplex, path: string, headers: Record<string, string>): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect();
    let got = '';
    socket.on('data', (chunk: Buffer) => {
      got += chunk.toString('utf8');
      if (got.includes('\r\n\r\n')) resolve(got);
    });
    const extra = Object.entries(headers)
      .map(([name, value]) => `${name}: ${value}\r\n`)
      .join('');
    socket.write(
      `GET ${path} HTTP/1.1\r\nHost: page.invalid\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
        `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n${extra}\r\n`,
    );
  });
}

describe("the page door and the device's organisation choice (accounts phase 2d)", () => {
  let engine: Awaited<ReturnType<typeof startEngine>>;
  let door: PageDoor;
  beforeEach(async () => {
    engine = await startEngine();
    door = createPageDoor({ engineUrl: () => engine.url, engineToken: TOKEN, log: quiet });
  });
  afterEach(async () => {
    door.closeAll();
    await engine.close();
  });

  const expectOnlyTheChoice = (headers: IncomingMessage['headers']) => {
    expect(headers['x-cuck-account']).toBe(ORG);
    expect(headers['x-cuck-signed-in']).toBeUndefined();
    expect(headers['x-cuck-sign-in']).toBeUndefined();
    expect(headers['x-cuck-user']).toBeUndefined();
    expect(headers['x-cuck-forwarded-by']).not.toBe(FORGED['x-cuck-forwarded-by']);
    expect(forwardedPersonOf(headers)).toBeNull();
    expect(headers[PERSON_PRESS_HEADER]).toBe(personPressHeaders()[PERSON_PRESS_HEADER]);
    expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
  };

  it('a request keeps x-cuck-account and loses every other x-cuck-*', async () => {
    expect(await get(connectTo(door), '/v1/organizations/mine', { ...FORGED, 'x-cuck-account': ORG })).toBe(200);
    const seen = engine.seen.at(-1);
    expect(seen?.kind).toBe('request');
    expectOnlyTheChoice(seen?.headers ?? {});
  });

  it('so does the realtime upgrade, which may also name it in its URL', async () => {
    const answer = await upgrade(connectTo(door), `/v1/realtime?account=${ORG}`, { ...FORGED, 'x-cuck-account': ORG });
    expect(answer.startsWith('HTTP/1.1 101')).toBe(true);
    const seen = engine.seen.at(-1);
    expect(seen?.kind).toBe('upgrade');
    expectOnlyTheChoice(seen?.headers ?? {});
  });

  it('control: without the choice the engine hears none', async () => {
    expect(await get(connectTo(door), '/v1/organizations/mine', { ...FORGED })).toBe(200);
    expect(engine.seen.at(-1)?.headers['x-cuck-account']).toBeUndefined();
  });
});
