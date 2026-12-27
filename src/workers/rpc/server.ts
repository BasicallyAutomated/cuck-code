/**
 * Typed RPC server: the worker side of the envelope in protocol.ts.
 *
 *  - `hello` → `onInit(init, ports)` → `ready`. Requests that arrive while init is still running wait for
 *    it. If init throws, the error is rethrown out-of-band: in a dedicated worker that surfaces as the
 *    Worker's 'error' event, so the owner respawns at once instead of waiting out the handshake timeout.
 *  - One AbortController per request; 'cancel' aborts it. Handlers should pass `ctx.signal` down and
 *    check it between units of work. Exactly one 'res' is sent per request, even after a cancel (the
 *    client drops it silently), so the protocol never has to guess whether an answer is still coming.
 *  - `ctx.progress` resets the client's watchdog for long requests (throttled, so calling it per item
 *    is cheap). `ctx.emit` pushes events; the returned server can emit outside requests (streams).
 *  - Handler errors → {ok:false}: an RpcError keeps its code (app codes such as an API error carry their
 *    body in `data`); anything else becomes 'handler-error'; anything after a cancel becomes 'cancelled'.
 *    An unknown method is answered with 'bad-request' rather than dropped, so the caller is not left
 *    waiting on its watchdog.
 *  - Malformed messages, unknown kinds and duplicate request ids are dropped and logged (dev).
 *
 * Latest-wins (e.g.) is the caller's policy: abort the
 * older request through its signal on the client side.
 */
import { RpcError, defaultRpcLogger, type RpcLogger } from './client.ts';
import {
  RPC_VERSION,
  type EventTopic,
  type MethodName,
  type ParamsOf,
  type ResultOf,
  type RpcEnvelope,
  type RpcErrorBody,
  type RpcPort,
  type RpcSchema,
} from './protocol.ts';

export interface RpcHandlerContext<S extends RpcSchema> {
  /** Aborted when the client cancels the request (abort, watchdog timeout) or the server is disposed. */
  readonly signal: AbortSignal;
  /** Liveness ping: resets this request's watchdog on the client. Throttled; call freely. */
  progress(): void;
  /** Pushes an event to the client. */
  emit<T extends EventTopic<S>>(topic: T, payload: S['events'][T], transfer?: readonly Transferable[]): void;
  /** Transferables to move (not copy) with this request's result. */
  transferResult(transfer: readonly Transferable[]): void;
}

/**
 * One handler per method, sync or async. TypeScript widens string-literal results of async functions
 * against this union return type, so an async handler whose result type is a literal returns
 * `'done' as const` (object and number results are unaffected).
 */
export type RpcHandlers<S extends RpcSchema> = {
  readonly [M in MethodName<S>]: (
    params: ParamsOf<S, M>,
    ctx: RpcHandlerContext<S>,
  ) => Promise<ResultOf<S, M>> | ResultOf<S, M>;
};

export interface RpcServerOptions<S extends RpcSchema> {
  readonly name: string;
  /** Runs once per `hello`; `ports` are the MessagePorts transferred with it. */
  readonly onInit: (init: S['init'], ports: readonly MessagePort[]) => Promise<S['ready']> | S['ready'];
  readonly handlers: RpcHandlers<S>;
  readonly log?: RpcLogger;
}

export interface RpcServer<S extends RpcSchema> {
  /** True once `ready` has been sent. */
  readonly initialized: boolean;
  /** Pushes an event outside any request (e.g. stream patches driven by another port). */
  emit<T extends EventTopic<S>>(topic: T, payload: S['events'][T], transfer?: readonly Transferable[]): void;
  /** Aborts every running request and stops listening. */
  dispose(): void;
}

/** Minimum spacing of progress messages per request; far below any sensible watchdog budget. */
const PROGRESS_INTERVAL_MS = 25;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function isRequestId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function toErrorBody(error: unknown, aborted: boolean): RpcErrorBody {
  if (aborted) return { code: 'cancelled', message: 'request cancelled' };
  if (error instanceof RpcError) return error.toBody();
  const message = error instanceof Error ? `${error.name}: ${error.message}` : 'handler failed';
  return { code: 'handler-error', message };
}

function rethrowOutOfBand(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

export function createRpcServer<S extends RpcSchema>(scope: RpcPort, options: RpcServerOptions<S>): RpcServer<S> {
  const { name, handlers } = options;
  const log = options.log ?? defaultRpcLogger(name);
  const active = new Map<number, AbortController>();
  let initPromise: Promise<boolean> | undefined;
  let initialized = false;
  let disposed = false;

  function post(message: RpcEnvelope, transfer: readonly Transferable[] = []): boolean {
    if (disposed) return false;
    try {
      scope.postMessage(message, [...transfer]);
      return true;
    } catch (error) {
      log('postMessage failed', { kind: message.kind, error: error instanceof Error ? error.name : 'unknown' });
      return false;
    }
  }

  function emit(topic: string, payload: unknown, transfer: readonly Transferable[] = []): void {
    post({ kind: 'event', topic, payload }, transfer);
  }

  function respondError(id: number, error: RpcErrorBody): void {
    post({ kind: 'res', id, ok: false, error });
  }

  function onHello(data: Readonly<Record<string, unknown>>, ports: readonly MessagePort[]): void {
    if (initPromise) {
      log('dropped duplicate hello');
      return;
    }
    if (data['v'] !== RPC_VERSION) {
      // No ready: the client's handshake timeout reports the mismatch (e.g. a stale cached worker file).
      log('dropped hello with protocol version mismatch', { v: String(data['v']) });
      return;
    }
    initPromise = (async () => {
      try {
        const info = await options.onInit(data['init'], ports);
        if (disposed) return false;
        initialized = post({ kind: 'ready', v: RPC_VERSION, info });
        return initialized;
      } catch (error) {
        log('init failed');
        rethrowOutOfBand(error);
        return false;
      }
    })();
  }

  async function onRequest(id: number, method: string, params: unknown): Promise<void> {
    if (active.has(id)) {
      log('dropped duplicate request id', { id });
      return;
    }
    const handler = Object.hasOwn(handlers, method)
      ? (handlers as Readonly<Record<string, RpcHandlers<S>[MethodName<S>]>>)[method]
      : undefined;
    if (!handler) {
      log('unknown method', { method });
      respondError(id, { code: 'bad-request', message: `${name}: unknown method "${method}"` });
      return;
    }
    if (!initPromise) {
      respondError(id, { code: 'bad-request', message: `${name}: request before hello` });
      return;
    }
    const controller = new AbortController();
    active.set(id, controller);
    let resultTransfer: readonly Transferable[] = [];
    let lastProgress = Number.NEGATIVE_INFINITY;
    const ctx: RpcHandlerContext<S> = {
      signal: controller.signal,
      progress: () => {
        const now = performance.now();
        if (controller.signal.aborted || now - lastProgress < PROGRESS_INTERVAL_MS) return;
        lastProgress = now;
        post({ kind: 'progress', id });
      },
      emit: (topic, payload, transfer) => {
        emit(topic, payload, transfer);
      },
      transferResult: (transfer) => {
        resultTransfer = transfer;
      },
    };
    try {
      if (!(await initPromise)) {
        respondError(id, { code: 'bad-request', message: `${name}: worker init failed` });
        return;
      }
      const value: unknown = await handler(params, ctx);
      if (controller.signal.aborted) {
        respondError(id, toErrorBody(undefined, true));
      } else if (!post({ kind: 'res', id, ok: true, value }, resultTransfer)) {
        // Most likely a DataCloneError: the result itself cannot cross the boundary.
        respondError(id, { code: 'handler-error', message: `${name}.${method}: result could not be posted` });
      }
    } catch (error) {
      respondError(id, toErrorBody(error, controller.signal.aborted));
    } finally {
      active.delete(id);
    }
  }

  function onMessage(event: MessageEvent): void {
    if (disposed) return;
    const data: unknown = event.data;
    if (!isRecord(data) || typeof data['kind'] !== 'string') {
      log('dropped malformed message');
      return;
    }
    const kind = data['kind'];
    switch (kind) {
      case 'hello':
        onHello(data, event.ports);
        return;
      case 'req': {
        const id = data['id'];
        const method = data['method'];
        if (!isRequestId(id) || typeof method !== 'string') {
          log('dropped malformed req');
          return;
        }
        void onRequest(id, method, data['params']);
        return;
      }
      case 'cancel': {
        const id = data['id'];
        if (!isRequestId(id)) {
          log('dropped malformed cancel');
          return;
        }
        // An unknown id is normal here: the response may already be on its way.
        active.get(id)?.abort();
        return;
      }
      default:
        log('dropped message of unexpected kind', { kind });
    }
  }

  function onMessageError(): void {
    // The request id is unreadable, so nobody can be answered; the client's watchdog covers the caller.
    log('messageerror');
  }

  scope.addEventListener('message', onMessage);
  scope.addEventListener('messageerror', onMessageError);
  (scope as { start?: () => void }).start?.();

  return {
    get initialized() {
      return initialized;
    },
    emit(topic, payload, transfer) {
      emit(topic, payload, transfer);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scope.removeEventListener('message', onMessage);
      scope.removeEventListener('messageerror', onMessageError);
      for (const controller of active.values()) controller.abort();
      active.clear();
    },
  };
}
