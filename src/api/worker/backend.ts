/**
 * What api.worker serves: one Backend per worker (MockBackend today, HttpBackend for a real server).
 * Both run off the UI thread; the main thread only ever sees the RPC facade (src/api/index.ts).
 *
 * Both are composed the same way: a small core (streams, uploads, realtime, the request log) plus one
 * handler table per feature for its `request` endpoints — `src/api/worker/http/<feature>.ts` and
 * `src/api/worker/mock/<feature>.ts`, spread into HTTP_ROUTES / the MockBackend's handler table. The
 * compiler checks each table is complete (`HandlersFor<typeof featureApi>`).
 *
 * Contract for implementations:
 *  - `request` and the other request methods reject with `ApiFailure` (src/api/errors.ts) carrying the
 *    contract error body, and honour `signal` (abort → reject promptly; the caller maps it to `cancelled`).
 *  - `startStream` reports lifecycle events through `onEvent` in order and resolves with the terminal
 *    outcome (it rejects only when the request fails before any event: the `errorBeforeStart` case).
 *    Token deltas never go to `onEvent`: they are posted to the delta sink (markdown.worker's port) as
 *    `stream.open` / `stream.append` / `stream.end`, keyed by the assistant's client id.
 *  - `cancelStream` asks the server to stop; the stream itself then ends with `message.stopped` (or with
 *    `message.error` when the server refuses). Before `message.created` there is no reply to stop: the
 *    outcome is then `{ kind: 'error', error: { code: 'cancelled' }, partial: null }` with no further
 *    event — a user stop the UI must not present as a failure (see StreamHandle.cancel).
 *  - `startUpload` reports progress through `onProgress` and resolves with the outcome; it never rejects
 *    (a failure is an `error` outcome, `cancelUpload` makes it `cancelled`).
 *  - Pushes (realtime events, connection status, session changes) go to the `events` sink the backend was
 *    created with; api.worker forwards them to the main thread as `api.event`.
 */
import type {
  ApiErrorBody,
  ApiEvent,
  EndpointId,
  EndpointParams,
  EndpointResult,
  EndpointTable,
  FeatureApi,
  Id,
  IdsOfKind,
  ParamsOfEndpoint,
  Presence,
  CallMedia,
  RealtimeAction,
  RequestEndpointId,
  RequestParts,
  ResultOfEndpoint,
  StreamLifecycleEvent,
  StreamOutcome,
  UploadOutcome,
  UploadProgress,
} from '../contract/index.ts';
import type { RequestLogEntry, StreamStartParams, UploadStartParams } from '../protocol.ts';
import type { DeltaPortMessage } from '../../workers/markdown/protocol.ts';

export type DeltaSink = (message: DeltaPortMessage) => void;

export interface CallContext {
  readonly signal: AbortSignal;
}

export interface StreamContext extends CallContext {
  readonly onEvent: (event: StreamLifecycleEvent) => void;
}

export interface UploadContext extends CallContext {
  readonly onProgress: (progress: UploadProgress) => void;
}

/** Where a backend pushes realtime events, connection status and session changes. */
export type EventSink = (event: ApiEvent) => void;

/** One handler per `request` endpoint of a table. */
export type EndpointHandlers<T extends EndpointTable> = {
  readonly [K in IdsOfKind<T, 'request'>]: (
    params: ParamsOfEndpoint<T[K]>,
    ctx: CallContext,
  ) => Promise<ResultOfEndpoint<T[K]>>;
};

/** The handler table a feature's worker fragment must provide: one entry per `request` endpoint. */
export type HandlersFor<A extends FeatureApi> = A extends FeatureApi<infer T> ? EndpointHandlers<T> : never;

/** Every `request` endpoint's handler (the spread of all feature fragments). */
export type AllHandlers = {
  readonly [K in RequestEndpointId]: (params: EndpointParams<K>, ctx: CallContext) => Promise<EndpointResult<K>>;
};

export interface Backend {
  /** Serves any `request` endpoint (the generated RPC methods all land here). */
  request<K extends RequestEndpointId>(
    endpoint: K,
    params: EndpointParams<K>,
    ctx: CallContext,
  ): Promise<EndpointResult<K>>;
  startStream(params: StreamStartParams, ctx: StreamContext): Promise<StreamOutcome>;
  cancelStream(streamId: string, ctx: CallContext): Promise<null>;
  startUpload(params: UploadStartParams, ctx: UploadContext): Promise<UploadOutcome>;
  cancelUpload(uploadId: string): Promise<null>;
  /** Opens (true) or closes (false) the realtime connection; idempotent. */
  setRealtime(active: boolean): void;
  /** Best effort: dropped while the connection is not open. */
  sendRealtime(action: RealtimeAction): void;
  /** Dev/e2e: replace a conversation's thread with `count` generated messages (mock backend only). */
  preloadMessages(conversationId: Id, count: number): Promise<null>;
  /** Dev/e2e: someone else types, then sends a message (mock backend only; see MockRealtime). */
  simulateIncoming(conversationId: Id | null): Promise<null>;
  /** Dev/e2e: someone's presence changes (mock backend only; see MockRealtime). */
  simulatePresence(personId: Id | null, presence: Presence | null): Promise<null>;
  /** Dev/e2e: someone calls the user (mock backend only; see CallSimulation in ./mock/calls.ts). */
  simulateCall(conversationId: Id | null, media: CallMedia): Promise<null>;
  /** Dev/e2e: the connection goes down or comes back (mock backend only; see MockRealtime). */
  simulateConnection(online: boolean): Promise<null>;
  /** Content-free log of settled requests (endpoint ids, ids and page queries — never message text). */
  requestLog(): readonly RequestLogEntry[];
  /** Stops every running stream, upload, connection and pending request. */
  dispose(): void;
}

/**
 * Oldest entries are dropped beyond this, so a long dev session cannot grow the log without bound. It holds a walk
 * through the 10,000-message thread whole: 100 pages of messages, each followed by the info-line reads of its ~50
 * replies (the e2e paging walk counts the pages in it).
 */
export const REQUEST_LOG_LIMIT = 20_000;

/** The bounded request log both backends keep. */
export class RequestLog {
  readonly #entries: RequestLogEntry[] = [];
  readonly #now: () => number;

  constructor(now: () => number) {
    this.#now = now;
  }

  record(endpoint: EndpointId, params: unknown, outcome: RequestLogEntry['outcome'], error?: ApiErrorBody): void {
    this.#entries.push({ endpoint, params, at: this.#now(), outcome, ...(error ? { error } : {}) });
    if (this.#entries.length > REQUEST_LOG_LIMIT) this.#entries.splice(0, this.#entries.length - REQUEST_LOG_LIMIT);
  }

  entries(): readonly RequestLogEntry[] {
    return [...this.#entries];
  }
}

/**
 * What the request log keeps of a request: its path parameters (ids) and query (page cursors), never its
 * body (user text, settings values, passwords). Null when there is neither.
 */
export function logParamsOf(params: unknown): unknown {
  const { path, query } = params as RequestParts;
  if (path === undefined && query === undefined) return null;
  return { ...path, ...(query === undefined ? {} : { query }) };
}
