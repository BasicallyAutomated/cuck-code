/**
 * Transfer in frames on either end of a worker connection (protocol 1.3, ../protocol/worker-xfer.ts; ledger L.20):
 * the bundle of a sync, a collect or a lane moving as numbered `xfer.chunk` frames under its order's `s` and `id`,
 * for a connection that carries nothing else (a lease relayed through AutoHUB). The hub's `WorkerLink` and the
 * worker's `WorkerSide` each hold one `XferStreams`; the Rust host has the same in src-tauri/tool-host/src/worker/
 * xfer.rs, and the conformance suite runs both through one scenario.
 *
 *  - Sending: the source is cut into chunks of at most XFER_CHUNK_MAX bytes, numbered from 1, at most XFER_WINDOW
 *    unacknowledged; then `xfer.end` with the count, size and SHA-256. It is done when every chunk is acknowledged.
 *  - Receiving: every chunk is checked (`checkChunk`: too large, out of order, past the order's size); a chunk is
 *    acknowledged when its reader took it, so a slow writer slows the sender rather than filling memory. `xfer.end`
 *    is checked against what arrived (`checkEnd`).
 *  - Resuming: after a socket is replaced, `resume()` has every receiver acknowledge what it holds and every sender
 *    send again from its last acknowledgement; a resent chunk is recognised and ignored.
 *  - A refusal on either side fails that transfer only (`xfer.fail` tells the other side), never the session.
 */
import { Sha256 } from '../lib/sha256.ts';
import {
  checkChunk,
  checkEnd,
  XFER_CHUNK_MAX,
  XFER_WINDOW,
  type XferExpect,
  type XferMessage,
} from '../protocol/worker-xfer.ts';
import type { WorkerSessionId } from '../protocol/worker.ts';

/** Sends one frame on the session's lane of the connection. */
export type XferSend = (s: WorkerSessionId, id: string, frame: string) => void;

/** A transfer that did not complete: why (`too-large`, `out-of-order`, `mismatch`, …, or the other side's reason). */
export class XferFailed extends Error {
  override readonly name = 'XferFailed';
}

/** The seams a mutant proof weakens (production never changes them). */
export interface XferSeams {
  /** A chunk over XFER_CHUNK_MAX (or a frame over 64 KiB) is refused (always; false: accepted). */
  refuseOversized(): boolean;
  /** A chunk past the next one is refused (always; false: accepted in place of the next). */
  refuseOutOfOrder(): boolean;
}

const realSeams = (): XferSeams => ({ refuseOversized: () => true, refuseOutOfOrder: () => true });
export const xferSeams: XferSeams = realSeams();
export function resetXferSeams(): void {
  Object.assign(xferSeams, realSeams());
}

/** What a received transfer's reader gets: the chunks in order, and the end's size and SHA-256. */
export interface XferIncoming extends AsyncIterable<Uint8Array> {
  /** Resolves once `xfer.end` checked out and every chunk was read; rejects with an XferFailed. */
  readonly done: Promise<{ readonly size: number; readonly sha256: string }>;
  /** Ends it from this side (the reader gave up): the sender is told. */
  fail(error: string): void;
}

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

const key = (s: WorkerSessionId, id: string): string => `${s}\u0000${id}`;

interface Outgoing {
  readonly s: WorkerSessionId;
  readonly id: string;
  /** Chunks sent and not acknowledged, by seq. */
  readonly unacked: Map<number, string>;
  acked: number;
  sent: number;
  end: string | null;
  failed: string | null;
  wake: (() => void) | null;
}

interface Incoming {
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly expect: XferExpect;
  readonly hash: Sha256;
  readonly queue: { readonly seq: number; readonly bytes: Uint8Array }[];
  held: number;
  received: number;
  consumed: number;
  end: { readonly size: number; readonly sha256: string } | null;
  failed: string | null;
  wake: (() => void) | null;
  settle: { resolve: (end: { size: number; sha256: string }) => void; reject: (error: unknown) => void };
}

export class XferStreams {
  readonly #send: XferSend;
  readonly #out = new Map<string, Outgoing>();
  readonly #in = new Map<string, Incoming>();

  constructor(send: XferSend) {
    this.#send = send;
  }

  #frame(s: WorkerSessionId, id: string, message: XferMessage): string {
    const text = JSON.stringify(message);
    this.#send(s, id, text);
    return text;
  }

  /** Sends `source`'s bytes as transfer `id` of session `s`; resolves with their size and SHA-256 once acknowledged. */
  async send(
    s: WorkerSessionId,
    id: string,
    source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  ): Promise<{ readonly size: number; readonly sha256: string }> {
    const out: Outgoing = { s, id, unacked: new Map(), acked: 0, sent: 0, end: null, failed: null, wake: null };
    this.#out.set(key(s, id), out);
    const hash = new Sha256();
    let size = 0;
    const wait = (until: () => boolean): Promise<void> =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (until() || out.failed !== null) {
            out.wake = null;
            resolve();
          } else out.wake = check;
        };
        check();
      });
    try {
      for await (const piece of source) {
        for (let at = 0; at < piece.byteLength; at += XFER_CHUNK_MAX) {
          const bytes = piece.subarray(at, at + XFER_CHUNK_MAX);
          await wait(() => out.sent - out.acked < XFER_WINDOW);
          if (out.failed !== null) throw new XferFailed(out.failed);
          hash.update(bytes);
          size += bytes.byteLength;
          out.sent += 1;
          out.unacked.set(
            out.sent,
            this.#frame(s, id, { type: 'xfer.chunk', s, id, seq: out.sent, data: encode(bytes) }),
          );
        }
      }
      const sha256 = hash.hex();
      out.end = this.#frame(s, id, { type: 'xfer.end', s, id, chunks: out.sent, size, sha256 });
      await wait(() => out.acked === out.sent);
      if (out.failed !== null) throw new XferFailed(out.failed);
      return { size, sha256 };
    } catch (error) {
      if (out.failed === null) {
        const reason = error instanceof Error ? error.message.slice(0, 500) : 'the transfer failed';
        out.failed = reason;
        this.#frame(s, id, { type: 'xfer.fail', s, id, error: reason });
      }
      throw error instanceof XferFailed ? error : new XferFailed(out.failed);
    } finally {
      this.#out.delete(key(s, id));
    }
  }

  /** Expects transfer `id` of session `s` from the other side. */
  receive(s: WorkerSessionId, id: string, expect: XferExpect): XferIncoming {
    let settle: Incoming['settle'] = { resolve: () => undefined, reject: () => undefined };
    const done = new Promise<{ size: number; sha256: string }>((resolve, reject) => {
      settle = { resolve, reject };
    });
    // A reader that never looks at `done` must not raise an unhandled rejection.
    done.catch(() => undefined);
    const state: Incoming = {
      s,
      id,
      expect,
      hash: new Sha256(),
      queue: [],
      held: 0,
      received: 0,
      consumed: 0,
      end: null,
      failed: null,
      wake: null,
      settle,
    };
    this.#in.set(key(s, id), state);
    const finishIfDone = (): void => {
      if (state.end !== null && state.queue.length === 0 && state.consumed === state.held) {
        this.#in.delete(key(s, id));
        state.settle.resolve(state.end);
      }
    };
    const ack = (seq: number): void => {
      this.#frame(s, id, { type: 'xfer.ack', s, id, seq });
    };
    return {
      done,
      fail: (error) => {
        this.#refuse(state, error);
      },
      async *[Symbol.asyncIterator]() {
        for (;;) {
          while (state.queue.length === 0 && state.end === null && state.failed === null)
            await new Promise<void>((resolve) => {
              state.wake = resolve;
            });
          if (state.failed !== null) throw new XferFailed(state.failed);
          const next = state.queue.shift();
          if (next === undefined) {
            finishIfDone();
            return;
          }
          state.consumed = next.seq;
          ack(next.seq);
          yield next.bytes;
          if (state.queue.length === 0 && state.end !== null) {
            finishIfDone();
            return;
          }
        }
      },
    };
  }

  /** Whether `message` is a transfer frame for this end (it then handled it). `bytes`: its size on the wire. */
  frame(message: Readonly<Record<string, unknown>>, bytes: number): boolean {
    const { type, s, id } = message;
    if (typeof type !== 'string' || !type.startsWith('xfer.')) return false;
    if (typeof s !== 'string' || typeof id !== 'string') return true;
    const k = key(s, id);
    switch (type) {
      case 'xfer.chunk':
      case 'xfer.end': {
        const state = this.#in.get(k);
        if (state === undefined) {
          // Nobody waits for it (finished, failed, or never asked for): stop the sender.
          if (type === 'xfer.chunk') this.#frame(s, id, { type: 'xfer.fail', s, id, error: 'no such transfer' });
          return true;
        }
        // A resent end (after a resume) changes nothing once the end checked out.
        if (state.failed !== null || state.end !== null) return true;
        if (type === 'xfer.end') this.#onEnd(state, message);
        else this.#onChunk(state, message, bytes);
        return true;
      }
      case 'xfer.ack': {
        const out = this.#out.get(k);
        const seq = message['seq'];
        if (out === undefined || typeof seq !== 'number' || !Number.isSafeInteger(seq)) return true;
        if (seq > out.acked && seq <= out.sent) {
          for (let at = out.acked + 1; at <= seq; at += 1) out.unacked.delete(at);
          out.acked = seq;
        }
        out.wake?.();
        return true;
      }
      case 'xfer.fail': {
        const error = typeof message['error'] === 'string' ? message['error'].slice(0, 500) : 'the transfer failed';
        const out = this.#out.get(k);
        if (out?.failed === null) {
          out.failed = error;
          out.wake?.();
        }
        const state = this.#in.get(k);
        if (state !== undefined) this.#fail(state, error, false);
        return true;
      }
      default:
        return true;
    }
  }

  #onChunk(state: Incoming, message: Readonly<Record<string, unknown>>, bytes: number): void {
    const verdict = checkChunk(
      { seq: message['seq'], data: message['data'] },
      bytes,
      state.held,
      state.received,
      state.expect,
    );
    if (verdict.kind === 'resend') {
      // Resumed: what is held already was acknowledged as far as it was read.
      this.#frame(state.s, state.id, { type: 'xfer.ack', s: state.s, id: state.id, seq: state.consumed });
      return;
    }
    if (verdict.kind === 'refuse') {
      const weakened =
        (verdict.code === 'too-large' && !xferSeams.refuseOversized()) ||
        (verdict.code === 'out-of-order' && !xferSeams.refuseOutOfOrder());
      if (!weakened) {
        this.#refuse(state, `${verdict.code}: ${verdict.message}`);
        return;
      }
    }
    const data = decode(String(message['data']));
    state.held = typeof message['seq'] === 'number' ? message['seq'] : state.held + 1;
    state.received += data.byteLength;
    state.hash.update(data);
    state.queue.push({ seq: state.held, bytes: data });
    state.wake?.();
  }

  #onEnd(state: Incoming, message: Readonly<Record<string, unknown>>): void {
    const sha256 = state.hash.hex();
    const problem = checkEnd(
      { chunks: message['chunks'], size: message['size'], sha256: message['sha256'] },
      state.held,
      state.received,
      sha256,
      state.expect,
    );
    if (problem !== null) {
      this.#refuse(state, `mismatch: ${problem}`);
      return;
    }
    state.end = { size: state.received, sha256 };
    state.wake?.();
  }

  #refuse(state: Incoming, error: string): void {
    this.#fail(state, error, true);
  }

  #fail(state: Incoming, error: string, tell: boolean): void {
    if (state.failed !== null) return;
    state.failed = error;
    this.#in.delete(key(state.s, state.id));
    if (tell) this.#frame(state.s, state.id, { type: 'xfer.fail', s: state.s, id: state.id, error });
    state.settle.reject(new XferFailed(error));
    state.wake?.();
  }

  /** A new socket: receivers acknowledge what they hold, senders send again from their last acknowledgement. */
  resume(): void {
    for (const state of this.#in.values())
      this.#frame(state.s, state.id, { type: 'xfer.ack', s: state.s, id: state.id, seq: state.consumed });
    for (const out of this.#out.values()) {
      for (let seq = out.acked + 1; seq <= out.sent; seq += 1) {
        const frame = out.unacked.get(seq);
        if (frame !== undefined) this.#send(out.s, out.id, frame);
      }
      if (out.end !== null) this.#send(out.s, out.id, out.end);
    }
  }

  /** Ends transfer `id` of session `s` from this side, whichever way it runs (a no-op once it finished). */
  cancel(s: WorkerSessionId, id: string, error: string): void {
    const k = key(s, id);
    const state = this.#in.get(k);
    if (state !== undefined) this.#fail(state, error, true);
    const out = this.#out.get(k);
    if (out?.failed === null) {
      out.failed = error;
      this.#frame(s, id, { type: 'xfer.fail', s, id, error });
      out.wake?.();
    }
  }

  /** The session ended: its transfers fail. */
  dropSession(s: WorkerSessionId, error = 'the session ended'): void {
    for (const state of [...this.#in.values()]) if (state.s === s) this.#fail(state, error, false);
    for (const out of this.#out.values())
      if (out.s === s && out.failed === null) {
        out.failed = error;
        out.wake?.();
      }
  }

  /** Transfers in flight (both ways). */
  get size(): number {
    return this.#in.size + this.#out.size;
  }
}

/**
 * A transfer handler's road when its order says `road: 'frames'`: a clone's bundle coming in (`incoming`), or a
 * collect's sent out (`send`). Absent from a handler's arguments: the HTTPS road (the order's `path` and `token`).
 */
export interface XferRoad {
  /** clone / lane.clone: the bundle's bytes, checked as they come; null for a collect or a push. */
  readonly incoming: XferIncoming | null;
  /** collect / lane.push: sends the bundle; resolves with what was sent once the hub acknowledged all of it. */
  send(
    source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  ): Promise<{ readonly size: number; readonly sha256: string }>;
}

/** The road for order `id` of session `s` (`expect`: what a clone's order named; null for a collect). */
export function xferRoad(streams: XferStreams, s: WorkerSessionId, id: string, expect: XferExpect | null): XferRoad {
  const incoming = expect === null ? null : streams.receive(s, id, expect);
  return { incoming, send: (source) => streams.send(s, id, source) };
}
