/**
 * A message channel: one JSON message per frame (an NDJSON line over stdio, a WebSocket text frame). The wire
 * server and client (./server.ts, ./client.ts) speak the protocol over any of them.
 */
export interface FrameChannel {
  send(frame: string): void;
  onFrame(listener: (frame: string) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

/** Two connected in-memory channels (tests; an in-process client for a host in the same runtime). */
export function channelPair(): readonly [FrameChannel, FrameChannel] {
  const make = () => ({ frames: [] as ((frame: string) => void)[], closes: [] as (() => void)[], closed: false });
  const a = make();
  const b = make();
  const side = (self: ReturnType<typeof make>, other: ReturnType<typeof make>): FrameChannel => ({
    send(frame) {
      if (self.closed) return;
      queueMicrotask(() => {
        for (const listener of other.frames) listener(frame);
      });
    },
    onFrame(listener) {
      self.frames.push(listener);
    },
    onClose(listener) {
      self.closes.push(listener);
    },
    close() {
      if (self.closed) return;
      self.closed = true;
      other.closed = true;
      queueMicrotask(() => {
        for (const listener of [...self.closes, ...other.closes]) listener();
      });
    },
  });
  return [side(a, b), side(b, a)];
}

/** Splits a byte/text stream into lines (NDJSON framing); refuses a line longer than `maxBytes`. */
export class LineSplitter {
  #buffer = '';
  readonly #maxBytes: number;
  readonly #decoder = new TextDecoder();

  constructor(maxBytes: number) {
    this.#maxBytes = maxBytes;
  }

  /** The complete lines in `chunk` (and what came before it); throws when a line grows past the limit. */
  push(chunk: Uint8Array | string): string[] {
    this.#buffer += typeof chunk === 'string' ? chunk : this.#decoder.decode(chunk, { stream: true });
    const lines = this.#buffer.split('\n');
    this.#buffer = lines.pop() ?? '';
    if (this.#buffer.length > this.#maxBytes) {
      this.#buffer = '';
      throw new Error('frame too large');
    }
    return lines.map((line) => line.replace(/\r$/, '')).filter((line) => line !== '');
  }
}
