/**
 * The realtime connection over a WebSocket (HttpBackend; protocol in src/api/contract/realtime.ts).
 *
 *  - Allowlist: the socket's origin must be one the CSP's connect-src allows — an entry of API_ORIGINS
 *    (config/app.config.ts) with the same host, either as ws(s) or as its http(s) equivalent (CSP 3 matches
 *    `https://host` for `wss://host`), or the worker's own origin ('self'). Anything else is never opened:
 *    the status goes `offline` (the browser would block it anyway, and a blocked attempt every backoff step
 *    only fills the console).
 *  - Credential (L.13, the local model): the first frame is `hello` with the engine's launch token (loopback: the
 *    desktop app, the CLI) or `null` (a page the LAN gateway serves: the phone's cookie opens the upgrade and the
 *    gateway puts the token on it, L.17), and the resume cursor. No access token is needed and nothing is refreshed.
 *    A close with code 4401 (token refused) means the engine was replaced: the backend asks where it is now, once;
 *    a new engine retargets (and so reconnects) the socket, otherwise the connection stays down (`offline`).
 *  - Resume: the cursor of the last event seen goes into every `hello`; the server replays what was missed
 *    or answers `resync` (too old: the client refetches, `realtime.resync` is pushed).
 *  - Heartbeat: a `ping` every `heartbeat.intervalMs`; when nothing arrives within `heartbeat.timeoutMs`
 *    after it, the connection is presumed dead (half-open TCP, a sleeping laptop) and replaced.
 *  - Backoff: reconnect after `min(max, base · 2^attempt)` ms, scaled by a random factor in [0.5, 1) so
 *    clients do not reconnect in lockstep after an outage; reset once the server says `ready`.
 */
import type { ApiEvent, RealtimeAction, RealtimeClientFrame, RealtimeStatus } from '../contract/index.ts';
import type { EventSink } from './backend.ts';
import { parseServerFrame } from './http/realtime.ts';
import { ACCOUNT_PARAM } from './local-engine.ts';

/** The part of WebSocket this module uses (tests pass a fake). */
export interface SocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: { readonly code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface RealtimeSocketOptions {
  /** ws:// or wss:// URL of the realtime endpoint. */
  readonly url: string;
  /** config/app.config.ts API_ORIGINS. */
  readonly allowedOrigins: readonly string[];
  /** The worker's own origin (CSP 'self'), or null. */
  readonly selfOrigin: string | null;
  readonly connect: (url: string) => SocketLike;
  /** The launch token for the `hello`; null when the upgrade carries the credential (the LAN page's gateway). */
  readonly token: () => string | null;
  /** After a 4401: asks where the engine is now; true when another one was found (the caller then retargets). */
  readonly reacquire: () => Promise<boolean>;
  readonly sink: EventSink;
  readonly random?: () => number;
  readonly backoff?: { readonly baseMs: number; readonly maxMs: number };
  readonly heartbeat?: { readonly intervalMs: number; readonly timeoutMs: number };
}

const SCHEME = { ws: 'ws:', wss: 'wss:', http: 'http:', https: 'https:' } as const;
const CLOSE = { normal: 1000, heartbeat: 4000, unauthorized: 4401 } as const;
const REASON = { stopped: 'stopped', heartbeat: 'heartbeat timeout' } as const;
export const DEFAULT_BACKOFF = { baseMs: 500, maxMs: 30_000 } as const;
export const DEFAULT_HEARTBEAT = { intervalMs: 25_000, timeoutMs: 10_000 } as const;

/**
 * The ws(s) URL of a path on an http(s) API base; with `account`, the organisation the device chose as `?account=<id>`
 * (./local-engine.ts › ACCOUNT_PARAM: a browser's WebSocket cannot send the header).
 */
export function realtimeUrl(baseUrl: string, path: string, account: string | null = null): string {
  const url = new URL(baseUrl.replace(/\/+$/, '') + path);
  url.protocol = url.protocol === SCHEME.https ? SCHEME.wss : SCHEME.ws;
  if (account !== null) url.searchParams.set(ACCOUNT_PARAM, account);
  return url.toString();
}

/** True when the CSP connect-src (API_ORIGINS + 'self') allows a WebSocket to `url`. */
export function connectAllowed(url: string, allowedOrigins: readonly string[], selfOrigin: string | null): boolean {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  if (target.protocol !== SCHEME.ws && target.protocol !== SCHEME.wss) return false;
  const socketOrigin = `${target.protocol}//${target.host}`;
  const httpOrigin = `${target.protocol === SCHEME.wss ? SCHEME.https : SCHEME.http}//${target.host}`;
  if (selfOrigin !== null && (selfOrigin === httpOrigin || selfOrigin === socketOrigin)) return true;
  return allowedOrigins.some((origin) => origin === socketOrigin || origin === httpOrigin);
}

/** Reconnect delay for the given attempt (0-based) with jitter `random` in [0, 1). */
export function backoffDelay(
  attempt: number,
  random: number,
  backoff: { readonly baseMs: number; readonly maxMs: number } = DEFAULT_BACKOFF,
): number {
  const ceiling = Math.min(backoff.maxMs, backoff.baseMs * 2 ** attempt);
  return Math.round(ceiling * (0.5 + random / 2));
}

export class WebSocketRealtime {
  #options: RealtimeSocketOptions;
  readonly #random: () => number;
  readonly #backoff: { readonly baseMs: number; readonly maxMs: number };
  readonly #heartbeat: { readonly intervalMs: number; readonly timeoutMs: number };
  #active = false;
  #socket: SocketLike | undefined;
  #status: RealtimeStatus = 'offline';
  #cursor: string | null = null;
  #attempt = 0;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  #pingTimer: ReturnType<typeof setInterval> | undefined;
  #deadline: ReturnType<typeof setTimeout> | undefined;

  constructor(options: RealtimeSocketOptions) {
    this.#options = options;
    this.#random = options.random ?? Math.random;
    this.#backoff = options.backoff ?? DEFAULT_BACKOFF;
    this.#heartbeat = options.heartbeat ?? DEFAULT_HEARTBEAT;
  }

  get status(): RealtimeStatus {
    return this.#status;
  }

  /** The resume cursor (last event seen). */
  get cursor(): string | null {
    return this.#cursor;
  }

  start(): void {
    if (this.#active) return;
    this.#active = true;
    this.#attempt = 0;
    this.#connect();
  }

  stop(): void {
    this.#active = false;
    this.#teardown(CLOSE.normal, REASON.stopped);
    this.#setStatus('offline');
  }

  /** Another engine (a new port): the URL and the origins the CSP allows, then reconnect if it was running. */
  retarget(url: string, allowedOrigins: readonly string[]): void {
    this.#options = { ...this.#options, url, allowedOrigins };
    this.restart();
  }

  /** Reconnects now (another engine, or its token changed). */
  restart(): void {
    if (!this.#active) return;
    this.#teardown(CLOSE.normal, REASON.stopped);
    this.#attempt = 0;
    this.#connect();
  }

  send(action: RealtimeAction): void {
    if (this.#status !== 'open') return;
    this.#post({ kind: 'action', action });
  }

  #connect(): void {
    clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = undefined;
    const { url, allowedOrigins, selfOrigin } = this.#options;
    const token = this.#options.token();
    if (!connectAllowed(url, allowedOrigins, selfOrigin)) {
      this.#setStatus('offline');
      return;
    }
    this.#setStatus(this.#attempt === 0 ? 'connecting' : 'reconnecting');
    let socket: SocketLike;
    try {
      socket = this.#options.connect(url);
    } catch {
      this.#scheduleReconnect();
      return;
    }
    this.#socket = socket;
    socket.onopen = () => {
      this.#post({ kind: 'hello', token, cursor: this.#cursor });
      this.#startHeartbeat();
    };
    socket.onmessage = (event) => {
      this.#alive();
      this.#receive(event.data);
    };
    socket.onclose = (event) => {
      if (this.#socket !== socket) return;
      this.#detach();
      this.#closed(event.code);
    };
    socket.onerror = () => {
      // A close event always follows; it decides what happens next.
    };
  }

  #receive(data: unknown): void {
    const frame = parseServerFrame(data);
    if (!frame) return;
    switch (frame.kind) {
      case 'ready':
        // The server's starting point: a reconnect before any event resumes from here, not from "now".
        if (frame.cursor !== null) this.#cursor = frame.cursor;
        this.#attempt = 0;
        this.#setStatus('open');
        return;
      case 'event':
        this.#cursor = frame.cursor;
        this.#options.sink(frame.event);
        return;
      case 'resync':
        this.#cursor = frame.cursor;
        this.#emit({ type: 'realtime.resync' });
        return;
      case 'pong':
        return;
    }
  }

  #closed(code: number): void {
    if (!this.#active) return;
    if (code === CLOSE.unauthorized) {
      // A refused launch token does not get better by retrying it: only another engine (retarget) reconnects.
      this.#setStatus('reconnecting');
      const url = this.#options.url;
      void this.#options.reacquire().then((moved) => {
        if (!this.#active || this.#socket !== undefined || this.#options.url !== url) return;
        if (!moved) this.#setStatus('offline');
      });
      return;
    }
    this.#scheduleReconnect();
  }

  #scheduleReconnect(): void {
    const delay = backoffDelay(this.#attempt, this.#random(), this.#backoff);
    this.#attempt += 1;
    this.#setStatus('reconnecting');
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined;
      if (this.#active) this.#connect();
    }, delay);
  }

  #startHeartbeat(): void {
    clearInterval(this.#pingTimer);
    this.#pingTimer = setInterval(() => {
      this.#post({ kind: 'ping' });
      this.#deadline ??= setTimeout(() => {
        // Nothing since the ping: the connection is dead even if the socket has not noticed.
        this.#teardown(CLOSE.heartbeat, REASON.heartbeat);
        if (this.#active) this.#scheduleReconnect();
      }, this.#heartbeat.timeoutMs);
    }, this.#heartbeat.intervalMs);
  }

  /** Any frame proves the connection is alive. */
  #alive(): void {
    clearTimeout(this.#deadline);
    this.#deadline = undefined;
  }

  #post(frame: RealtimeClientFrame): void {
    try {
      this.#socket?.send(JSON.stringify(frame));
    } catch {
      // Not open (yet, or any more): the close handler reconnects.
    }
  }

  #detach(): void {
    clearInterval(this.#pingTimer);
    clearTimeout(this.#deadline);
    this.#pingTimer = undefined;
    this.#deadline = undefined;
    const socket = this.#socket;
    this.#socket = undefined;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
    }
  }

  #teardown(code: number, reason: string): void {
    clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = undefined;
    const socket = this.#socket;
    this.#detach();
    try {
      socket?.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  #setStatus(status: RealtimeStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#emit({ type: 'realtime.status', status });
  }

  #emit(event: ApiEvent): void {
    this.#options.sink(event);
  }
}
