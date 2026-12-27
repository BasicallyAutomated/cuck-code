/**
 * Protocol 1.3's port forwards on a worker link (../protocol/worker-frames.ts › `port.open` / `port.data` /
 * `port.end`, A2c.4): the hub's end (`HubPortForwards`, used by ./worker-hub.ts) and the worker's (`WorkerPortForwards`,
 * used by ./worker-side.ts). A forward is a byte stream between the hub and a port on a worker session's sandbox
 * loopback, so a game server in a network-`none` sandbox on a worker is reached exactly like one on the hub.
 *
 *  - Bytes go in order, as base64 `port.data` of at most PORT_DATA_MAX bytes, on the session's own lane of the link
 *    (one forward moving a megabyte delays the session's calls by a frame at a time, never by the megabyte).
 *  - Hub → worker writes wait until the link has written them (at most WRITE_WINDOW bytes queued per forward): the
 *    hub's player socket is paused rather than buffered without bound.
 *  - A forward ends exactly once, from either side: `port.end` (the worker's carries `error` when the port could not
 *    be reached). It also ends when its session ends, and when the CONNECTION drops: bytes in flight on a dead socket
 *    may be lost, and a stream with a hole in it is worse than a closed one, so neither side carries a forward across
 *    a reconnect.
 */
import {
  PORT_DATA_MAX,
  PORT_FORWARDS_MAX,
  PORT_MAX,
  PORT_MIN,
  type PortOpenMessage,
} from '../protocol/worker-frames.ts';
import type { WorkerSessionId } from '../protocol/worker.ts';

/** Bytes a hub-side forward may have queued on the link before its next write waits. */
export const WRITE_WINDOW = 1024 * 1024;

// base64 without Buffer: the wire runs wherever the tool host does.
function encode(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(binary);
}
function decode(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Sends one frame on the session's lane; `onSent` once the socket has taken it. */
export type PortSend = (s: WorkerSessionId, id: string, frame: string, onSent?: () => void) => void;

/** A forward as the hub holds it. */
export interface WorkerPort {
  readonly id: string;
  readonly s: WorkerSessionId;
  /** Resolves once the bytes are queued within the window (backpressure); rejects when the forward ended. */
  write(bytes: Uint8Array): Promise<void>;
  /** Ends the forward (the worker closes its side; no `onEnd` follows for an end the hub asked for). */
  end(): void;
  onData(listener: (bytes: Uint8Array) => void): void;
  /** The forward ended from the worker's side, the session's, or the connection's; `error` null = a clean close. */
  onEnd(listener: (error: string | null) => void): void;
  readonly ended: boolean;
}

interface HubForward {
  readonly s: WorkerSessionId;
  readonly data: ((bytes: Uint8Array) => void)[];
  readonly ends: ((error: string | null) => void)[];
  /** Bytes queued on the link and not yet written. */
  queued: number;
  readonly waiting: (() => void)[];
  ended: boolean;
}

/**
 * Why `port` may not be named in a `port.open`, or null when it may: the worker's frame check takes only an integer in
 * PORT_MIN..PORT_MAX, and a frame it cannot parse fails the WHOLE connection (`protocol_error`), dropping every session
 * on the link. So the hub refuses an out-of-range port before sending it (L.23, Intake cc213).
 */
export function forwardPortRefusal(port: number): string | null {
  if (Number.isInteger(port) && port >= PORT_MIN && port <= PORT_MAX) return null;
  return `port ${String(port)} cannot be forwarded: only ports ${String(PORT_MIN)} to ${String(PORT_MAX)} (never a privileged one)`;
}

export class HubPortForwards {
  readonly #open = new Map<string, HubForward>();
  #next = 0;

  get size(): number {
    return this.#open.size;
  }

  /** Opens forward `p<n>` to `port` in session `s`'s sandbox (the caller checked the peer announces `port.open`). */
  open(s: WorkerSessionId, port: number, send: PortSend): WorkerPort {
    this.#next += 1;
    const id = `p${String(this.#next)}`;
    const forward: HubForward = {
      s,
      data: [],
      ends: [],
      queued: 0,
      waiting: [],
      ended: false,
    };
    const release = (): void => {
      for (const resume of forward.waiting.splice(0)) resume();
    };
    const self: WorkerPort = {
      id,
      s,
      get ended() {
        return forward.ended;
      },
      write: async (bytes) => {
        for (let at = 0; at < bytes.length; at += PORT_DATA_MAX) {
          while (forward.queued >= WRITE_WINDOW && !forward.ended) {
            await new Promise<void>((resolve) => forward.waiting.push(resolve));
          }
          if (forward.ended) throw new Error('the forward ended');
          const piece = bytes.subarray(at, at + PORT_DATA_MAX);
          forward.queued += piece.length;
          send(s, id, JSON.stringify({ type: 'port.data', s, id, data: encode(piece) }), () => {
            forward.queued -= piece.length;
            if (forward.queued < WRITE_WINDOW) release();
          });
        }
      },
      end: () => {
        if (forward.ended) return;
        forward.ended = true;
        this.#open.delete(id);
        release();
        send(s, id, JSON.stringify({ type: 'port.end', s, id }));
      },
      onData: (listener) => void forward.data.push(listener),
      onEnd: (listener) => void forward.ends.push(listener),
    };
    this.#open.set(id, forward);
    send(s, id, JSON.stringify({ type: 'port.open', s, id, port } satisfies PortOpenMessage));
    return self;
  }

  /** A `port.data` or `port.end` from the worker (already checked); one for a forward the hub forgot is dropped. */
  frame(message: {
    readonly type: 'port.data' | 'port.end';
    readonly s: string;
    readonly id: string;
    readonly data?: string;
    readonly error?: string;
  }): void {
    const forward = this.#open.get(message.id);
    if (forward?.s !== message.s) return;
    if (message.type === 'port.data') {
      const bytes = decode(message.data ?? '');
      for (const listener of forward.data) listener(bytes);
      return;
    }
    this.#finish(message.id, forward, message.error ?? null);
  }

  /** Every forward of session `s` ends (the session ended). */
  dropSession(s: WorkerSessionId, why: string): void {
    for (const [id, forward] of [...this.#open]) if (forward.s === s) this.#finish(id, forward, why);
  }

  /** Every forward ends (the connection dropped). */
  dropAll(why: string): void {
    for (const [id, forward] of [...this.#open]) this.#finish(id, forward, why);
  }

  #finish(id: string, forward: HubForward, error: string | null): void {
    if (forward.ended) return;
    forward.ended = true;
    this.#open.delete(id);
    for (const resume of forward.waiting.splice(0)) resume();
    for (const listener of forward.ends) listener(error);
  }
}

// ── the worker's end ────────────────────────────────────────────────────────────────────────────────────

/** What a worker's port handler answers for an open forward. */
export interface PortConnection {
  /** Hands bytes to the port; resolves once they were taken (the next write waits for it). */
  write(bytes: Uint8Array): Promise<void>;
  /** Closes the forward now; the handler's `end` is not called for a close the hub asked for. */
  close(): void;
}

/** How a handler reports what the port does. */
export interface PortEvents {
  data(bytes: Uint8Array): void;
  /** The port closed (null) or failed (why); the hub hears `port.end`. Called at most once. */
  end(error: string | null): void;
}

interface WorkerForward {
  readonly s: WorkerSessionId;
  readonly id: string;
  connection: PortConnection | null;
  /** Writes in order: each waits for the one before. */
  chain: Promise<void>;
  closed: boolean;
}

export class WorkerPortForwards {
  readonly #open = new Map<string, WorkerForward>();
  readonly #send: PortSend;

  constructor(send: PortSend) {
    this.#send = send;
  }

  get size(): number {
    return this.#open.size;
  }

  /** `port.open` for an open session: `connect` makes the forward (or throws why not). */
  open(order: PortOpenMessage, connect: ((events: PortEvents) => Promise<PortConnection>) | null): void {
    const key = `${order.s}\u0000${order.id}`;
    if (this.#open.has(key)) return;
    const refuse = (error: string): void => {
      this.#send(order.s, order.id, JSON.stringify({ type: 'port.end', s: order.s, id: order.id, error }));
    };
    if (connect === null) {
      refuse('this worker opens no port forwards');
      return;
    }
    if ([...this.#open.values()].filter((open) => open.s === order.s).length >= PORT_FORWARDS_MAX) {
      refuse(`at most ${String(PORT_FORWARDS_MAX)} forwards per session`);
      return;
    }
    const forward: WorkerForward = {
      s: order.s,
      id: order.id,
      connection: null,
      chain: Promise.resolve(),
      closed: false,
    };
    this.#open.set(key, forward);
    const events: PortEvents = {
      data: (bytes) => {
        if (forward.closed) return;
        for (let at = 0; at < bytes.length; at += PORT_DATA_MAX) {
          const data = encode(bytes.subarray(at, at + PORT_DATA_MAX));
          this.#send(order.s, order.id, JSON.stringify({ type: 'port.data', s: order.s, id: order.id, data }));
        }
      },
      end: (error) => {
        if (forward.closed) return;
        forward.closed = true;
        this.#open.delete(key);
        this.#send(
          order.s,
          order.id,
          JSON.stringify({ type: 'port.end', s: order.s, id: order.id, ...(error === null ? {} : { error }) }),
        );
      },
    };
    forward.chain = (async () => {
      try {
        const connection = await connect(events);
        if (forward.closed) connection.close();
        else forward.connection = connection;
      } catch (error) {
        events.end(error instanceof Error ? error.message.slice(0, 300) || 'could not open' : 'could not open');
      }
    })();
  }

  /** `port.data` from the hub: written after the open and every earlier write. */
  data(s: WorkerSessionId, id: string, data: string): void {
    const forward = this.#open.get(`${s}\u0000${id}`);
    if (forward === undefined) return;
    const bytes = decode(data);
    forward.chain = forward.chain.then(async () => {
      if (forward.closed || forward.connection === null) return;
      try {
        await forward.connection.write(bytes);
      } catch {
        // The port is gone: its `end` follows from the handler.
      }
    });
  }

  /** `port.end` from the hub: closed after what was already written. */
  end(s: WorkerSessionId, id: string): void {
    const key = `${s}\u0000${id}`;
    const forward = this.#open.get(key);
    if (forward === undefined) return;
    this.#open.delete(key);
    void forward.chain.then(() => {
      forward.closed = true;
      forward.connection?.close();
    });
  }

  /** Every forward of session `s` (or every one) closes now: the session ended, or the connection dropped. */
  closeAll(s?: WorkerSessionId): void {
    for (const [key, forward] of [...this.#open]) {
      if (s !== undefined && forward.s !== s) continue;
      this.#open.delete(key);
      forward.closed = true;
      // Not made yet: the open closes it as soon as it is (./worker-ports.ts › open).
      forward.connection?.close();
    }
  }
}
