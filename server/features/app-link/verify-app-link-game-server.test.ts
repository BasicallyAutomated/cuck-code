/**
 * verify-app-link-game-server (P.10, the app's half; cc354): a Game HUB test run's game server served by the
 * person's own linked app. The real local engine (`startServer(config, LOCAL_MODULES)`: MODE=local on SQLite, the
 * sandbox ON, bubblewrap from this machine) linked to the stand-in hub (./testing/stand-in-hub.ts) with capability
 * `gameServers`; the hub's end of the player sockets is the SDK's own `AppLinkGameServerHubRelay`, behind a plain TCP
 * "player door" per run (what AutoHUB's `/p/<pageId>/ws` does), and the players are real WebSockets (`ws`).
 *
 *   §1  `testRun.gameServer.open` checks and holds the run; nothing starts until a player connects
 *   §2  a player's WebSocket echo round-trips through the link (a small message, then one of 200 KB: four 64 KiB
 *       frames and a tail each way); the server's process tree runs in the sandbox, which reaches nothing (a connect
 *       to the hub's port from inside is refused)
 *   §3  `testRun.gameServer.close` kills the server's whole process tree (the game and the child it started), the
 *       player hears `stopped`, and the loopback port the server was reached on is free
 *   §4  refusals: another person's project (`not_found`), this machine's ceiling None (`ceiling`), the player cap
 *       exceeded (503: at the relay, and as the WebSocket's HTTP answer)
 *   §5  the app closes with a run open and a player connected: the server's processes are gone, and the hub answers
 *       its own callers `app-offline` (the request and a new player)
 *
 * Mutants, each caught by its check: `owner check skipped` (§4's other person's project opens) and `cap ignored`
 * (GameServers widening the caps: §4's second player joins).
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, connect, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  APP_OFFLINE,
  AppLinkGameServerHubRelay,
  AppLinkGameServerRefused,
  type AppLinkGameServerClosed,
  type AppLinkGameServerState,
  type AppLinkHubRequest,
  type AppLinkJson,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus, CodeProject } from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { LOCAL_MODULES } from '../index.ts';
import { hostFingerprint } from '../machines/pairing.ts';
import type { GameHost } from '../previews/game-host.ts';
import { GameServers, MAX_PLAYERS, MAX_SECONDS } from '../previews/multiplayer.ts';
import { previewsDb } from '../previews/repo.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { sandboxTool } from '../sessions/local-sandbox.ts';
import { gameServerLinkFor, gameServerSeams, resetGameServerSeams } from './ops/game-server.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';

const TOKEN = randomUUID().replaceAll('-', '');
const GAME_PORT = 7777;

/** The project's game server: a WebSocket echo server written by hand (no node_modules in the sandbox). */
const GAME = String.raw`
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
const [marker, hubPort] = process.argv.slice(2);
// A child of its own, so a stop must take the whole tree.
spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)', marker], { stdio: 'ignore' });
const server = createServer((_req, res) => res.writeHead(426).end());
server.on('upgrade', (req, socket) => {
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const send = (op, payload) => {
    const n = payload.length;
    let head;
    if (n < 126) head = Buffer.from([0x80 | op, n]);
    else if (n < 65536) head = Buffer.from([0x80 | op, 126, n >> 8, n & 255]);
    else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    socket.write(Buffer.concat([head, payload]));
  };
  const probe = () => {
    const c = connect(Number(hubPort), '127.0.0.1');
    c.once('connect', () => { c.destroy(); send(1, Buffer.from('net:open')); });
    c.once('error', () => send(1, Buffer.from('net:refused')));
  };
  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 15;
      let len = buf[1] & 127;
      let at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
      const masked = (buf[1] & 128) !== 0;
      const mask = masked ? buf.subarray(at, at + 4) : null;
      if (masked) at += 4;
      if (buf.length < at + len) return;
      const payload = Buffer.from(buf.subarray(at, at + len));
      if (mask !== null) for (let i = 0; i < len; i += 1) payload[i] ^= mask[i & 3];
      buf = buf.subarray(at + len);
      if (op === 8) { socket.end(); return; }
      if (op === 9) { send(10, payload); continue; }
      if (op === 1) {
        const text = payload.toString();
        if (text === 'probe') probe();
        else send(1, Buffer.from('echo:' + text));
      }
    }
  });
  socket.on('error', () => {});
});
server.listen(Number(process.env.PORT), '127.0.0.1');
`;

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

/** The pids on this machine whose command line names `marker` (inside the sandbox's pid namespace or not). */
function pidsNaming(marker: string): number[] {
  const pids: number[] = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      if (readFileSync(`/proc/${entry}/cmdline`, 'utf8').includes(marker)) pids.push(Number(entry));
    } catch {
      // gone meanwhile
    }
  }
  return pids;
}

const portAnswers = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });

describe('verify-app-link-game-server (P.10: a test run’s game server over the link)', () => {
  let dir: string;
  let hub: StandInHub;
  let server: RunningServer | null = null;
  let own: CodeProject;
  let other: CodeProject;
  let relay: AppLinkGameServerHubRelay;
  const doors: Server[] = [];
  /** The loopback ports the app reached each started server on (the recording host below). */
  const exposed: number[] = [];
  const ownMarker = `cc354-game-${randomUUID()}`;

  const DEFAULT_HOST = gameServerSeams.host;
  const recordingHost = (sandbox: Parameters<typeof gameServerSeams.host>[0]): GameHost => {
    const host = DEFAULT_HOST(sandbox);
    return {
      ...host,
      async connect(port) {
        const socket = (await host.connect(port)) as Socket;
        if (socket.remotePort !== undefined && !exposed.includes(socket.remotePort)) exposed.push(socket.remotePort);
        return socket;
      },
    };
  };

  const services = () => (server as RunningServer).built.services;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  async function local<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${(server as RunningServer).url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: (text === '' ? null : JSON.parse(text)) as T };
  }

  /** The hub asking its linked app, as the plugin does: `app-offline` when the app has no stream open. */
  async function hubAsk(
    request: AppLinkHubRequest,
  ): Promise<{ ok: true; result: AppLinkJson } | { ok: false; code: string }> {
    if (hub.openStreams === 0) return { ok: false, code: APP_OFFLINE };
    const reply = await hub.ask(request, 20_000);
    if (reply.type !== 'reply') throw new Error('not a reply');
    return reply.ok ? { ok: true, result: reply.result } : { ok: false, code: reply.error.code };
  }
  async function opened(request: AppLinkHubRequest): Promise<AppLinkGameServerState> {
    const answer = await hubAsk(request);
    if (!answer.ok) throw new Error(`refused: ${answer.code}`);
    return answer.result as unknown as AppLinkGameServerState;
  }
  async function refusal(request: AppLinkHubRequest): Promise<string> {
    const answer = await hubAsk(request);
    if (answer.ok) throw new Error(`answered: ${JSON.stringify(answer.result).slice(0, 200)}`);
    return answer.code;
  }

  /** The hub's player door for a run: each TCP connection becomes one relayed player socket. */
  async function door(runId: string): Promise<number> {
    const listener = createServer((socket) => {
      socket.pause();
      socket.on('error', () => undefined);
      relay
        .connect(runId, {
          onData: (bytes) => socket.write(bytes),
          onClose: () => socket.destroy(),
        })
        .then((connection) => {
          socket.on('data', (chunk: Buffer) => {
            connection.write(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          });
          socket.on('close', () => {
            connection.close();
          });
          socket.resume();
        })
        .catch((error: unknown) => {
          const status = error instanceof AppLinkGameServerRefused ? error.httpStatus : 502;
          socket.end(`HTTP/1.1 ${String(status)} Refused\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
        });
    });
    await new Promise<void>((done) => listener.listen(0, '127.0.0.1', done));
    doors.push(listener);
    return (listener.address() as AddressInfo).port;
  }

  /** A player: a WebSocket through the door; resolves when open, or with the HTTP status it was refused with. */
  function player(port: number): Promise<{ ws: WebSocket } | { refused: number }> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/`);
      ws.once('open', () => {
        resolve({ ws });
      });
      ws.once('unexpected-response', (_request, response) => {
        resolve({ refused: response.statusCode ?? 0 });
        ws.terminate();
      });
      ws.once('error', (error) => {
        reject(error);
      });
    });
  }
  async function joined(port: number): Promise<WebSocket> {
    const result = await player(port);
    if (!('ws' in result)) throw new Error(`the player was refused ${String(result.refused)}`);
    return result.ws;
  }
  const say = (ws: WebSocket, text: string): Promise<string> =>
    new Promise((resolve) => {
      ws.once('message', (data: Buffer) => {
        resolve(data.toString());
      });
      ws.send(text);
    });

  async function addGameServer(projectId: string, marker: string, maxPlayers: number): Promise<void> {
    const now = new Date();
    await previewsDb(services().db)
      .insertInto('preview_pages')
      .values({
        id: randomUUID(),
        project_id: projectId,
        name: 'Game',
        current_version: null,
        share_mode: 'people',
        password_hash: null,
        mp_command: JSON.stringify(['node', 'game.mjs', marker, new URL(hub.url).port]),
        mp_port: GAME_PORT,
        mp_max_players: maxPlayers,
        mp_time_seconds: 600,
        mp_machine_id: null,
        mp_machine_folder: null,
        mp_machine_user: null,
        created_by: LOCAL_USER_ID,
        created_at: now,
        updated_at: now,
      })
      .execute();
    const folder = await folderOfProject(services(), projectId);
    if (folder === null) throw new Error('no folder');
    await writeFile(join(folder, 'game.mjs'), GAME);
  }

  beforeAll(async () => {
    // The proof is the sandbox's: a machine without a working bubblewrap fails here, by name.
    expect(await sandboxTool(), 'this machine has no working bubblewrap').not.toBeNull();
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-game-server-'));
    appLinkSeams.reconnectDelayMs = () => 40;
    gameServerSeams.host = recordingHost;
    hub = new StandInHub({
      apiVersion: '2.1',
      heartbeatMs: 150,
      capabilities: ['projects', 'sessions', 'machines', 'rows', 'transfers', 'api', 'events', 'gameServers'],
    });
    await hub.start();
    relay = new AppLinkGameServerHubRelay({ send: (frame) => hub.sendFrame(frame), connectTimeoutMs: 40_000 });
    hub.onGameServerItem = (item) => {
      relay.onItem(item);
    };
    const file = join(dir, 'local.db');
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${file}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'on',
    });
    server = await startServer(config, LOCAL_MODULES);
    own = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Game', source: { kind: 'empty' } })).json;
    other = (await local<CodeProject>('POST', '/v1/code/projects', { name: 'Theirs', source: { kind: 'empty' } })).json;
    await addGameServer(own.id, ownMarker, 4);
    await addGameServer(other.id, `cc354-theirs-${randomUUID()}`, 4);
    // Another person's project (as a database from before local-only, or a copied app folder, can hold).
    const db = services().db.$extendTables<{
      users: { id: string; email: string; email_normalized: string; display_name: string };
      code_projects: { id: string; scope: string; org_id: string | null; owner_id: string | null };
    }>();
    const someone = randomUUID();
    await db
      .insertInto('users')
      .values({
        id: someone,
        email: 'someone@example.test',
        email_normalized: 'someone@example.test',
        display_name: 'Someone',
      })
      .execute();
    await db
      .updateTable('code_projects')
      .set({ scope: 'personal', org_id: null, owner_id: someone })
      .where('id', '=', other.id)
      .execute();
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until(
      'connected',
      async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json.state === 'connected',
    );
    expect((await local<AppLinkStatus>('GET', '/v1/app-link')).json.capabilities).toContain('gameServers');
  }, 90_000);

  afterAll(async () => {
    resetAppLinkSeams();
    resetGameServerSeams();
    if (server !== null) await server.stop();
    for (const listener of doors) listener.close();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    resetGameServerSeams();
    gameServerSeams.host = recordingHost;
  });

  // ── the checks (the refusals also run under their mutants) ──

  async function checkOwnerRefusal(): Promise<void> {
    const runId = `run-theirs-${randomUUID()}`;
    expect(await refusal({ op: 'testRun.gameServer.open', runId, projectId: other.id, maxPlayers: 2 })).toBe(
      'not_found',
    );
    expect(gameServerLinkFor(services()).runs).not.toContain(runId);
  }

  async function checkCap(): Promise<void> {
    const runId = `run-cap-${randomUUID()}`;
    const state = await opened({ op: 'testRun.gameServer.open', runId, projectId: own.id, maxPlayers: 1 });
    expect(state.maxPlayers).toBe(1);
    const port = await door(runId);
    const first = await joined(port);
    try {
      expect(await say(first, 'first')).toBe('echo:first');
      // At the relay: the app's answer is a 503 refusal.
      const refused = await relay.connect(runId, { onData: () => undefined, onClose: () => undefined }).then(
        (connection) => {
          connection.close();
          return 0;
        },
        (error: unknown) => (error instanceof AppLinkGameServerRefused ? error.httpStatus : -1),
      );
      expect(refused).toBe(503);
      // As the player sees it: the WebSocket upgrade answered 503.
      const second = await player(port);
      expect(second).toEqual({ refused: 503 });
    } finally {
      first.terminate();
      await opened({ op: 'testRun.gameServer.close', runId }).catch(() => undefined);
    }
  }

  it('§1–§3 open, a WebSocket echo through the link, close kills the tree and frees the port', async () => {
    const runId = `run-${randomUUID()}`;
    const state = await opened({ op: 'testRun.gameServer.open', runId, projectId: own.id, maxPlayers: 8 });
    // The lobby asked for 8; the page allows 4.
    expect(state).toMatchObject({ runId, projectId: own.id, running: false, players: 0, maxPlayers: 4 });
    expect(pidsNaming(ownMarker)).toEqual([]);
    // Opening it again is the same run.
    expect(await opened({ op: 'testRun.gameServer.open', runId, projectId: own.id, maxPlayers: 8 })).toMatchObject({
      runId,
      running: false,
    });
    expect(await refusal({ op: 'testRun.gameServer.open', runId, projectId: other.id, maxPlayers: 2 })).toBe(
      'run-conflict',
    );

    const port = await door(runId);
    const ws = await joined(port);
    const wsClosed = new Promise<void>((done) =>
      ws.once('close', () => {
        done();
      }),
    );
    expect(await say(ws, 'hello')).toBe('echo:hello');
    const big = 'x'.repeat(200_000);
    expect(await say(ws, big)).toBe(`echo:${big}`);
    // The sandbox reaches nothing: the hub's own port is not there from inside.
    expect(await say(ws, 'probe')).toBe('net:refused');
    expect(await portAnswers(Number(new URL(hub.url).port))).toBe(true); // (it IS there from outside)

    const running = await opened({ op: 'testRun.gameServer.state', runId });
    expect(running).toMatchObject({ running: true, players: 1 });
    // The game and the child it started both run.
    await until('the game and its child run', () => pidsNaming(ownMarker).length >= 2);
    const reachedOn = exposed.at(-1);
    expect(reachedOn).toBeDefined();
    expect(await portAnswers(reachedOn as number)).toBe(true);
    // The relay saw frames numbered and none refused.
    expect(relay.refusals).toEqual([]);
    expect(relay.openConnections).toBe(1);

    const closed = await hubAsk({ op: 'testRun.gameServer.close', runId });
    expect(closed).toEqual({ ok: true, result: { runId, closed: true } satisfies AppLinkGameServerClosed });
    await wsClosed;
    // The whole tree is gone, and the port it was reached on is free.
    await until('the game’s process tree is gone', () => pidsNaming(ownMarker).length === 0);
    expect(await portAnswers(reachedOn as number)).toBe(false);
    expect(relay.openConnections).toBe(0);
    expect(gameServerLinkFor(services()).runs).not.toContain(runId);
    expect(await refusal({ op: 'testRun.gameServer.state', runId })).toBe('unknown-run');
    // Closing again is a no-op.
    expect(await hubAsk({ op: 'testRun.gameServer.close', runId })).toEqual({
      ok: true,
      result: { runId, closed: false },
    });
  }, 90_000);

  it('§4 refusals: another person’s project, the ceiling None, the player cap (503)', async () => {
    await checkOwnerRefusal();
    // This machine's ceiling at None (its machine row, as Settings › Machines sets it).
    const machines = services().db.$extendTables<{
      machines: {
        id: string;
        owner_id: string;
        name: string;
        os: string;
        arch: string;
        tool_host_version: string;
        protocol: string;
        fingerprint: string;
        ceiling: string;
      };
    }>();
    await machines
      .insertInto('machines')
      .values({
        id: 'this-machine',
        owner_id: LOCAL_USER_ID,
        name: 'This computer',
        os: 'linux',
        arch: 'x64',
        tool_host_version: '1',
        protocol: '1.3',
        fingerprint: hostFingerprint(),
        ceiling: 'none',
      })
      .execute();
    try {
      expect(
        await refusal({
          op: 'testRun.gameServer.open',
          runId: `run-${randomUUID()}`,
          projectId: own.id,
          maxPlayers: 2,
        }),
      ).toBe('ceiling');
    } finally {
      await machines.updateTable('machines').set({ ceiling: 'sandbox' }).where('id', '=', 'this-machine').execute();
    }
    expect(
      (
        await opened({
          op: 'testRun.gameServer.open',
          runId: `run-ok-${randomUUID()}`,
          projectId: own.id,
          maxPlayers: 2,
        })
      ).running,
    ).toBe(false);
    await checkCap();
    await until('the cap run’s tree is gone', () => pidsNaming(ownMarker).length === 0);
    expect(await refusal({ op: 'testRun.gameServer.open', runId: 'run-bad', projectId: own.id, maxPlayers: 0 })).toBe(
      'invalid',
    );
  }, 90_000);

  it('mutant: the owner check skipped is caught', async () => {
    gameServerSeams.ownerCheck = () => false;
    // The other person's project opens: the refusal check fails on the answer it got.
    await expect(checkOwnerRefusal()).rejects.toThrow(/answered: .*"running":false/);
  }, 60_000);

  it('mutant: the cap ignored is caught', async () => {
    gameServerSeams.servers = (now) =>
      new (class extends GameServers {
        protected override capsOf(): { maxPlayers: number; timeLimitSeconds: number } {
          return { maxPlayers: MAX_PLAYERS, timeLimitSeconds: MAX_SECONDS };
        }
      })(now);
    // The second player gets in: the relay's 503 check fails on the open connection it got instead (0).
    await expect(checkCap()).rejects.toThrow(/expected \+?0 to be 503/);
    await until('the mutant run’s tree is gone', () => pidsNaming(ownMarker).length === 0);
  }, 60_000);

  it('§5 the app closes: its game servers stop, and the hub answers app-offline', async () => {
    const runId = `run-${randomUUID()}`;
    await opened({ op: 'testRun.gameServer.open', runId, projectId: own.id, maxPlayers: 4 });
    const port = await door(runId);
    const ws = await joined(port);
    expect(await say(ws, 'still here')).toBe('echo:still here');
    await until('the game runs', () => pidsNaming(ownMarker).length >= 2);
    const wsClosed = new Promise<void>((done) =>
      ws.once('close', () => {
        done();
      }),
    );
    await (server as RunningServer).stop();
    server = null;
    await until('the app’s stream is gone', () => hub.openStreams === 0);
    relay.linkLost();
    await wsClosed;
    await until('the game’s process tree is gone with the app', () => pidsNaming(ownMarker).length === 0);
    expect(await refusal({ op: 'testRun.gameServer.state', runId })).toBe(APP_OFFLINE);
    expect(await player(port)).toEqual({ refused: 503 });
  }, 90_000);
});
