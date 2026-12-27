import type { ApiErrorBody } from './errors.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint } from './define.ts';

/**
 * A stored file. `url` is remote: images and downloads load through the media proxy
 * (`ApiClient.fetchImage(url)`), never straight from the webview.
 */
export interface Attachment {
  readonly id: Id;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** Null while the server is still processing the file. */
  readonly url: string | null;
  /** Images only, in pixels. */
  readonly width?: number;
  readonly height?: number;
  /** Audio (a voice message): its length, when the server knows it. */
  readonly durationMs?: number;
  /** Audio: loudness samples from 0 to 1 (about 40), drawn as the player's waveform. */
  readonly waveform?: readonly number[];
  /** Audio and video: a captions track exists (WebVTT, `ApiClient.fetchCaptions`). */
  readonly hasCaptions?: boolean;
  readonly createdAt: IsoTimestamp;
}

/**
 * Upload protocol (chunked, all inside api.worker — the main thread only sees progress and the outcome):
 *  1. `POST /v1/uploads` with UploadCreateRequest → UploadSession (the id and the chunk size to use);
 *  2. `PUT /v1/uploads/:uploadId/chunks/:index` with the raw bytes of chunk `index` (0-based,
 *     `application/octet-stream`), one at a time; progress is reported after each;
 *  3. `POST /v1/uploads/:uploadId/complete` → the Attachment.
 * Cancel aborts the chunk in flight and sends `DELETE /v1/uploads/:uploadId`.
 */
export interface UploadCreateRequest {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** Where it will be sent, when known (lets the server apply that conversation's limits). */
  readonly conversationId?: Id;
}

export interface UploadSession {
  readonly uploadId: Id;
  /** Bytes per chunk the server wants (the last chunk may be shorter). */
  readonly chunkSizeBytes: number;
}

/** Progress of one upload (main thread: `UploadOptions.onProgress`). */
export interface UploadProgress {
  readonly uploadId: string;
  readonly loadedBytes: number;
  readonly totalBytes: number;
}

/** How an upload ended. `done` never rejects: a failure is an outcome, like a stream's. */
export type UploadOutcome =
  | { readonly kind: 'completed'; readonly attachment: Attachment }
  /** Stopped by `UploadHandle.cancel()` (the user's own action: never shown as a failure). */
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'error'; readonly error: ApiErrorBody };

/** Worker-internal endpoints (the client calls `ApiClient.upload`, which drives all four). */
export const uploadsApi = defineApi({
  endpoints: {
    createUpload: endpoint.post('/v1/uploads').body<UploadCreateRequest>().internal<UploadSession>(),
    uploadChunk: endpoint.put('/v1/uploads/:uploadId/chunks/:index').internal<null>(),
    completeUpload: endpoint.post('/v1/uploads/:uploadId/complete').internal<Attachment>(),
    cancelUpload: endpoint.delete('/v1/uploads/:uploadId').internal<null>(),
  },
});
