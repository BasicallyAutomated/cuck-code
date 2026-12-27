/**
 * The SDK client: the app's typed API (every feature's client methods, generated from the same contract fragments,
 * src/api/contract) over a transport — HTTP + SSE + WebSocket against the app folder's engine, or the mock backend in process.
 * The app itself keeps its worker-based client (src/api); this one is for the CLI, scripts and third parties.
 *
 *   const client = createClient(await httpTransport({ baseUrl: 'http://127.0.0.1:<port>', token: attach.token }));
 *   const projects = await client.api.listCodeProjects({ limit: 20 });
 */
import {
  FEATURE_APIS,
  type ApiErrorBody,
  type ApiEvent,
  type ClientTools,
  type CodeRealtimeAction,
  type EndpointTable,
  type FeatureClient,
  type StreamHandle,
  type StreamOutcome,
  type UploadOutcome,
  type UploadProgress,
} from '../../../src/api/contract/index.ts';
import { ApiFailure } from '../../../src/api/errors.ts';
import type { Backend } from '../../../src/api/worker/backend.ts';
import { replyDocOf, type DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';

/** What a transport hands the client: a backend, and where its pushes and deltas arrive. */
export interface Transport {
  readonly backend: Backend;
  /** Called once by the client: realtime events and the connection's status. */
  connectEvents(sink: (event: ApiEvent) => void): void;
  /** Called once by the client: reply text deltas, keyed by the assistant message's client id. */
  connectDeltas(sink: (message: DeltaPortMessage) => void): void;
  /** Resolves once the transport has nothing left to write (absent: it writes nothing; none does since L.13). */
  settled?(): Promise<void>;
}

/** A failed request: the contract's error envelope (`body.code` from the closed set; `message` is never UI copy). */
export class SdkError extends Error {
  readonly body: ApiErrorBody;

  constructor(body: ApiErrorBody) {
    super(`${body.code}: ${body.message}`);
    this.name = 'SdkError';
    this.body = body;
  }
}

function toSdkError(error: unknown): SdkError {
  if (error instanceof SdkError) return error;
  if (error instanceof ApiFailure) return new SdkError(error.body);
  return new SdkError({
    code: 'unknown',
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
    requestId: '',
  });
}

export interface SdkClient {
  /** Every endpoint as a typed method (`client.api.readCodeFile(projectId, { path })`), as in the app. */
  readonly api: FeatureClient;
  /**
   * Realtime events (terminal output, test progress, diagnostics, messages, the connection's status). The connection is
   * open while anyone listens. Returns the unsubscribe function.
   */
  subscribe(listener: (event: ApiEvent) => void): () => void;
  /**
   * Uploads a file through the chunked upload protocol (src/api/contract/uploads.ts) and resolves with how it ended
   * (never rejects: a failure is an outcome). The attachment's id is the `uploadId` an import request names.
   */
  upload(
    file: Blob,
    name: string,
    mimeType: string,
    options?: { readonly signal?: AbortSignal; readonly onProgress?: (progress: UploadProgress) => void },
  ): Promise<UploadOutcome>;
  /** Terminal input, language-server traffic (best effort). */
  sendCodeAction(action: CodeRealtimeAction): void;
  /** A reply's text as it streams (deltas for the stream whose `assistantClientMessageId` is `docId`). */
  onDelta(docId: string, listener: (delta: string) => void): () => void;
  /**
   * Resolves once the transport has nothing left to write in the background. There is no token store since L.13 (the
   * launch token is read from the engine's attach file), so today it resolves at once; callers may still await it.
   */
  settled(): Promise<void>;
  /** Stops everything (streams, the connection). */
  dispose(): void;
}

export function createClient(transport: Transport): SdkClient {
  const { backend } = transport;
  const subscribers = new Set<(event: ApiEvent) => void>();
  const deltaListeners = new Map<string, Set<(delta: string) => void>>();
  transport.connectEvents((event) => {
    for (const listener of subscribers) listener(event);
  });
  transport.connectDeltas((message) => {
    if (message.type !== 'stream.append') return;
    // A coding reply streams each stretch of its words into a document of its own: all of them are the reply's text.
    for (const listener of deltaListeners.get(replyDocOf(message.docId)) ?? []) listener(message.delta);
  });

  const stream: ClientTools<EndpointTable>['stream'] = (start, docId, options): StreamHandle => {
    const streamId = crypto.randomUUID();
    let settled = false;
    const controller = new AbortController();
    const done: Promise<StreamOutcome> = backend
      .startStream({ ...start, streamId }, { signal: controller.signal, onEvent: options.onEvent })
      .catch((error: unknown): StreamOutcome => ({ kind: 'error', error: toSdkError(error).body, partial: null }))
      .finally(() => {
        settled = true;
      });
    return {
      docId,
      done,
      cancel() {
        if (settled) return;
        backend.cancelStream(streamId, { signal: new AbortController().signal }).catch(() => {
          // The outcome reports whether the stop happened.
        });
      },
      detach() {
        // The request is dropped without a stop: the reply runs on, and can be re-attached to.
        if (!settled) controller.abort();
      },
    };
  };

  const tools: ClientTools<EndpointTable> = {
    request: async (endpoint, params, options) => {
      try {
        return await backend.request(endpoint, params as never, {
          signal: options?.signal ?? new AbortController().signal,
        });
      } catch (error) {
        throw toSdkError(error);
      }
    },
    stream,
  };
  const api = Object.assign(
    {},
    ...FEATURE_APIS.map((feature) => ('client' in feature ? feature.client(tools) : {})),
  ) as FeatureClient;

  return {
    api,
    subscribe(listener) {
      subscribers.add(listener);
      if (subscribers.size === 1) backend.setRealtime(true);
      return () => {
        if (!subscribers.delete(listener)) return;
        if (subscribers.size === 0) backend.setRealtime(false);
      };
    },
    upload(file, name, mimeType, options) {
      return backend
        .startUpload(
          { uploadId: crypto.randomUUID(), file, name, mimeType },
          {
            signal: options?.signal ?? new AbortController().signal,
            onProgress: options?.onProgress ?? (() => undefined),
          },
        )
        .catch((error: unknown): UploadOutcome => ({ kind: 'error', error: toSdkError(error).body }));
    },
    sendCodeAction(action) {
      backend.sendRealtime(action);
    },
    onDelta(docId, listener) {
      const set = deltaListeners.get(docId) ?? new Set();
      set.add(listener);
      deltaListeners.set(docId, set);
      return () => {
        set.delete(listener);
        if (set.size === 0) deltaListeners.delete(docId);
      };
    },
    settled() {
      return transport.settled ? transport.settled() : Promise.resolve();
    },
    dispose() {
      subscribers.clear();
      deltaListeners.clear();
      backend.dispose();
    },
  };
}
