/**
 * Protocol 1.3, transfer in frames (ledger L.20, cc232): sync, collect and lanes over a connection that can carry
 * nothing but worker-wire frames — a lease RELAYED through AutoHUB, whose agent cannot reach the hub's HTTPS for a
 * bundle. The order is the ordinary `transfer` / `lane.clone` / `lane.push` with `road: 'frames'` (and empty `path`
 * and `token`); the bundle's bytes then ride THIS connection, under the order's own `s` and `id`:
 *
 *   xfer.chunk  sender → receiver   one piece of the bundle, base64, at most XFER_CHUNK_MAX bytes decoded (the frame
 *                                    stays under the shared 64 KiB, A0.4), numbered `seq` 1, 2, … per transfer
 *   xfer.ack    receiver → sender   every chunk up to `seq` is held (cumulative); the sender keeps at most
 *                                    XFER_WINDOW chunks unacknowledged
 *   xfer.end    sender → receiver   the last chunk went: how many, how many bytes, their SHA-256
 *   xfer.fail   either way          the transfer is over without its bytes (`error` says why)
 *
 * Directions: a clone (`transfer` kind `clone`, `lane.clone`) is hub → worker; a collect (`transfer` kind `collect`,
 * `lane.push`) is worker → hub, followed by its `transfer.result` / `lane.result` as on the HTTPS road.
 *
 * The receiver's checks, the same on both hosts (the Node one, ../wire/worker-xfer.ts; the Rust one,
 * src-tauri/tool-host/src/worker/xfer.rs): a frame over XFER_FRAME_MAX, a chunk over XFER_CHUNK_MAX, or bytes past
 * the order's size or `maxBytes` are `too-large`; a chunk past the next one is `out-of-order`; a chunk at or below the
 * last one held is a RESEND (ignored, acknowledged again), which is what makes the sequence resumable: after a
 * dropped socket the receiver acknowledges what it holds and the sender sends again from there. At `xfer.end` the
 * count, the size and the SHA-256 must match what arrived (and, for a clone, the order's own `size` and `sha256`), or
 * the transfer fails `mismatch`. Each refusal fails the transfer (`xfer.fail` to the other side), never the session.
 */
import type { WorkerSessionId } from './worker.ts';

/** Bytes one `xfer.chunk` carries, decoded: base64 plus its JSON stays well under 64 KiB. */
export const XFER_CHUNK_MAX = 32 * 1024;
/** The largest transfer frame accepted (the shared connection's frame, A0.4). */
export const XFER_FRAME_MAX = 64 * 1024;
/** Chunks in flight without an acknowledgement. */
export const XFER_WINDOW = 16;

/** The road an order's bytes take: the hub's HTTPS (absent: the default) or this connection's frames. */
export type TransferRoad = 'https' | 'frames';

export interface XferChunkMessage {
  readonly type: 'xfer.chunk';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly seq: number;
  readonly data: string;
}

export interface XferAckMessage {
  readonly type: 'xfer.ack';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly seq: number;
}

export interface XferEndMessage {
  readonly type: 'xfer.end';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly chunks: number;
  readonly size: number;
  readonly sha256: string;
}

export interface XferFailMessage {
  readonly type: 'xfer.fail';
  readonly s: WorkerSessionId;
  readonly id: string;
  readonly error: string;
}

export type XferMessage = XferChunkMessage | XferAckMessage | XferEndMessage | XferFailMessage;
export type XferFrameType = XferMessage['type'];

/** The four frames, announced together (`frames` in a worker's report) or not at all. */
export const XFER_FRAMES = [
  'xfer.chunk',
  'xfer.ack',
  'xfer.end',
  'xfer.fail',
] as const satisfies readonly XferFrameType[];

export function isXferType(type: unknown): type is XferFrameType {
  return typeof type === 'string' && (XFER_FRAMES as readonly string[]).includes(type);
}

/** Why a received transfer failed. */
export type XferRefusal = 'too-large' | 'out-of-order' | 'mismatch' | 'malformed';

/** What a receiver expects of a transfer (a clone names its bundle; a collect only bounds it). */
export interface XferExpect {
  readonly maxBytes: number;
  readonly size?: number;
  readonly sha256?: string;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** The decoded size of a base64 string, without decoding it. */
export function base64Bytes(text: string): number {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.floor((text.length * 3) / 4) - padding;
}

/** The outcome of checking one received `xfer.chunk` against the receiver's state. */
export type ChunkVerdict =
  | { readonly kind: 'next' }
  | { readonly kind: 'resend' }
  | { readonly kind: 'refuse'; readonly code: XferRefusal; readonly message: string };

/**
 * The receiver's check of one chunk (`frameBytes`: the frame's own size on the wire; `held`: the last seq held;
 * `received`: the bytes held so far). Shared by every receiver so both hosts refuse the same frames.
 */
export function checkChunk(
  chunk: { readonly seq: unknown; readonly data: unknown },
  frameBytes: number,
  held: number,
  received: number,
  expect: XferExpect,
): ChunkVerdict {
  if (frameBytes > XFER_FRAME_MAX)
    return { kind: 'refuse', code: 'too-large', message: 'a transfer frame carries at most 64 KiB' };
  if (typeof chunk.data !== 'string' || chunk.data.length % 4 !== 0 || !BASE64.test(chunk.data))
    return { kind: 'refuse', code: 'malformed', message: 'a chunk is not base64' };
  const bytes = base64Bytes(chunk.data);
  if (bytes > XFER_CHUNK_MAX) return { kind: 'refuse', code: 'too-large', message: 'a chunk carries at most 32 KiB' };
  if (typeof chunk.seq !== 'number' || !Number.isSafeInteger(chunk.seq) || chunk.seq < 1)
    return { kind: 'refuse', code: 'malformed', message: 'a chunk without its seq' };
  if (chunk.seq <= held) return { kind: 'resend' };
  if (chunk.seq !== held + 1)
    return { kind: 'refuse', code: 'out-of-order', message: `expected chunk ${String(held + 1)}` };
  const limit = Math.min(expect.maxBytes, expect.size ?? Number.MAX_SAFE_INTEGER);
  if (received + bytes > limit)
    return { kind: 'refuse', code: 'too-large', message: 'the transfer is larger than its order allows' };
  return { kind: 'next' };
}

/** The receiver's check at `xfer.end`: null when everything that arrived is what was sent (and what was ordered). */
export function checkEnd(
  end: { readonly chunks: unknown; readonly size: unknown; readonly sha256: unknown },
  held: number,
  received: number,
  sha256: string,
  expect: XferExpect,
): string | null {
  if (typeof end.sha256 !== 'string' || !SHA256.test(end.sha256)) return 'the end names no SHA-256';
  if (end.chunks !== held) return `the sender sent ${String(end.chunks)} chunks, ${String(held)} arrived`;
  if (end.size !== received) return 'the bytes that arrived are not the size sent';
  if (end.sha256 !== sha256) return 'the bytes that arrived do not have the SHA-256 sent';
  if (expect.size !== undefined && received !== expect.size) return 'the bundle is not the size ordered';
  if (expect.sha256 !== undefined && sha256 !== expect.sha256) return 'the bundle is not the one ordered';
  return null;
}
