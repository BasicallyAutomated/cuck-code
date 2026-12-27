/**
 * In-process transport: the same MockBackend and RPC handlers api.worker runs, called directly (jsdom
 * unit tests; no workers). Loaded lazily by createInProcessApiClient so the mock data never reaches the
 * app's main bundle.
 *
 * It keeps the worker boundary's semantics: params, results and events are structured-cloned (a value
 * that could not cross postMessage fails here too), handlers run asynchronously, and an aborted signal
 * rejects the call at once while the handler sees its own signal abort.
 */
import { brand } from '#brand';
import type { MethodName, ParamsOf, ResultOf } from '../workers/rpc/protocol.ts';
import { RpcError } from '../workers/rpc/client.ts';
import type { RpcHandlerContext } from '../workers/rpc/server.ts';
import { abortedFailure } from './errors.ts';
import type { ApiTransport } from './facade.ts';
import type { InProcessApiOptions } from './index.ts';
import type { ApiSchema } from './protocol.ts';
import { createApiHandlers } from './worker/handlers.ts';
import { MockBackend } from './worker/mock-backend.ts';

/**
 * Blobs stay as they are, also as a direct field (an upload's `file`): jsdom's Blob is not
 * structured-cloneable, a worker's is.
 */
function cross<T>(value: T): T {
  if (value instanceof Blob) return value;
  if (typeof value === 'object' && value !== null && Object.values(value).some((field) => field instanceof Blob)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => [key, field instanceof Blob ? field : structuredClone(field)]),
    ) as T;
  }
  return structuredClone(value);
}

export interface InProcessTransport {
  readonly transport: ApiTransport;
  dispose(): void;
}

type Topic = keyof ApiSchema['events'];

export function createInProcessTransport(options: InProcessApiOptions): InProcessTransport {
  const listeners = new Map<Topic, Set<(payload: never) => void>>();
  const emit = <T extends Topic>(topic: T, payload: ApiSchema['events'][T]): void => {
    for (const listener of [...(listeners.get(topic) ?? [])]) (listener as (value: unknown) => void)(cross(payload));
  };
  const backend = new MockBackend({
    events: (event) => {
      emit('api.event', event);
    },
    scenario: options.scenario,
    seed: options.seed,
    deltaSink: (message) => {
      options.deltaSink(cross(message));
    },
    ...(options.latencyScale === undefined ? {} : { latencyScale: options.latencyScale }),
    placeholders: { appName: brand.app.name },
  });
  const handlers = createApiHandlers(() => backend) as unknown as Readonly<
    Record<string, (params: unknown, ctx: RpcHandlerContext<ApiSchema>) => unknown>
  >;

  const transport: ApiTransport = {
    call<M extends MethodName<ApiSchema>>(
      method: M,
      params: ParamsOf<ApiSchema, M>,
      signal?: AbortSignal,
    ): Promise<ResultOf<ApiSchema, M>> {
      if (signal?.aborted === true) return Promise.reject(abortedFailure());
      const controller = new AbortController();
      const ctx: RpcHandlerContext<ApiSchema> = {
        signal: controller.signal,
        progress: () => undefined,
        emit,
        transferResult: () => undefined,
      };
      const handler = handlers[method];
      if (!handler) return Promise.reject(new RpcError('bad-request', `unknown method ${method}`));
      return new Promise<ResultOf<ApiSchema, M>>((resolve, reject) => {
        const onAbort = (): void => {
          controller.abort();
          reject(abortedFailure());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        // A microtask hop, like a message: callers attach handlers before the backend starts.
        Promise.resolve()
          .then(() => handler(cross(params), ctx))
          .then(
            (value) => {
              resolve(cross(value) as ResultOf<ApiSchema, M>);
            },
            (error: unknown) => {
              reject(error instanceof Error ? error : new RpcError('handler-error', String(error)));
            },
          )
          .finally(() => {
            signal?.removeEventListener('abort', onAbort);
          });
      });
    },
    on(topic, listener) {
      let set = listeners.get(topic);
      if (!set) {
        set = new Set();
        listeners.set(topic, set);
      }
      const entry = listener as (payload: never) => void;
      set.add(entry);
      return () => {
        set.delete(entry);
      };
    },
    setRealtime(active) {
      backend.setRealtime(active);
    },
  };

  return {
    transport,
    dispose: () => {
      listeners.clear();
      backend.dispose();
    },
  };
}
