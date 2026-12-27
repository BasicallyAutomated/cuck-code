/**
 * ApiClient — the ONLY way UI code talks to the backend. On the main thread it is a thin RPC facade
 * over src/api/worker/api.worker.ts (MockBackend today, HttpBackend later); all fetching, SSE parsing,
 * JSON parsing and validation happen off the UI thread.
 *
 * Its methods are composed: every feature contributes its own (`client` in `src/api/contract/<feature>.ts`,
 * listed in FEATURE_APIS), and the core adds `subscribe` (realtime events, connection and session state),
 * `sendTyping`, `sendRealtime` and `upload`. The type below is derived, so a feature's methods appear (or disappear) with
 * its contract file — call sites stay `api.getLab({ signal })`, fully typed.
 *
 * Stream token deltas never touch the main thread: api.worker forwards them over a MessageChannel
 * directly to markdown.worker, keyed by the assistant message's client id (`docId`), and the main
 * thread only receives render patches (+ a text delta) from markdown.worker.
 */
import type {
  ApiErrorBody,
  ApiEvent,
  FeatureClient,
  Id,
  RealtimeAction,
  UploadOutcome,
  UploadProgress,
} from './contract/index.ts';

export type { RequestOptions, StreamHandle, StreamOptions } from './contract/index.ts';

export interface UploadOptions {
  /** The file name to store (default: the File's own name, else `file`). */
  readonly name?: string;
  /** Default: the Blob's type, else `application/octet-stream`. */
  readonly mimeType?: string;
  /** Where the file will be sent, when known. */
  readonly conversationId?: Id;
  /** After every chunk. */
  readonly onProgress?: (progress: UploadProgress) => void;
}

export interface UploadHandle {
  readonly uploadId: string;
  /** Settles once; never rejects (a failure is an `error` outcome, a cancel `cancelled`). */
  readonly done: Promise<UploadOutcome>;
  /** Stops the upload; `done` then resolves `{ kind: 'cancelled' }` (unless it already finished). */
  cancel(): void;
}

/** The core methods every app has, whatever its features. */
export interface CoreClient {
  /**
   * Everything api.worker pushes: realtime events (`message.created`, `typing`, …), the connection's
   * `realtime.status`, `realtime.resync`, and `session.changed` (the auth hook: `reason: 'expired'` means
   * the session ended — show sign-in). The realtime connection is open while at least one listener is
   * subscribed. Returns the unsubscribe function.
   */
  subscribe(listener: (event: ApiEvent) => void): () => void;
  /** Tells the others in a conversation that the user is (or stopped) typing. Best effort. */
  sendTyping(conversationId: Id, typing: boolean): void;
  /**
   * Sends an action over the realtime connection (voice mode's audio, a call's negotiation, the coding workspace's
   * terminal input and language-server traffic, whose answers arrive through `subscribe`). Fire-and-forget: dropped
   * while the connection is not open, so a caller keeps its own subscription open while it sends.
   */
  sendRealtime(action: RealtimeAction): void;
  /**
   * Tells the server the user is (or stopped) looking at `resource` (`project:p-1`); everyone looking at it gets
   * a `viewers` event. Best effort (dropped while the connection is not open; send it again after `open`).
   */
  setViewing(resource: string, viewing: boolean): void;
  /** Uploads a file in chunks inside api.worker (progress, cancel); the result is an Attachment. */
  upload(file: Blob, options?: UploadOptions): UploadHandle;
}

export type ApiClient = FeatureClient & CoreClient;

/** Thrown (rejected) by request methods; carries the contract error body. */
export class ApiRequestError extends Error {
  readonly body: ApiErrorBody;
  constructor(body: ApiErrorBody) {
    super(body.code);
    this.name = 'ApiRequestError';
    this.body = body;
  }
}
