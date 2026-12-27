/**
 * The ApiClient implementation shared by the worker-backed client and the in-process one: both reach the
 * same RPC handlers (src/api/worker/handlers.ts), over a MessagePort or by a direct call, so their
 * behavior — errors, streams, uploads, cancellation, pushed events — is identical.
 *
 *  - Feature methods come from each feature's `client` builder (FEATURE_APIS), given `request` and `stream`.
 *  - Request methods reject with ApiRequestError (contract error body) for every failure, including an
 *    aborted signal (`cancelled`) and a crashed worker (`unavailable`).
 *  - Streams: `docId` is the assistant's client id; lifecycle events reach `onEvent` in order (they are
 *    pushed before the stream's result on the same channel); `done` never rejects — a failure, a crashed
 *    worker (`stream_interrupted`) or a disposed client is an `error` outcome; `cancel()` asks the backend
 *    to stop, and the outcome reports whether it did. A stop before the reply existed is an `error`
 *    outcome coded `cancelled` (StreamHandle.cancel): a user action, not a failure.
 *  - Uploads: the same shape (`done` never rejects, progress pushed per upload id).
 *  - `subscribe`: fan-out of `api.event`; the realtime connection is open while anyone subscribes.
 */
import type { MethodName, ParamsOf, ResultOf } from '../workers/rpc/protocol.ts';
import { ApiRequestError, type ApiClient, type CoreClient, type UploadHandle, type UploadOptions } from './client.ts';
import {
  FEATURE_APIS,
  type ApiEvent,
  type ClientTools,
  type EndpointTable,
  type FeatureClient,
  type Message,
  type Presence,
  type CallMedia,
  type RequestOptions,
  type StreamHandle,
  type StreamLifecycleEvent,
  type StreamOptions,
  type StreamOutcome,
  type StreamRequest,
  type UploadOutcome,
  type UploadProgress,
} from './contract/index.ts';
import { toApiErrorBody } from './errors.ts';
import type { ApiSchema, RequestLogEntry } from './protocol.ts';
import { uuidv7 } from '../lib/uuid.ts';

export type StreamEventPayload = ApiSchema['events']['stream.event'];

const DEFAULT_UPLOAD = { name: 'file', mimeType: 'application/octet-stream' } as const;

/** How the facade reaches the handlers. */
export interface ApiTransport {
  call<M extends MethodName<ApiSchema>>(
    method: M,
    params: ParamsOf<ApiSchema, M>,
    signal?: AbortSignal,
  ): Promise<ResultOf<ApiSchema, M>>;
  /** Every push of one topic (`stream.event`, `upload.progress`, `api.event`). */
  on<T extends keyof ApiSchema['events']>(topic: T, listener: (payload: ApiSchema['events'][T]) => void): () => void;
  /** Whether the realtime connection should be open (kept across worker respawns by the transport). */
  setRealtime(active: boolean): void;
}

export interface ApiFacade {
  readonly client: ApiClient;
  requestLog(): Promise<readonly RequestLogEntry[]>;
  preloadMessages(conversationId: string, count: number): Promise<void>;
  simulateIncoming(conversationId: string | null): Promise<void>;
  simulatePresence(personId: string | null, presence: Presence | null): Promise<void>;
  simulateCall(conversationId: string | null, media: CallMedia): Promise<void>;
  simulateConnection(online: boolean): Promise<void>;
  /** Stops routing pushed events (outstanding `done` promises still settle via their calls). */
  dispose(): void;
}

/** A throwing listener must not break event routing, but it must still be reported. */
function reportLater(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

function safely<T>(listener: (value: T) => void, value: T): void {
  try {
    listener(value);
  } catch (error) {
    reportLater(error);
  }
}

export function createApiFacade(transport: ApiTransport): ApiFacade {
  const streams = new Map<string, (event: StreamLifecycleEvent) => void>();
  const uploads = new Map<string, (progress: UploadProgress) => void>();
  const subscribers = new Set<(event: ApiEvent) => void>();
  const unsubscribes = [
    transport.on('stream.event', ({ streamId, event }) => {
      streams.get(streamId)?.(event);
    }),
    transport.on('upload.progress', (progress) => {
      uploads.get(progress.uploadId)?.(progress);
    }),
    transport.on('api.event', (event) => {
      for (const listener of [...subscribers]) safely(listener, event);
    }),
  ];

  async function request<M extends MethodName<ApiSchema>>(
    method: M,
    params: ParamsOf<ApiSchema, M>,
    options?: RequestOptions,
  ): Promise<ResultOf<ApiSchema, M>> {
    try {
      return await transport.call(method, params, options?.signal);
    } catch (error) {
      throw new ApiRequestError(toApiErrorBody(error));
    }
  }

  function stream(start: StreamRequest, docId: string, options: StreamOptions): StreamHandle {
    const streamId = uuidv7();
    /** Aborts the request without a cancel (`detach`): the server's reply keeps running. */
    const watching = new AbortController();
    /** Latest server view of the reply, for the outcome of a stream that dies without a terminal event. */
    let partial: Message | null = null;
    let settled = false;
    streams.set(streamId, (event) => {
      if (event.type === 'message.created' || event.type === 'message.completed' || event.type === 'message.stopped') {
        partial = event.message;
      }
      safely(options.onEvent, event);
    });
    const done = transport
      .call('streamStart', { ...start, streamId }, watching.signal)
      .then(
        (outcome) => outcome,
        (error: unknown): StreamOutcome => ({ kind: 'error', error: toApiErrorBody(error, 'stream'), partial }),
      )
      .finally(() => {
        settled = true;
        streams.delete(streamId);
      });
    return {
      docId,
      done,
      cancel() {
        if (settled) return;
        transport.call('streamCancel', { streamId }).catch(() => {
          // Fire-and-forget: the stream's outcome reports whether the stop happened.
        });
      },
      detach() {
        if (settled) return;
        watching.abort();
      },
    };
  }

  function upload(file: Blob, options: UploadOptions = {}): UploadHandle {
    const uploadId = uuidv7();
    let settled = false;
    const { onProgress } = options;
    if (onProgress)
      uploads.set(uploadId, (progress) => {
        safely(onProgress, progress);
      });
    const ownName = (file as Partial<File>).name;
    const done = transport
      .call('uploadStart', {
        uploadId,
        file,
        name: options.name ?? (ownName !== undefined && ownName !== '' ? ownName : DEFAULT_UPLOAD.name),
        mimeType: options.mimeType ?? (file.type === '' ? DEFAULT_UPLOAD.mimeType : file.type),
        ...(options.conversationId === undefined ? {} : { conversationId: options.conversationId }),
      })
      .then(
        (outcome) => outcome,
        (error: unknown): UploadOutcome => {
          const body = toApiErrorBody(error);
          return body.code === 'cancelled' ? { kind: 'cancelled' } : { kind: 'error', error: body };
        },
      )
      .finally(() => {
        settled = true;
        uploads.delete(uploadId);
      });
    return {
      uploadId,
      done,
      cancel() {
        if (settled) return;
        transport.call('uploadCancel', { uploadId }).catch(() => {
          // Fire-and-forget: the outcome reports whether the upload stopped.
        });
      },
    };
  }

  const tools: ClientTools<EndpointTable> = {
    request: (endpoint, params, options) => request(endpoint, params as never, options),
    stream,
  };
  const features = Object.assign(
    {},
    ...FEATURE_APIS.map((api) => ('client' in api ? api.client(tools) : {})),
  ) as FeatureClient;

  const core: CoreClient = {
    subscribe(listener) {
      const wrapped = (event: ApiEvent): void => {
        listener(event);
      };
      subscribers.add(wrapped);
      if (subscribers.size === 1) transport.setRealtime(true);
      return () => {
        if (!subscribers.delete(wrapped)) return;
        if (subscribers.size === 0) transport.setRealtime(false);
      };
    },
    sendTyping(conversationId, typing) {
      transport.call('realtimeSend', { type: 'typing', conversationId, typing }).catch(() => {
        // Best effort: a typing indicator is not worth an error.
      });
    },
    sendRealtime(action) {
      transport.call('realtimeSend', action).catch(() => {
        // Fire-and-forget by contract: the sender sees the outcome in the events that follow (or their absence).
      });
    },
    setViewing(resource, viewing) {
      transport.call('realtimeSend', { type: 'viewing', resource, viewing }).catch(() => {
        // Best effort, like typing: presence on a board is not worth an error.
      });
    },
    upload,
  };

  const client: ApiClient = { ...features, ...core };

  return {
    client,
    requestLog: () => request('requestLog', null),
    preloadMessages: async (conversationId, count) => {
      await request('preloadMessages', { conversationId, count });
    },
    simulateIncoming: async (conversationId) => {
      await request('simulateIncoming', { conversationId });
    },
    simulatePresence: async (personId, presence) => {
      await request('simulatePresence', { personId, presence });
    },
    simulateCall: async (conversationId, media) => {
      await request('simulateCall', { conversationId, media });
    },
    simulateConnection: async (online) => {
      await request('simulateConnection', { online });
    },
    dispose() {
      for (const off of unsubscribes) off();
      streams.clear();
      uploads.clear();
      if (subscribers.size > 0) transport.setRealtime(false);
      subscribers.clear();
    },
  };
}
