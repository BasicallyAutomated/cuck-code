/**
 * The hub's worker endpoint: paired machines dial `GET /v1/machines/connect` (a WebSocket, like the runner link and
 * the realtime socket, so no contract endpoint), answer a fresh challenge (packages/tool-host/src/wire/worker-auth.ts)
 * within 10 s, and only then become a worker wire (`MachinesService.attach`). A refused answer gets one
 * `auth.refused` frame and a close; nothing about the refusal says whether a machine exists beyond its reason code.
 *
 * Keepalive (A0.4): protocol-level pings every 15 s; two missed pongs and the socket is terminated, so a dropped link
 * is noticed in about 30 s and the worker's journal carries its calls to the next socket.
 */
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { WORKER_LIMITS } from '../../../packages/tool-host/src/protocol/limits.ts';
import {
  base64url,
  NONCE_BYTES,
  parseAuthAnswer,
  type AuthAnswer,
  type AuthConnect,
  type AuthPair,
  WORKER_CONNECT_PATH,
} from '../../../packages/tool-host/src/wire/worker-auth.ts';

export { WORKER_CONNECT_PATH };
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';

const AUTH_TIMEOUT_MS = 10_000;
const MAX_PAYLOAD = 1024 * 1024;

/**
 * Which road a worker socket came in on (ledger A5.38): `direct` (it dialled this app: the worker gateway on the
 * network, or the engine on loopback) or `hub` (its TLS rides the linked AutoHUB, ../machines/tunnel-door.ts). The
 * hub's `agentId` is ADVISORY: who the worker is, its own device key decides.
 */
export type WorkerRoute =
  { readonly route: 'direct' } | { readonly route: 'hub'; readonly agentId: string; readonly tunnelId: string };

export const DIRECT_ROUTE: WorkerRoute = { route: 'direct' };

export interface WorkerEndpointHandlers {
  /** Checks the answer; on success answers the machine id the socket now belongs to. */
  readonly authenticate: (
    answer: AuthPair | AuthConnect,
    nonce: string,
  ) => Promise<{ readonly ok: true; readonly machineId: string } | { readonly ok: false; readonly reason: string }>;
  readonly attach: (machineId: string, socket: WorkerSocket, route: WorkerRoute) => void;
  /** The road a request came in on (default: `direct`). */
  readonly routeOf?: (request: IncomingMessage) => WorkerRoute;
  readonly log: FastifyBaseLogger;
  /** Ping interval (tests shorten it). */
  readonly pingIntervalMs?: number;
}

const toBytes = (data: RawData): Uint8Array =>
  Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : new Uint8Array(data);

/** A `ws` socket as the worker wire's socket, with the hub's keepalive. */
export function workerSocketOf(ws: WebSocket, pingIntervalMs: number): WorkerSocket {
  const texts: ((frame: string) => void)[] = [];
  const binaries: ((bytes: Uint8Array) => void)[] = [];
  const closes: (() => void)[] = [];
  let missed = 0;
  const timer = setInterval(() => {
    if (missed >= WORKER_LIMITS.pingMissedLimit) {
      ws.terminate();
      return;
    }
    missed += 1;
    ws.ping();
  }, pingIntervalMs);
  ws.on('pong', () => {
    missed = 0;
  });
  ws.on('message', (data: RawData, isBinary: boolean) => {
    if (isBinary) for (const listener of binaries) listener(toBytes(data));
    else {
      const text = Buffer.from(toBytes(data)).toString('utf8');
      for (const listener of texts) listener(text);
    }
  });
  ws.on('close', () => {
    clearInterval(timer);
    for (const listener of closes) listener();
  });
  const send = (data: string | Uint8Array, binary: boolean): Promise<void> =>
    new Promise((resolve, reject) => {
      if (ws.readyState !== ws.OPEN) {
        reject(new Error('socket closed'));
        return;
      }
      ws.send(data, { binary }, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  return {
    sendText: (frame) => send(frame, false),
    sendBinary: (bytes) => send(bytes, true),
    onText: (listener) => void texts.push(listener),
    onBinary: (listener) => void binaries.push(listener),
    onClose: (listener) => void closes.push(listener),
    close: () => {
      ws.close(1000, 'closing');
    },
  };
}

/** The endpoint's own upgrade, for a second listener in front of it (the worker gateway, machines/gateway.ts, L.18). */
export interface WorkerEndpoint {
  /** Takes over one `GET /v1/machines/connect` upgrade (the caller checked the path). */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void;
}

/** Wires the worker endpoint's upgrade on `app.server`. */
export function attachWorkerEndpoint(app: FastifyInstance, handlers: WorkerEndpointHandlers): WorkerEndpoint {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    wss.handleUpgrade(request, socket, head, (ws) => {
      handshake(ws, handlers, handlers.routeOf?.(request) ?? DIRECT_ROUTE);
    });
  };
  app.server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = (request.url ?? '').split('?')[0];
    if (pathname !== WORKER_CONNECT_PATH) {
      if (app.server.listenerCount('upgrade') === 1) socket.destroy();
      return;
    }
    handleUpgrade(request, socket, head);
  });
  app.addHook('preClose', async () => {
    for (const client of wss.clients) client.close(1001, 'server stopping');
    await new Promise<void>((resolve) => {
      wss.close(() => {
        resolve();
      });
    });
  });
  return { handleUpgrade };
}

/**
 * The challenge-response on one accepted socket, then `attach` (the endpoint's own, and the LAN swarm's peer
 * endpoint, server/features/swarm/peers.ts, which checks a peer's device key against its own table).
 */
export function handshake(ws: WebSocket, handlers: WorkerEndpointHandlers, route: WorkerRoute = DIRECT_ROUTE): void {
  const nonce = base64url.encode(randomBytes(NONCE_BYTES));
  let state: 'waiting' | 'checking' | 'done' = 'waiting';
  const refuse = (reason: string): void => {
    state = 'done';
    ws.send(JSON.stringify({ type: 'auth.refused', reason }), () => {
      ws.close(1008, 'refused');
    });
  };
  const timer = setTimeout(() => {
    if (state !== 'done') refuse('timeout');
  }, AUTH_TIMEOUT_MS);
  const onFirst = (data: RawData, isBinary: boolean): void => {
    if (state !== 'waiting') return;
    ws.off('message', onFirst);
    state = 'checking';
    const answer = isBinary ? null : parseAuthAnswer(Buffer.from(toBytes(data)).toString('utf8'));
    if (answer === null) {
      clearTimeout(timer);
      refuse('bad_frame');
      return;
    }
    handlers.authenticate(answer, nonce).then(
      (result) => {
        clearTimeout(timer);
        if (state !== 'checking' || ws.readyState !== ws.OPEN) return;
        if (!result.ok) {
          refuse(result.reason);
          return;
        }
        state = 'done';
        const socket = workerSocketOf(ws, handlers.pingIntervalMs ?? WORKER_LIMITS.pingIntervalMs);
        ws.send(JSON.stringify({ type: 'auth.ok', machineId: result.machineId } satisfies AuthAnswer));
        handlers.attach(result.machineId, socket, route);
      },
      (error: unknown) => {
        clearTimeout(timer);
        handlers.log.warn({ err: error }, 'worker endpoint: authentication failed');
        refuse('bad_frame');
      },
    );
  };
  ws.on('message', onFirst);
  ws.on('close', () => {
    clearTimeout(timer);
  });
  ws.send(JSON.stringify({ type: 'auth.challenge', nonce }));
}
