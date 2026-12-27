/**
 * Docker's multiplexed attach stream, read as it arrives (the whole-buffer reader is ../engine.ts › demux). A
 * non-TTY exec's output is framed: an 8-byte header (stream 1 = stdout, 2 = stderr; then 0, 0, 0; then the size,
 * big-endian u32) and that many bytes. Frames split across reads are joined here; nothing past `maxFrame` is
 * buffered (a frame header claiming more is a broken stream, and the reader stops).
 */

export interface DemuxedChunk {
  readonly stream: 'stdout' | 'stderr';
  readonly bytes: Buffer;
}

const HEADER = 8;

export class StreamDemuxer {
  readonly #maxFrame: number;
  #pending: Buffer = Buffer.alloc(0);
  #broken = false;

  constructor(maxFrame = 16 * 1024 * 1024) {
    this.#maxFrame = maxFrame;
  }

  /** True once a frame header was impossible: everything after it is ignored. */
  get broken(): boolean {
    return this.#broken;
  }

  /** Feeds one read; answers the complete frames it finished, in order. */
  push(chunk: Buffer): readonly DemuxedChunk[] {
    if (this.#broken) return [];
    this.#pending = this.#pending.length === 0 ? chunk : Buffer.concat([this.#pending, chunk]);
    const out: DemuxedChunk[] = [];
    let offset = 0;
    while (this.#pending.length - offset >= HEADER) {
      const kind = this.#pending[offset];
      const size = this.#pending.readUInt32BE(offset + 4);
      if ((kind !== 0 && kind !== 1 && kind !== 2) || size > this.#maxFrame) {
        this.#broken = true;
        this.#pending = Buffer.alloc(0);
        return out;
      }
      if (this.#pending.length - offset - HEADER < size) break;
      const bytes = this.#pending.subarray(offset + HEADER, offset + HEADER + size);
      offset += HEADER + size;
      if (size > 0) out.push({ stream: kind === 2 ? 'stderr' : 'stdout', bytes: Buffer.from(bytes) });
    }
    this.#pending = offset === 0 ? this.#pending : Buffer.from(this.#pending.subarray(offset));
    return out;
  }
}

/** One frame as the engine writes it (the tests' fake engine, and the demuxer's own tests). */
export function frame(stream: 'stdout' | 'stderr', bytes: Buffer): Buffer {
  const header = Buffer.alloc(HEADER);
  header[0] = stream === 'stderr' ? 2 : 1;
  header.writeUInt32BE(bytes.length, 4);
  return Buffer.concat([header, bytes]);
}
