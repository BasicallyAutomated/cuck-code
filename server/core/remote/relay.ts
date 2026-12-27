/**
 * The desktop app's server relay (docs/recipes/connect-the-desktop-app-to-a-server.md): when the person chose a
 * server instead of "This computer", the app starts this in place of its local engine. The window keeps its
 * own page (`tauri://localhost`, with its IPC, capabilities, CSP and navigation guard unchanged) and its API worker
 * talks to `http://127.0.0.1:<port>` with a launch token exactly as it talks to the local engine; this relays that to
 * the server.
 *
 *  - It listens on the loopback only, and answers only the app's own page: the launch token as the bearer of every
 *    request (checked in constant time), CORS for exactly the webview's origin, and on the realtime socket the token
 *    in the first frame (./ws-hello.ts), checked before a byte of the person's reaches the server.
 *  - To the server it speaks HTTPS over a connection that presented exactly the pinned certificate, checked after
 *    the handshake and before the request is written (packages/cli/src/worker/pin.ts). A changed certificate is
 *    refused, never accepted: the person reconnects and checks the new fingerprint. Reads (GET, HEAD, OPTIONS)
 *    reuse a pool of keep-alive connections (`PinnedAgent`), each pinned once when it is opened, with no cap on how
 *    many are open at once; a read that fails because the server had just closed a reused connection is sent once
 *    more on a fresh one. Everything else (a save, a turn's event stream) gets a pinned connection of its own, so a
 *    long stream never holds a pooled one and a write is never replayed.
 *  - The credential it adds is the server's own session cookie (`cuck_lan`, ./session-file.ts); the app's token,
 *    cookies and Origin never leave this computer. The server's control routes (`/v1/lan`) are refused here as the
 *    server's gateway refuses them.
 *  - It reports what it sees as a state on stdout (./main.ts): `ready`, `signed-out` (the server refused the session:
 *    it expired, the server's password changed or its page was turned off; a restart of the server keeps it,
 *    server/core/lan/sessions.ts; the file is forgotten and the app shows its sign-in state, src/app/server-access),
 *    `pin-mismatch` or `unreachable`. Logs are content-free: no URLs, paths, cookies or bodies.
 */
import { timingSafeEqual } from 'node:crypto';
import {
  Agent,
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { NetConnectOpts, Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { PinMismatch, pinnedSocket } from '../../../packages/cli/src/worker/pin.ts';
import { isControlPath } from '../lan/gateway.ts';
import { hostOf } from './address.ts';
import { SESSION_COOKIE } from './client.ts';
import { checkHello, closeFrame, maskedTextFrame, readClientTextFrame } from './ws-hello.ts';

export type RelayState = 'connecting' | 'ready' | 'signed-out' | 'pin-mismatch' | 'unreachable';

export interface RelayOptions {
  /** The server's origin, as ./address.ts made it (`https://host:port`). */
  readonly serverUrl: string;
  /** The SHA-256 of the certificate the person checked (64 hex). */
  readonly pin: string;
  /** The launch token the app hands its webview (src-tauri/src/engine.rs). */
  readonly token: string;
  /** The webview's origin(s): CORS and the realtime upgrade answer these only. */
  readonly webviewOrigins: readonly string[];
  /** The session cookie's value, read per request (null: not signed in). */
  readonly session: () => string | null;
  /** The server refused the session: forget it. */
  readonly forgetSession: () => void;
  readonly onState: (state: RelayState) => void;
  readonly timeoutMs?: number;
}

export interface Relay {
  /** Listens on 127.0.0.1 (port 0: any) and answers the port. */
  listen(port?: number): Promise<number>;
  /** Asks the server once whether the session holds, and reports the state. */
  check(): Promise<RelayState>;
  close(): Promise<void>;
}

const TIMEOUT_MS = 10_000;
const MAX_FIRST_FRAME = 70_000;
const CLOSE_UNAUTHORIZED = 4401;
/**
 * The same lists the engine's own CORS sends (server/core/http/cors.ts), with the organisation the window chose
 * (`x-cuck-account`, accounts phase 2e): relayed to the server like any other header, which honours it only for a member.
 */
const ALLOW_HEADERS = 'authorization, content-type, accept, idempotency-key, traceparent, x-request-id, x-cuck-account';
const EXPOSE_HEADERS = 'x-request-id, retry-after, idempotent-replayed, traceparent';
const ALLOW_METHODS = 'GET, POST, PUT, PATCH, DELETE';
const V1 = /^\/v1(\/|\?|$)/;
/** Never forwarded: the app's own credentials and origin, and the hop-by-hop headers. */
const DROPPED = new Set([
  'authorization',
  'cookie',
  'origin',
  'referer',
  'host',
  'connection',
  'keep-alive',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'upgrade',
]);

/** Errors the app's worker reads as contract codes (src/api/worker/access-errors.ts: `signed_out`, …). */
export const RELAY_ERRORS = {
  unauthorized: 'unauthorized',
  signedOut: 'server-sign-in-needed',
  certificateChanged: 'server-certificate-changed',
  unreachable: 'engine-unavailable',
  localOnly: 'local-only',
  notFound: 'not-found',
  wrongOrigin: 'wrong-origin',
} as const;

/** Idle pooled connections close after this (under the server's own keep-alive timeout, Node's 5 s). */
const IDLE_MS = 4_000;
/** The most idle connections the pool keeps; busy ones are not capped (a slow answer never queues the next). */
const MAX_FREE_SOCKETS = 8;
/** The requests that go through the pool: safe to send again if a reused connection was already closed. */
const POOLED_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** How a reused keep-alive connection the server had just closed fails a request. */
const STALE_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED']);

const errorCode = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : '';

/**
 * A keep-alive pool of connections to the server, each one's certificate checked against the pin when it is opened
 * (`pinnedSocket`) and before anything is written on it. A connection that fails the pin fails its request with
 * `PinMismatch`; the pool never holds one.
 */
export class PinnedAgent extends Agent {
  readonly #url: URL;
  readonly #pin: string;
  readonly #timeoutMs: number;
  constructor(url: URL, pin: string, timeoutMs: number) {
    super({
      keepAlive: true,
      maxSockets: Infinity,
      maxFreeSockets: MAX_FREE_SOCKETS,
      timeout: IDLE_MS,
      scheduling: 'lifo',
    });
    this.#url = url;
    this.#pin = pin;
    this.#timeoutMs = timeoutMs;
  }
  override createConnection(
    _options: NetConnectOpts,
    callback?: (error: Error | null, socket: Duplex) => void,
  ): Duplex | null | undefined {
    pinnedSocket(this.#url, this.#pin, this.#timeoutMs).then(
      (socket) => {
        callback?.(null, socket);
      },
      (error: unknown) => {
        callback?.(error instanceof Error ? error : new Error('connect failed'), undefined as unknown as Duplex);
      },
    );
    return undefined;
  }
}

function sameToken(header: string | undefined, token: string): boolean {
  const presented = /^Bearer (\S{20,400})$/.exec(header ?? '')?.[1];
  if (presented === undefined) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The request's headers as they go to the server: the session cookie and the server's host, nothing of the app's. */
export function upstreamHeaders(headers: IncomingHttpHeaders, serverUrl: string, session: string): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || DROPPED.has(name) || name.startsWith('x-forwarded') || name.startsWith('x-cuck-'))
      continue;
    out[name] = value;
  }
  out.host = hostOf(serverUrl);
  out.cookie = `${SESSION_COOKIE}=${session}`;
  return out;
}

export function createRelay(options: RelayOptions): Relay {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const pool = new PinnedAgent(new URL(options.serverUrl), options.pin, timeoutMs);
  const server: Server = createServer((req, res) => {
    try {
      handle(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  const sockets = new Set<Socket>();
  let state: RelayState | null = null;
  const setState = (next: RelayState): void => {
    if (next === state) return;
    state = next;
    options.onState(next);
  };
  const signedOut = (): void => {
    options.forgetSession();
    setState('signed-out');
  };
  const failed = (error: unknown): RelayState => {
    const next = error instanceof PinMismatch ? 'pin-mismatch' : 'unreachable';
    setState(next);
    return next;
  };

  const corsFor = (origin: string | undefined): OutgoingHttpHeaders =>
    origin !== undefined && options.webviewOrigins.includes(origin)
      ? {
          'access-control-allow-origin': origin,
          'access-control-allow-credentials': 'true',
          'access-control-expose-headers': EXPOSE_HEADERS,
          vary: 'Origin',
        }
      : {};

  const answer = (res: ServerResponse, status: number, error: string, cors: OutgoingHttpHeaders): void => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors });
    res.end(JSON.stringify({ error }));
  };

  function handle(req: IncomingMessage, res: ServerResponse): void {
    const origin = req.headers.origin;
    const cors = corsFor(origin);
    if (origin !== undefined && !options.webviewOrigins.includes(origin)) {
      answer(res, 403, RELAY_ERRORS.wrongOrigin, {});
      return;
    }
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method'] !== undefined) {
      res.writeHead(204, {
        ...cors,
        'access-control-allow-methods': ALLOW_METHODS,
        'access-control-allow-headers': ALLOW_HEADERS,
        'access-control-max-age': '600',
      });
      res.end();
      return;
    }
    if (!sameToken(req.headers.authorization, options.token)) {
      answer(res, 401, RELAY_ERRORS.unauthorized, cors);
      return;
    }
    const url = req.url ?? '/';
    if (isControlPath(url)) {
      // The server's own control routes answer the server's desktop only (its gateway refuses them too).
      answer(res, 403, RELAY_ERRORS.localOnly, cors);
      return;
    }
    if (!V1.test(url)) {
      answer(res, 404, RELAY_ERRORS.notFound, cors);
      return;
    }
    const session = options.session();
    if (session === null) {
      setState('signed-out');
      answer(res, 503, RELAY_ERRORS.signedOut, cors);
      return;
    }
    if (POOLED_METHODS.has(req.method ?? 'GET')) forward(req, res, session, cors, null);
    else forwardFresh(req, res, session, cors);
  }

  /** Sends the request over a pinned connection of its own (a write, an event stream, a retried read). */
  function forwardFresh(req: IncomingMessage, res: ServerResponse, session: string, cors: OutgoingHttpHeaders): void {
    pinnedSocket(new URL(options.serverUrl), options.pin, timeoutMs).then(
      (socket) => {
        forward(req, res, session, cors, socket);
      },
      (error: unknown) => {
        const next = failed(error);
        answer(res, 502, next === 'pin-mismatch' ? RELAY_ERRORS.certificateChanged : RELAY_ERRORS.unreachable, cors);
      },
    );
  }

  /** Sends the request over `socket`, or through the pool when it is null. */
  function forward(
    req: IncomingMessage,
    res: ServerResponse,
    session: string,
    cors: OutgoingHttpHeaders,
    socket: Socket | null,
  ): void {
    const upstream = httpRequest(
      {
        method: req.method,
        path: req.url,
        headers: upstreamHeaders(req.headers, options.serverUrl, session),
        ...(socket === null ? { agent: pool } : { createConnection: () => socket }),
      },
      (reply) => {
        if (reply.statusCode === 401) {
          // The server's gateway refused the session (it expired, the password changed, or the page was turned off).
          reply.resume();
          signedOut();
          answer(res, 503, RELAY_ERRORS.signedOut, cors);
          return;
        }
        setState('ready');
        const headers: OutgoingHttpHeaders = {};
        for (const [name, value] of Object.entries(reply.headers)) {
          if (value === undefined || name === 'set-cookie' || name.startsWith('access-control-') || name === 'vary')
            continue;
          headers[name] = value;
        }
        res.writeHead(reply.statusCode ?? 502, { ...headers, ...cors });
        reply.pipe(res);
      },
    );
    let answered = false;
    upstream.on('response', () => {
      answered = true;
    });
    upstream.on('error', (error: unknown) => {
      if (
        socket === null &&
        upstream.reusedSocket &&
        !answered &&
        !res.headersSent &&
        STALE_CODES.has(errorCode(error))
      ) {
        // The server closed this kept-alive connection as we reused it: the read was never seen, send it again.
        forwardFresh(req, res, session, cors);
        return;
      }
      const next = failed(error);
      if (!res.headersSent)
        answer(res, 502, next === 'pin-mismatch' ? RELAY_ERRORS.certificateChanged : RELAY_ERRORS.unreachable, cors);
      else res.destroy();
    });
    res.on('close', () => upstream.destroy());
    // A retried read's body (none) was read the first time: end it rather than piping a finished stream.
    if (req.readableEnded) upstream.end();
    else req.pipe(upstream);
  }

  const refuse = (socket: Socket, status: string): void => {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };

  function upgrade(req: IncomingMessage, client: Socket, head: Buffer): void {
    const url = req.url ?? '/';
    const origin = req.headers.origin;
    if (origin === undefined || !options.webviewOrigins.includes(origin)) {
      refuse(client, '403 Forbidden');
      return;
    }
    if (isControlPath(url) || !V1.test(url)) {
      refuse(client, '404 Not Found');
      return;
    }
    const session = options.session();
    if (session === null) {
      setState('signed-out');
      refuse(client, '503 Service Unavailable');
      return;
    }
    client.on('error', () => client.destroy());
    pinnedSocket(new URL(options.serverUrl), options.pin, timeoutMs).then(
      (up) => {
        bridge(req, client, head, up, session);
      },
      (error: unknown) => {
        failed(error);
        refuse(client, '502 Bad Gateway');
      },
    );
  }

  function bridge(req: IncomingMessage, client: Socket, head: Buffer, up: Socket, session: string): void {
    if (client.destroyed) {
      up.destroy();
      return;
    }
    const headers = upstreamHeaders(req.headers, options.serverUrl, session);
    // No compression: the relay reads the first frame, which permessage-deflate would make unreadable.
    delete headers['sec-websocket-extensions'];
    let text = `${req.method ?? 'GET'} ${req.url ?? '/'} HTTP/1.1\r\nconnection: Upgrade\r\nupgrade: websocket\r\n`;
    for (const [name, value] of Object.entries(headers)) {
      for (const v of Array.isArray(value) ? value : [value]) if (v !== undefined) text += `${name}: ${String(v)}\r\n`;
    }
    up.write(`${text}\r\n`);
    up.once('data', (chunk: Buffer) => {
      const status = chunk.toString('latin1', 0, 12);
      if (status.startsWith('HTTP/1.1 101')) setState('ready');
      else if (status.startsWith('HTTP/1.1 401')) signedOut();
    });
    up.pipe(client);
    up.on('error', () => client.destroy());
    up.on('close', () => client.destroy());
    client.on('close', () => up.destroy());
    let buffered = head;
    const refuseToken = (): void => {
      client.off('data', first);
      client.end(closeFrame(CLOSE_UNAUTHORIZED));
      up.destroy();
    };
    const first = (chunk: Buffer): void => {
      buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk]);
      const frame = readClientTextFrame(buffered);
      if (frame === 'incomplete') {
        if (buffered.length > MAX_FIRST_FRAME) refuseToken();
        return;
      }
      if (frame === 'invalid') {
        refuseToken();
        return;
      }
      const hello = checkHello(frame.payload, options.token);
      if (!hello.ok) {
        refuseToken();
        return;
      }
      client.off('data', first);
      up.write(maskedTextFrame(hello.forward));
      if (frame.rest.length > 0) up.write(frame.rest);
      client.pipe(up);
    };
    client.on('data', first);
    if (head.length > 0) first(Buffer.alloc(0));
  }

  server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    try {
      upgrade(req, socket, head);
    } catch {
      socket.destroy();
    }
  });
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  return {
    listen(port = 0) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen({ host: '127.0.0.1', port }, () => {
          server.off('error', reject);
          const address = server.address();
          resolve(typeof address === 'object' && address !== null ? address.port : port);
        });
      });
    },
    async check() {
      const session = options.session();
      if (session === null) {
        setState('signed-out');
        return 'signed-out';
      }
      let socket: Socket;
      try {
        socket = await pinnedSocket(new URL(options.serverUrl), options.pin, timeoutMs);
      } catch (error) {
        return failed(error);
      }
      return new Promise<RelayState>((resolve) => {
        const probe = httpRequest(
          {
            method: 'HEAD',
            path: '/',
            headers: { host: hostOf(options.serverUrl), cookie: `${SESSION_COOKIE}=${session}`, accept: 'text/html' },
            createConnection: () => socket,
            timeout: timeoutMs,
          },
          (reply) => {
            reply.resume();
            if (reply.statusCode === 401) signedOut();
            else setState('ready');
            resolve(state ?? 'connecting');
          },
        );
        probe.once('timeout', () => probe.destroy(new Error('timeout')));
        probe.once('error', () => {
          socket.destroy();
          setState('unreachable');
          resolve('unreachable');
        });
        probe.end();
      });
    },
    close() {
      return new Promise((resolve) => {
        pool.destroy();
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
