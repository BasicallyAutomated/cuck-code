/**
 * Uploads over HTTP (protocol in src/api/contract/uploads.ts): create → chunks → complete, progress after
 * every chunk, cancel = abort + DELETE. Only api.worker drives it (`HttpBackend.startUpload`).
 */
import * as z from 'zod';
import type { Attachment, UploadOutcome, UploadSession } from '../../contract/index.ts';
import { ApiFailure, clientErrorBody, isAbortLike, UNREADABLE_FILE } from '../../errors.ts';
import type { UploadStartParams } from '../../protocol.ts';
import type { UploadContext } from '../backend.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpContext } from './types.ts';

export const attachmentSchema = z
  .object({
    id,
    name: z.string(),
    mimeType: z.string(),
    sizeBytes: count,
    url: z.string().min(1).nullable(),
    width: count.exactOptional(),
    height: count.exactOptional(),
    durationMs: count.exactOptional(),
    waveform: z.array(z.number().min(0).max(1)).readonly().exactOptional(),
    hasCaptions: z.boolean().exactOptional(),
    createdAt: timestamp,
  })
  .readonly();

/** `POST /v1/uploads`: what the server checks (servers validate with it; the client builds it in runChunkedUpload). */
export const uploadCreateRequestSchema = z
  .object({ name: z.string(), mimeType: z.string(), sizeBytes: count, conversationId: id.exactOptional() })
  .readonly();

export const uploadSessionSchema = z.object({ uploadId: id, chunkSizeBytes: z.number().int().positive() }).readonly();

/** Runs one chunked upload to its outcome. Never rejects: failures are `error` outcomes. */
export async function runChunkedUpload(
  http: HttpContext,
  params: UploadStartParams,
  ctx: UploadContext,
): Promise<UploadOutcome> {
  const { file } = params;
  const total = file.size;
  let session: UploadSession | undefined;
  try {
    session = await http.json(
      'createUpload',
      {
        body: {
          name: params.name,
          mimeType: params.mimeType,
          sizeBytes: total,
          ...(params.conversationId === undefined ? {} : { conversationId: params.conversationId }),
        },
      },
      uploadSessionSchema,
      ctx,
      null,
    );
    const { uploadId, chunkSizeBytes } = session;
    let loaded = 0;
    for (let index = 0; loaded < total || (total === 0 && index === 0); index += 1) {
      // Read from the file first: a file the browser cannot read fails here in words, not as "Failed to fetch".
      const chunk = await readChunk(file.slice(loaded, Math.min(total, loaded + chunkSizeBytes)));
      await sendChunk(
        () =>
          http.logged('uploadChunk', { uploadId, index }, ctx, (signal) =>
            http.request('uploadChunk', { path: { uploadId, index: String(index) } }, signal, { bytes: chunk }),
          ),
        ctx.signal,
      );
      loaded += chunk.size;
      ctx.onProgress({ uploadId: params.uploadId, loadedBytes: loaded, totalBytes: total });
      if (total === 0) break;
    }
    const attachment: Attachment = await http.json('completeUpload', { path: { uploadId } }, attachmentSchema, ctx, {
      uploadId,
    });
    return { kind: 'completed', attachment };
  } catch (error) {
    if (ctx.signal.aborted || isAbortLike(error)) {
      if (session) await discard(http, session.uploadId);
      return { kind: 'cancelled' };
    }
    if (error instanceof ApiFailure) {
      if (error.body.code === 'cancelled') return { kind: 'cancelled' };
      return { kind: 'error', error: error.body };
    }
    return { kind: 'error', error: http.networkFailure(error).body };
  }
}

/** How many times a chunk told to slow down (429) is sent again before the upload fails. */
const CHUNK_RETRIES = 8;
/** How many times a chunk whose send failed in the browser (a dropped connection) is sent again. */
const NETWORK_RETRIES = 6;
/** The first wait before a dropped chunk is sent again (doubling each time, at most NETWORK_WAIT_MAX_MS). */
const NETWORK_WAIT_MS = 500;
const NETWORK_WAIT_MAX_MS = 8_000;

/** One chunk's bytes, read now; a read that fails is UNREADABLE_FILE (2026-12-11, Sample.zip). */
async function readChunk(slice: Blob): Promise<Blob> {
  try {
    return new Blob([await slice.arrayBuffer()]);
  } catch {
    throw new ApiFailure(clientErrorBody('validation', UNREADABLE_FILE, false));
  }
}

/**
 * Sends one chunk; told to slow down (`rate_limited`, 2026-12-11: a big upload failed at the first refused
 * chunk), it waits as long as the server says (else a second, longer each time) and sends it again. Any other failure,
 * or a cancel, ends it.
 */
async function sendChunk(send: () => Promise<unknown>, signal: AbortSignal): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await send();
      return;
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      // A dropped connection (2026-12-11): the server takes the
      // same chunk again (uploads/module.ts: a resend of the last one is accepted), so it is sent again after a wait.
      const dropped = error.body.code === 'network' && attempt <= NETWORK_RETRIES;
      const slowed = error.body.code === 'rate_limited' && attempt <= CHUNK_RETRIES;
      if (!dropped && !slowed) throw error;
      const wait = dropped
        ? Math.min(NETWORK_WAIT_MAX_MS, NETWORK_WAIT_MS * 2 ** (attempt - 1))
        : (error.body.retryAfterMs ?? 1_000 * attempt);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', stop);
          resolve();
        }, wait);
        const stop = (): void => {
          clearTimeout(timer);
          reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
        };
        signal.addEventListener('abort', stop, { once: true });
      });
    }
  }
}

/** Best effort: tell the server to drop a cancelled upload's chunks. */
async function discard(http: HttpContext, uploadId: string): Promise<void> {
  const controller = new AbortController();
  try {
    await http.logged('cancelUpload', { uploadId }, controller, (signal) =>
      http.request('cancelUpload', { path: { uploadId } }, signal),
    );
  } catch {
    // The server expires abandoned uploads on its own.
  }
}
