/**
 * The worker connection's framing (docs/w0/A0.4-worker-transport.md § Recommendation): what goes on the ONE socket a
 * worker holds. Text frames carry one enveloped JSON message each; a frame bigger than the connection's cap
 * (`WORKER_LIMITS.maxSharedFrameBytes`) is cut into binary frames (`4-byte big-endian header length + UTF-8 JSON
 * header + bytes`, header `WorkerBinaryHeader`) and put back together on the other side. The sender takes turns
 * between sessions one frame at a time, so a session moving a megabyte delays another session's call by one
 * 64 KiB frame, never by the whole megabyte (head-of-line, measured in A0.4).
 *
 * The scheduler outlives sockets: frames queued while the worker is offline go out, in order, on the next socket,
 * and a frame whose send failed (the socket died under it) is sent again from its first byte.
 */
import type { WorkerBinaryHeader, WorkerSessionId } from '../protocol/worker.ts';
import { WORKER_LIMITS } from '../protocol/limits.ts';

/** The part of a WebSocket the worker wire needs (`ws` on Node, `tokio-tungstenite` in Rust, a test pair). */
export interface WorkerSocket {
  /** Resolves once the frame is written; rejects when the socket is closed. */
  sendText(frame: string): Promise<void>;
  sendBinary(bytes: Uint8Array): Promise<void>;
  onText(listener: (frame: string) => void): void;
  onBinary(listener: (bytes: Uint8Array) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

/** A frame waiting to go out: its session (null: the connection's own, e.g. `resume`) and its JSON text. */
interface Outgoing {
  readonly s: WorkerSessionId | null;
  /** The call (or request) id the frame is about, for the binary header; `-` when none. */
  readonly id: string;
  readonly bytes: Uint8Array;
  readonly text: string;
  /** Raw bytes (protocol 1.3: a screenshot after its result): always sent as binary frames, never as text. */
  readonly raw: boolean;
  /** How far a chunked frame has gone out on the current socket. */
  offset: number;
  /** Called once the whole frame has been written to a socket. */
  readonly onSent: (() => void) | undefined;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HEADER_ROOM = 256;

/** Encodes one binary frame: header length, header JSON, bytes. */
export function encodeBinaryFrame(header: WorkerBinaryHeader, bytes: Uint8Array): Uint8Array {
  const head = encoder.encode(JSON.stringify(header));
  const out = new Uint8Array(4 + head.length + bytes.length);
  new DataView(out.buffer).setUint32(0, head.length, false);
  out.set(head, 4);
  out.set(bytes, 4 + head.length);
  return out;
}

/** Decodes one binary frame; throws on a malformed one (the connection then closes). */
export function decodeBinaryFrame(frame: Uint8Array): {
  readonly header: WorkerBinaryHeader;
  readonly bytes: Uint8Array;
} {
  if (frame.length < 4) throw new Error('binary frame shorter than its header length');
  const length = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0, false);
  if (length > frame.length - 4) throw new Error('binary frame header overruns the frame');
  const parsed: unknown = JSON.parse(decoder.decode(frame.subarray(4, 4 + length)));
  if (typeof parsed !== 'object' || parsed === null) throw new Error('binary frame header is not an object');
  const header = parsed as Record<string, unknown>;
  if (
    typeof header['s'] !== 'string' ||
    typeof header['id'] !== 'string' ||
    typeof header['offset'] !== 'number' ||
    !Number.isInteger(header['offset']) ||
    header['offset'] < 0 ||
    typeof header['final'] !== 'boolean'
  )
    throw new Error('malformed binary frame header');
  return {
    header: { s: header['s'], id: header['id'], offset: header['offset'], final: header['final'] },
    bytes: frame.subarray(4 + length),
  };
}

export interface SchedulerOptions {
  /** No frame larger than this goes out (default `WORKER_LIMITS.maxSharedFrameBytes`). */
  readonly maxFrameBytes?: number;
}

/** Takes turns between sessions, one frame (or one chunk of a big one) at a time. */
export class FrameScheduler {
  readonly #max: number;
  readonly #queues = new Map<WorkerSessionId | null, Outgoing[]>();
  /** Round-robin order of the sessions with something queued. */
  #turns: (WorkerSessionId | null)[] = [];
  #socket: WorkerSocket | null = null;
  #pumping = false;

  constructor(options: SchedulerOptions = {}) {
    this.#max = options.maxFrameBytes ?? WORKER_LIMITS.maxSharedFrameBytes;
    if (this.#max < HEADER_ROOM * 2) throw new Error('maxFrameBytes is too small for a binary header');
  }

  /** Starts sending on `socket` (frames queued meanwhile go first, in order). */
  attach(socket: WorkerSocket): void {
    this.#socket = socket;
    this.#pump();
  }

  /** The socket is gone: frames stay queued; a half-sent one restarts from its first byte on the next socket. */
  detach(): void {
    this.#socket = null;
    for (const queue of this.#queues.values()) for (const item of queue) item.offset = 0;
  }

  /** Queues a JSON frame for session `s` (null: the connection's own frame, which goes before any session's). */
  enqueue(s: WorkerSessionId | null, id: string, text: string, onSent?: () => void): void {
    this.#push({ s, id, text, bytes: encoder.encode(text), raw: false, offset: 0, onSent });
  }

  /**
   * Queues raw bytes for session `s` under call `id` (protocol 1.3: a screenshot's image after its result): they go
   * out as binary frames in this session's turn, after what it queued before, and the other side routes them by
   * `s` and `id` rather than reading them as a chunked JSON frame.
   */
  enqueueBytes(s: WorkerSessionId, id: string, bytes: Uint8Array): void {
    this.#push({ s, id, text: '', bytes, raw: true, offset: 0, onSent: undefined });
  }

  #push(item: Outgoing): void {
    const { s } = item;
    let queue = this.#queues.get(s);
    if (queue === undefined) {
      queue = [];
      this.#queues.set(s, queue);
    }
    queue.push(item);
    if (!this.#turns.includes(s)) {
      if (s === null) this.#turns.unshift(s);
      else this.#turns.push(s);
    }
    this.#pump();
  }

  /** Drops what a closed session still had queued. */
  dropSession(s: WorkerSessionId): void {
    this.#queues.delete(s);
    this.#turns = this.#turns.filter((turn) => turn !== s);
  }

  /** Frames still waiting (tests, and the offline bound). */
  get pending(): number {
    let count = 0;
    for (const queue of this.#queues.values()) count += queue.length;
    return count;
  }

  #pump(): void {
    if (this.#pumping || this.#socket === null) return;
    this.#pumping = true;
    void this.#drain().finally(() => {
      this.#pumping = false;
      if (this.#socket !== null && this.#turns.length > 0) this.#pump();
    });
  }

  async #drain(): Promise<void> {
    for (;;) {
      const socket = this.#socket;
      const s = this.#turns.shift();
      if (socket === null || s === undefined) return;
      const queue = this.#queues.get(s);
      const item = queue?.[0];
      if (queue === undefined || item === undefined) continue;
      let finished: boolean;
      try {
        finished = await this.#sendOne(socket, item);
      } catch {
        // The socket died under the frame: keep it (and its session's turn) for the next socket.
        item.offset = 0;
        this.#turns = [s, ...this.#turns.filter((turn) => turn !== s)];
        if (this.#socket === socket) this.#socket = null;
        return;
      }
      if (finished) {
        queue.shift();
        item.onSent?.();
      }
      if (queue.length > 0) {
        if (!this.#turns.includes(s)) this.#turns.push(s);
      } else this.#queues.delete(s);
    }
  }

  /** Sends the whole frame, or its next chunk; answers whether the frame is now fully sent. */
  async #sendOne(socket: WorkerSocket, item: Outgoing): Promise<boolean> {
    if (!item.raw && item.offset === 0 && item.bytes.length <= this.#max) {
      await socket.sendText(item.text);
      return true;
    }
    if (item.s === null) throw new Error('a connection frame is larger than the frame cap');
    const room = this.#max - HEADER_ROOM;
    const end = Math.min(item.bytes.length, item.offset + room);
    const final = end === item.bytes.length;
    await socket.sendBinary(
      encodeBinaryFrame({ s: item.s, id: item.id, offset: item.offset, final }, item.bytes.subarray(item.offset, end)),
    );
    item.offset = end;
    return final;
  }
}

/** Puts chunked frames back together; at most one per session is in flight (each session's frames are in order). */
export class FrameAssembler {
  readonly #maxBytes: number;
  readonly #parts = new Map<WorkerSessionId, { id: string; next: number; chunks: Uint8Array[] }>();

  constructor(maxBytes: number) {
    this.#maxBytes = maxBytes;
  }

  /** A binary frame in; the whole JSON text once its last chunk is here, else null. Throws on a gap or overrun. */
  push(frame: Uint8Array): string | null {
    const { header, bytes } = decodeBinaryFrame(frame);
    let part = this.#parts.get(header.s);
    if (header.offset === 0) {
      part = { id: header.id, next: 0, chunks: [] };
      this.#parts.set(header.s, part);
    }
    if (part?.id !== header.id || part.next !== header.offset) throw new Error('binary frame out of order');
    part.chunks.push(bytes.slice());
    part.next += bytes.length;
    if (part.next > this.#maxBytes) throw new Error('chunked frame exceeds the frame limit');
    if (!header.final) return null;
    this.#parts.delete(header.s);
    const whole = new Uint8Array(part.next);
    let at = 0;
    for (const chunk of part.chunks) {
      whole.set(chunk, at);
      at += chunk.length;
    }
    return decoder.decode(whole);
  }

  /** A new socket: half-received frames will be sent again from their start. */
  reset(): void {
    this.#parts.clear();
  }
}
