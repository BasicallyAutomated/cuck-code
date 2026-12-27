/**
 * A Game HUB test run's game server, served by the person's own linked app (ledger P.10, the app's half; DESIGN §
 * Hosting browser projects as Front Pages, level 3, "the project's own server"). Capability `gameServers` (both sides
 * offer it; without it the hub sends none of this and answers its own people `app-unsupported`).
 *
 * When a test run at the hub uses the person's linked app (not an agent), the hub asks the app to serve the project's
 * multiplayer game server, then carries every player's socket to it over the link. The app runs the server in its
 * local sandbox (network `none`, its ONE port reached only through the app) with A2c.4's life and caps: it starts when
 * the first player connects and stops when the last one leaves; a join past the cap is refused 503; at the time cap
 * the server is killed and every player disconnected. Stopping it kills its whole process tree and frees the port.
 *
 *   request frames down (answered with `reply` items, like every other op):
 *     testRun.gameServer.open    the run is open at the hub: check the project and get ready (nothing starts yet)
 *     testRun.gameServer.state   what the run's server is doing now
 *     testRun.gameServer.close   the run ended at the hub: the server is stopped, every player disconnected
 *
 *   player sockets (frames down, items up; each connection numbered by the hub, `seq` 1, 2, … per direction):
 *     gameServer.connect     down  a player joined: the app connects it to the server (starting it if needed)
 *     gameServer.connection  up    the app's answer: `open`, or `refused` with an HTTP status (503 full or not up,
 *                                  404 no such run) and the reason, which the hub hands to the player as it is
 *     gameServer.data        both  the socket's raw bytes, base64, at most APP_LINK_GAME_SERVER_FRAME_BYTES decoded
 *                                  (A0.4's shared 64 KiB frame), the next `seq` of that connection and direction
 *     gameServer.close       both  that side ended the connection (`reason`); the other side forgets it, no answer
 *
 * The bytes are the player's raw TCP stream to the server's port (its WebSocket upgrade included), exactly what a
 * Front Page's `/p/<pageId>/ws` port forward carries: the hub never parses them. A frame out of order, seen twice or
 * over the ceiling ends that connection (`checkGameServerFrame`), with a `gameServer.close` reason `protocol`.
 *
 * The app refuses `open` (reply `ok: false`, `error.code`):
 *   invalid         a malformed request
 *   not_found       no such project here, a project the person hid from the hub, or one that is not the person's own
 *   ceiling         this machine's ceiling is None (Settings › Machines): nothing runs here for the hub
 *   no-sandbox      this machine has no network-`none` sandbox (bubblewrap, Linux; off by LOCAL_SANDBOX=off)
 *   no-game-server  none of the project's published pages has a game server set (command and port)
 *   run-conflict    the run id is already open here for another project
 * and `state` / `close` of a run it does not hold answer `unknown-run` (a `close` of one it never opened is
 * `{ closed: false }`: idempotent). When the app is off or its link is down, the HUB answers its own callers
 * `app-offline` (./wire.ts), never a refusal of the app's.
 *
 * Self-contained like the rest of ./hub: WebCrypto and the platform's `btoa` / `atob` only (Node 24, browsers).
 */

/** The most bytes one `gameServer.data` frame carries, decoded (A0.4's shared 64 KiB frame). */
export const APP_LINK_GAME_SERVER_FRAME_BYTES = 64 * 1024;

/** How long the hub waits for `gameServer.connection` (a cold start waits for the server's port, up to 30 s). */
export const APP_LINK_GAME_SERVER_CONNECT_MS = 45_000;

/** The request ops this file adds. */
export const APP_LINK_GAME_SERVER_OPS = [
  'testRun.gameServer.open',
  'testRun.gameServer.state',
  'testRun.gameServer.close',
] as const;
export type AppLinkGameServerOp = (typeof APP_LINK_GAME_SERVER_OPS)[number];

export const isAppLinkGameServerOp = (op: string): op is AppLinkGameServerOp =>
  (APP_LINK_GAME_SERVER_OPS as readonly string[]).includes(op);

/** What the hub asks the app (request frames down). */
export type AppLinkGameServerRequest =
  | {
      readonly op: 'testRun.gameServer.open';
      /** The hub's run id: every frame of the run names it. */
      readonly runId: string;
      /** The app's own project id. */
      readonly projectId: string;
      /** The lobby's size: the server's player cap is the lower of this and the page's own. */
      readonly maxPlayers: number;
      /** Seconds the server may run at once; the page's own limit when absent (and never above it). */
      readonly timeLimitSeconds?: number;
      /** Which of the project's pages names the game server; the most recently changed one with a server when absent. */
      readonly pageId?: string;
    }
  | { readonly op: 'testRun.gameServer.state'; readonly runId: string }
  | { readonly op: 'testRun.gameServer.close'; readonly runId: string };

/** How a server's last run ended (A2c.4's ends, plus `closed`: the hub closed the run). */
export type AppLinkGameServerEnd = 'last-leave' | 'time-cap' | 'exited' | 'failed' | 'closed';

/** The reply to `open` and `state`. */
export interface AppLinkGameServerState {
  readonly runId: string;
  readonly projectId: string;
  /** The page whose game server this is. */
  readonly pageId: string;
  /** Whether the server process runs now (it starts with the first player). */
  readonly running: boolean;
  readonly players: number;
  readonly maxPlayers: number;
  readonly timeLimitSeconds: number;
  readonly startedAt: string | null;
  readonly lastEnd: AppLinkGameServerEnd | null;
}

/** The reply to `close`. */
export interface AppLinkGameServerClosed {
  readonly runId: string;
  /** False: the app held no such run (already closed, or never opened). */
  readonly closed: boolean;
}

/** Why a player connection ended. */
export const APP_LINK_GAME_CLOSE_REASONS = [
  /** The player left (the hub's side). */
  'player',
  /** The game server closed the socket. */
  'server',
  /** The server stopped: the run was closed, its time cap hit, or it exited. */
  'stopped',
  /** The link dropped. */
  'link',
  /** A frame broke the rules (order, size, shape). */
  'protocol',
] as const;
export type AppLinkGameCloseReason = (typeof APP_LINK_GAME_CLOSE_REASONS)[number];

export interface AppLinkGameServerConnectFrame {
  readonly type: 'gameServer.connect';
  readonly runId: string;
  /** The hub's id for this player connection (unique per run). */
  readonly connectionId: string;
}

export interface AppLinkGameServerData {
  readonly type: 'gameServer.data';
  readonly runId: string;
  readonly connectionId: string;
  /** 1, 2, … per connection and direction. */
  readonly seq: number;
  /** Raw bytes, base64, at most APP_LINK_GAME_SERVER_FRAME_BYTES decoded. */
  readonly data: string;
}

export interface AppLinkGameServerClose {
  readonly type: 'gameServer.close';
  readonly runId: string;
  readonly connectionId: string;
  readonly reason: AppLinkGameCloseReason;
}

export type AppLinkGameServerConnection =
  | {
      readonly type: 'gameServer.connection';
      readonly runId: string;
      readonly connectionId: string;
      readonly status: 'open';
    }
  | {
      readonly type: 'gameServer.connection';
      readonly runId: string;
      readonly connectionId: string;
      readonly status: 'refused';
      /** 503: the game is full, or its server is not up; 404: no such run here. */
      readonly httpStatus: number;
      readonly reason: string;
    };

export type AppLinkGameServerDownFrame = AppLinkGameServerConnectFrame | AppLinkGameServerData | AppLinkGameServerClose;
export type AppLinkGameServerUpItem = AppLinkGameServerConnection | AppLinkGameServerData | AppLinkGameServerClose;

export type AppLinkGameFrameCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: 'malformed' | 'too-large' | 'out-of-order'; readonly message: string };

const ID = /^[\w.:-]{1,128}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const REASONS = new Set<string>(APP_LINK_GAME_CLOSE_REASONS);

const decodedBytes = (text: string): number => {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.floor((text.length * 3) / 4) - padding;
};

/**
 * Checks one game-server frame or item, either direction: well formed and, for `gameServer.data`, at most 64 KiB
 * decoded and the next of its connection's direction (`lastSeq`: the last one accepted, 0 for none).
 */
export function checkGameServerFrame(frame: unknown, lastSeq = 0): AppLinkGameFrameCheck {
  if (typeof frame !== 'object' || frame === null) return { ok: false, code: 'malformed', message: 'not an object' };
  const value = frame as Record<string, unknown>;
  if (typeof value['runId'] !== 'string' || !ID.test(value['runId']))
    return { ok: false, code: 'malformed', message: 'no run' };
  if (typeof value['connectionId'] !== 'string' || !ID.test(value['connectionId']))
    return { ok: false, code: 'malformed', message: 'no connection' };
  switch (value['type']) {
    case 'gameServer.connect':
      return { ok: true };
    case 'gameServer.connection': {
      const ok =
        value['status'] === 'open' ||
        (value['status'] === 'refused' &&
          typeof value['httpStatus'] === 'number' &&
          Number.isSafeInteger(value['httpStatus']) &&
          typeof value['reason'] === 'string');
      return ok ? { ok: true } : { ok: false, code: 'malformed', message: 'not a gameServer.connection item' };
    }
    case 'gameServer.close':
      return typeof value['reason'] === 'string' && REASONS.has(value['reason'])
        ? { ok: true }
        : { ok: false, code: 'malformed', message: 'not a gameServer.close frame' };
    case 'gameServer.data': {
      const data = value['data'];
      if (typeof data !== 'string' || data.length % 4 !== 0 || !BASE64.test(data))
        return { ok: false, code: 'malformed', message: 'the data is not base64' };
      if (decodedBytes(data) > APP_LINK_GAME_SERVER_FRAME_BYTES)
        return { ok: false, code: 'too-large', message: 'a game-server frame carries at most 64 KiB' };
      const seq = value['seq'];
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq !== lastSeq + 1)
        return { ok: false, code: 'out-of-order', message: `expected seq ${String(lastSeq + 1)}` };
      return { ok: true };
    }
    default:
      return { ok: false, code: 'malformed', message: 'not a game-server frame' };
  }
}

/** Whether a down frame or up item is one of this file's. */
export const isGameServerFrameType = (type: unknown): boolean =>
  type === 'gameServer.connect' ||
  type === 'gameServer.connection' ||
  type === 'gameServer.data' ||
  type === 'gameServer.close';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.byteLength; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

/** Bytes as `gameServer.data` payloads: base64, each at most APP_LINK_GAME_SERVER_FRAME_BYTES decoded, in order. */
export function gameServerChunks(bytes: Uint8Array): string[] {
  const chunks: string[] = [];
  for (let at = 0; at < bytes.byteLength; at += APP_LINK_GAME_SERVER_FRAME_BYTES) {
    chunks.push(toBase64(bytes.subarray(at, at + APP_LINK_GAME_SERVER_FRAME_BYTES)));
  }
  return chunks;
}

/** A `gameServer.data` payload's bytes (checked first with `checkGameServerFrame`). */
export function gameServerBytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

// ── the hub's end of the player sockets ──────────────────────────────────────────────────────────────────────────

/** A player connection the app refused (`httpStatus` 503 or 404), or that never got an answer (503). */
export class AppLinkGameServerRefused extends Error {
  override readonly name = 'AppLinkGameServerRefused';
  readonly httpStatus: number;
  constructor(httpStatus: number, reason: string) {
    super(reason);
    this.httpStatus = httpStatus;
  }
}

/** One player's socket as the hub holds it: write the player's bytes in, hear the server's bytes out. */
export interface AppLinkGameServerHubConnection {
  readonly runId: string;
  readonly connectionId: string;
  /** The player's bytes to the server (split into 64 KiB frames, numbered). */
  write(bytes: Uint8Array): void;
  /** The player left: the app is told (`reason` `player`). */
  close(): void;
}

export interface AppLinkGameServerHubListener {
  /** The server's bytes to the player, in order. */
  onData(bytes: Uint8Array): void;
  /** The connection ended (the app's reason, or `link` / `protocol` from here); called once. */
  onClose(reason: AppLinkGameCloseReason): void;
}

export interface AppLinkGameServerHubRelayOptions {
  /** Sends a frame down the app's stream (false or a throw: the app is not connected now). */
  readonly send: (frame: AppLinkGameServerDownFrame) => boolean;
  readonly newId?: () => string;
  readonly connectTimeoutMs?: number;
}

interface HubConnection {
  readonly runId: string;
  readonly listener: AppLinkGameServerHubListener;
  outSeq: number;
  inSeq: number;
  opened: boolean;
  done: boolean;
  answer: ((item: AppLinkGameServerConnection) => void) | null;
}

/**
 * The hub's end of every player socket of one app link (what AutoHUB's plugin builds its `/p/<pageId>/ws` and lobby
 * test-run players on): `connect` asks the app for a connection and resolves once it is open, `onItem` takes the
 * app's `gameServer.*` items as the batches arrive, and `linkLost` ends every connection when the app's stream goes.
 */
export class AppLinkGameServerHubRelay {
  readonly #options: AppLinkGameServerHubRelayOptions;
  readonly #connections = new Map<string, HubConnection>();
  /** Items refused (an unknown connection, out of order, too large), with why: the hub's log. */
  readonly refusals: { readonly connectionId: string; readonly code: string }[] = [];

  constructor(options: AppLinkGameServerHubRelayOptions) {
    this.#options = options;
  }

  get openConnections(): number {
    let open = 0;
    for (const connection of this.#connections.values()) if (connection.opened && !connection.done) open += 1;
    return open;
  }

  #send(frame: AppLinkGameServerDownFrame): boolean {
    try {
      return this.#options.send(frame);
    } catch {
      return false;
    }
  }

  /** Opens a player connection to the run's server; rejects with `AppLinkGameServerRefused`. */
  connect(runId: string, listener: AppLinkGameServerHubListener): Promise<AppLinkGameServerHubConnection> {
    const connectionId = (this.#options.newId ?? (() => crypto.randomUUID()))();
    const connection: HubConnection = {
      runId,
      listener,
      outSeq: 0,
      inSeq: 0,
      opened: false,
      done: false,
      answer: null,
    };
    this.#connections.set(connectionId, connection);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#connections.delete(connectionId);
        connection.done = true;
        this.#send({ type: 'gameServer.close', runId, connectionId, reason: 'player' });
        reject(new AppLinkGameServerRefused(503, 'The game server did not answer.'));
      }, this.#options.connectTimeoutMs ?? APP_LINK_GAME_SERVER_CONNECT_MS);
      connection.answer = (item) => {
        clearTimeout(timer);
        connection.answer = null;
        if (item.status === 'refused') {
          this.#connections.delete(connectionId);
          connection.done = true;
          reject(new AppLinkGameServerRefused(item.httpStatus, item.reason));
          return;
        }
        connection.opened = true;
        resolve({
          runId,
          connectionId,
          write: (bytes) => {
            if (connection.done) return;
            for (const data of gameServerChunks(bytes)) {
              connection.outSeq += 1;
              this.#send({ type: 'gameServer.data', runId, connectionId, seq: connection.outSeq, data });
            }
          },
          close: () => {
            if (connection.done) return;
            connection.done = true;
            this.#connections.delete(connectionId);
            this.#send({ type: 'gameServer.close', runId, connectionId, reason: 'player' });
          },
        });
      };
      if (!this.#send({ type: 'gameServer.connect', runId, connectionId })) {
        clearTimeout(timer);
        this.#connections.delete(connectionId);
        connection.done = true;
        reject(new AppLinkGameServerRefused(503, 'app-offline'));
      }
    });
  }

  /** One `gameServer.*` item of an accepted batch. */
  onItem(item: AppLinkGameServerUpItem): void {
    const connection = this.#connections.get(item.connectionId);
    if (connection === undefined || connection.done || connection.runId !== item.runId) {
      this.refusals.push({ connectionId: item.connectionId, code: 'unknown-connection' });
      return;
    }
    const check = checkGameServerFrame(item, connection.inSeq);
    if (!check.ok) {
      this.refusals.push({ connectionId: item.connectionId, code: check.code });
      this.#end(item.connectionId, connection, 'protocol', true);
      return;
    }
    if (item.type === 'gameServer.connection') {
      connection.answer?.(item);
      return;
    }
    if (!connection.opened) {
      this.refusals.push({ connectionId: item.connectionId, code: 'not-open' });
      return;
    }
    if (item.type === 'gameServer.data') {
      connection.inSeq = item.seq;
      connection.listener.onData(gameServerBytes(item.data));
      return;
    }
    this.#end(item.connectionId, connection, item.reason, false);
  }

  /** The app's stream went: every connection ends (`link`), and the waiting ones are refused 503 `app-offline`. */
  linkLost(): void {
    for (const [connectionId, connection] of [...this.#connections]) this.#end(connectionId, connection, 'link', false);
  }

  #end(connectionId: string, connection: HubConnection, reason: AppLinkGameCloseReason, tell: boolean): void {
    if (connection.done) return;
    if (tell) this.#send({ type: 'gameServer.close', runId: connection.runId, connectionId, reason });
    if (connection.answer !== null) {
      // Still waiting for the app's answer: the player is refused instead.
      connection.answer({
        type: 'gameServer.connection',
        runId: connection.runId,
        connectionId,
        status: 'refused',
        httpStatus: 503,
        reason: reason === 'link' ? 'app-offline' : `the connection ended (${reason})`,
      });
      return;
    }
    connection.done = true;
    this.#connections.delete(connectionId);
    if (connection.opened) connection.listener.onClose(reason);
  }
}
