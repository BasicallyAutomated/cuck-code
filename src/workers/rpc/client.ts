/**
 * Typed RPC client: the main-thread side of a worker (or any MessagePort) speaking the envelope in
 * protocol.ts. Environment-neutral, so a worker could also drive another port with it.
 *
 * Guarantees:
 *  - Every call settles exactly once: with the result, or with an RpcError whose `code` says why
 *    ('cancelled', 'timeout', 'worker-crashed', 'handler-error', 'bad-request', 'disposed', app codes).
 *  - Requests are held until the `ready` handshake, so watchdog budgets measure work, not worker start-up.
 *  - Per-request watchdog: `budgetMs` (per call, or per method — optionally a function of the params),
 *    reset by every 'progress' message. On expiry the call rejects with 'timeout', a 'cancel' is sent,
 *    and `onCrash` is told: a worker stuck past its budget is presumed wedged (ReDoS, infinite loop),
 *    and the owner (managed.ts) decides whether to respawn.
 *  - Guards: anything that is not a well-formed envelope of a kind this side accepts, a response or
 *    progress for an unknown id, a topic outside `topics` — dropped and logged (dev), never thrown.
 *    Logs carry kinds/ids/method names only, never payloads (content-free logging policy).
 */
import {
  RPC_VERSION,
  type EventTopic,
  type MethodName,
  type ParamsOf,
  type ResultOf,
  type RpcErrorBody,
  type RpcPort,
  type RpcSchema,
} from './protocol.ts';

export type RpcErrorCode =
  | 'cancelled'
  | 'timeout'
  | 'worker-crashed'
  | 'handler-error'
  | 'bad-request'
  | 'degraded'
  | 'disposed'
  | (string & Record<never, never>);

export class RpcError extends Error {
  readonly code: RpcErrorCode;
  readonly data: unknown;

  constructor(code: RpcErrorCode, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }

  toBody(): RpcErrorBody {
    return this.data === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, data: this.data };
  }
}

export function isRpcError(error: unknown, code?: RpcErrorCode): error is RpcError {
  return error instanceof RpcError && (code === undefined || error.code === code);
}

/** Why a client considers its worker broken. */
export type RpcCrashReason =
  | { readonly kind: 'handshake-timeout'; readonly timeoutMs: number }
  | { readonly kind: 'bad-handshake' }
  | { readonly kind: 'timeout'; readonly method: string; readonly budgetMs: number }
  | { readonly kind: 'messageerror' };

/** One pushed event, discriminated by topic. */
export type RpcEventOf<S extends RpcSchema> = {
  [T in EventTopic<S>]: { readonly topic: T; readonly payload: S['events'][T] };
}[EventTopic<S>];

/** Watchdog budget per method: fixed, or derived from the params (e.g. 250 ms + 1 ms/KB). */
export type RpcBudgets<S extends RpcSchema> = {
  readonly [M in MethodName<S>]?: number | ((params: ParamsOf<S, M>) => number);
};

export type RpcLogger = (event: string, detail?: Readonly<Record<string, string | number | boolean>>) => void;

export interface RpcClientOptions<S extends RpcSchema> {
  /** Used in logs and error messages. */
  readonly name: string;
  readonly init: S['init'];
  /** Transferred with `hello` (e.g. MessagePorts inside `init`). */
  readonly transfer?: readonly Transferable[];
  /** `ready` must arrive within this; otherwise `ready` rejects with 'timeout' and onCrash fires. */
  readonly handshakeTimeoutMs: number;
  /** Every pushed event (in addition to `on()` listeners). */
  readonly onEvent?: (event: RpcEventOf<S>) => void;
  /** Runs synchronously on `ready`, BEFORE requests queued during start-up are sent. */
  readonly onReady?: (info: S['ready']) => void;
  /** The worker is presumed broken (see RpcCrashReason). */
  readonly onCrash?: (reason: RpcCrashReason) => void;
  /** Default watchdog budgets per method (a call's own `budgetMs` wins). */
  readonly budgets?: RpcBudgets<S>;
  /** Known event topics; when given, other topics are dropped as malformed. */
  readonly topics?: readonly EventTopic<S>[];
  /** Diagnostics sink; default: console.warn in dev builds, silent in production. */
  readonly log?: RpcLogger;
}

export interface RpcCallOptions {
  readonly signal?: AbortSignal;
  readonly transfer?: readonly Transferable[];
  /** Watchdog budget for this call (ms, reset by progress). Overrides the method default. */
  readonly budgetMs?: number;
}

export type RpcClientState = 'handshaking' | 'ready' | 'failed' | 'disposed';

export interface RpcClient<S extends RpcSchema> {
  /** Resolves with the worker's ready info; rejects on handshake timeout / bad handshake / dispose. */
  readonly ready: Promise<S['ready']>;
  readonly state: RpcClientState;
  /** In-flight + queued calls. */
  readonly pendingCount: number;
  call<M extends MethodName<S>>(method: M, params: ParamsOf<S, M>, options?: RpcCallOptions): Promise<ResultOf<S, M>>;
  on<T extends EventTopic<S>>(topic: T, listener: (payload: S['events'][T]) => void): () => void;
  /** Rejects everything outstanding with `code` and detaches from the port (does not close it). */
  dispose(code?: RpcErrorCode): void;
}

/**
 * When a watchdog timer fires this much later than scheduled, the main thread itself was blocked and
 * the response may be waiting in the queue behind the timer: grant one grace period instead of declaring
 * the worker dead (a false crash costs a respawn and counts toward the circuit breaker).
 */
const LATE_TIMER_THRESHOLD_MS = 50;
const MAX_GRACE_MS = 250;
/** Ids of abandoned calls whose responses may still arrive (dropped silently); bounded. */
const MAX_ABANDONED_IDS = 1024;

interface Pending {
  readonly id: number;
  readonly method: string;
  readonly params: unknown;
  readonly transfer: readonly Transferable[];
  readonly budgetMs: number | undefined;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: RpcError) => void;
  readonly detachAbort: () => void;
  sent: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** performance.now() at which the current timer should fire. */
  due: number;
  graceUsed: boolean;
}

/**
 * Dev-only console diagnostics. The RPC runtime also runs inside workers, where platform.log does not
 * exist; main-thread owners may pass `log` to route through platform.log instead. Content-free by
 * construction: only event names, kinds, ids and method names are ever passed.
 */
export function defaultRpcLogger(name: string): RpcLogger {
  return (event, detail) => {
    if (!import.meta.env.DEV) return;
    // eslint-disable-next-line no-console -- see above: no platform logger exists inside workers.
    console.warn(`[rpc:${name}] ${event}`, detail ?? '');
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function isRequestId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isErrorBody(value: unknown): value is RpcErrorBody {
  return isRecord(value) && typeof value['code'] === 'string' && typeof value['message'] === 'string';
}

function resolveBudget(value: unknown, params: unknown): number | undefined {
  const budget = typeof value === 'function' ? (value as (params: unknown) => unknown)(params) : value;
  return typeof budget === 'number' && Number.isFinite(budget) && budget > 0 ? budget : undefined;
}

export function createRpcClient<S extends RpcSchema>(port: RpcPort, options: RpcClientOptions<S>): RpcClient<S> {
  const { name } = options;
  const log = options.log ?? defaultRpcLogger(name);
  const topics = options.topics ? new Set<string>(options.topics) : undefined;
  const budgets = options.budgets as Readonly<Record<string, unknown>> | undefined;
  const pending = new Map<number, Pending>();
  const abandoned = new Set<number>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  let state: RpcClientState = 'handshaking';
  let nextId = 1;

  let resolveReady!: (info: S['ready']) => void;
  let rejectReady!: (error: RpcError) => void;
  const ready = new Promise<S['ready']>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // Callers that only use call() never observe `ready`; its rejection must not surface as unhandled.
  void ready.catch(() => undefined);

  const handshakeTimer = setTimeout(() => {
    if (state !== 'handshaking') return;
    fail(new RpcError('timeout', `${name}: no ready handshake within ${String(options.handshakeTimeoutMs)} ms`), {
      kind: 'handshake-timeout',
      timeoutMs: options.handshakeTimeoutMs,
    });
  }, options.handshakeTimeoutMs);

  const isReady = (): boolean => state === 'ready';

  function abandon(id: number): void {
    abandoned.add(id);
    if (abandoned.size > MAX_ABANDONED_IDS) {
      const oldest = abandoned.values().next();
      if (oldest.done !== true) abandoned.delete(oldest.value);
    }
  }

  function settle(entry: Pending): void {
    pending.delete(entry.id);
    clearTimeout(entry.timer);
    entry.detachAbort();
  }

  function rejectEntry(entry: Pending, error: RpcError): void {
    settle(entry);
    entry.reject(error);
  }

  function rejectAll(code: RpcErrorCode, message: string): void {
    for (const entry of [...pending.values()]) {
      if (entry.sent) abandon(entry.id);
      rejectEntry(entry, new RpcError(code, message));
    }
  }

  function postCancel(id: number): void {
    try {
      port.postMessage({ kind: 'cancel', id });
    } catch {
      // The port is gone; the worker cannot be running the request either.
    }
  }

  function armWatchdog(entry: Pending, delayMs: number): void {
    clearTimeout(entry.timer);
    entry.due = performance.now() + delayMs;
    entry.timer = setTimeout(() => {
      onWatchdog(entry);
    }, delayMs);
  }

  function onWatchdog(entry: Pending): void {
    if (pending.get(entry.id) !== entry || entry.budgetMs === undefined) return;
    const lateness = performance.now() - entry.due;
    if (lateness > LATE_TIMER_THRESHOLD_MS && !entry.graceUsed) {
      entry.graceUsed = true;
      armWatchdog(entry, Math.min(entry.budgetMs, MAX_GRACE_MS));
      return;
    }
    abandon(entry.id);
    postCancel(entry.id);
    rejectEntry(
      entry,
      new RpcError('timeout', `${name}.${entry.method}: no progress within ${String(entry.budgetMs)} ms`),
    );
    log('watchdog timeout', { method: entry.method, budgetMs: entry.budgetMs });
    options.onCrash?.({ kind: 'timeout', method: entry.method, budgetMs: entry.budgetMs });
  }

  function send(entry: Pending): void {
    try {
      port.postMessage({ kind: 'req', id: entry.id, method: entry.method, params: entry.params }, [...entry.transfer]);
    } catch (error) {
      // DataCloneError (non-cloneable params) or a closed port: this call cannot be delivered.
      rejectEntry(entry, new RpcError('bad-request', `${name}.${entry.method}: ${describe(error)}`));
      return;
    }
    entry.sent = true;
    if (entry.budgetMs !== undefined) armWatchdog(entry, entry.budgetMs);
  }

  function fail(error: RpcError, reason: RpcCrashReason): void {
    state = 'failed';
    clearTimeout(handshakeTimer);
    rejectReady(error);
    rejectAll('worker-crashed', `${name}: worker never became ready`);
    log(reason.kind);
    options.onCrash?.(reason);
  }

  function dispatchEvent(topic: string, payload: unknown): void {
    options.onEvent?.({ topic, payload } as RpcEventOf<S>);
    const set = listeners.get(topic);
    if (!set) return;
    for (const listener of [...set]) {
      try {
        listener(payload);
      } catch (error) {
        // One faulty listener must not starve the others; rethrow out-of-band so it is still reported.
        setTimeout(() => {
          throw error;
        }, 0);
      }
    }
  }

  function onMessage(event: MessageEvent): void {
    if (state === 'disposed') return;
    const data: unknown = event.data;
    if (!isRecord(data) || typeof data['kind'] !== 'string') {
      log('dropped malformed message');
      return;
    }
    const kind = data['kind'];
    switch (kind) {
      case 'ready': {
        if (state !== 'handshaking') {
          log('dropped unexpected ready', { state });
          return;
        }
        clearTimeout(handshakeTimer);
        if (data['v'] !== RPC_VERSION) {
          fail(new RpcError('bad-request', `${name}: protocol version mismatch`), { kind: 'bad-handshake' });
          return;
        }
        state = 'ready';
        const info = data['info'] as S['ready'];
        try {
          options.onReady?.(info);
        } catch (error) {
          setTimeout(() => {
            throw error;
          }, 0);
        }
        // onReady may have disposed the client; re-read the state rather than trusting the narrowing above.
        for (const entry of [...pending.values()]) {
          if (!entry.sent && pending.get(entry.id) === entry && isReady()) send(entry);
        }
        resolveReady(info);
        return;
      }
      case 'res': {
        const id = data['id'];
        if (!isRequestId(id) || typeof data['ok'] !== 'boolean') {
          log('dropped malformed res');
          return;
        }
        const entry = pending.get(id);
        if (!entry?.sent) {
          if (!abandoned.delete(id)) log('dropped res for unknown id', { id });
          return;
        }
        if (data['ok']) {
          settle(entry);
          entry.resolve(data['value']);
          return;
        }
        const body = data['error'];
        if (!isErrorBody(body)) {
          rejectEntry(entry, new RpcError('bad-request', `${name}.${entry.method}: malformed error response`));
          return;
        }
        rejectEntry(entry, new RpcError(body.code, body.message, body.data));
        return;
      }
      case 'progress': {
        const id = data['id'];
        if (!isRequestId(id)) {
          log('dropped malformed progress');
          return;
        }
        const entry = pending.get(id);
        if (!entry?.sent) {
          if (!abandoned.has(id)) log('dropped progress for unknown id', { id });
          return;
        }
        entry.graceUsed = false;
        if (entry.budgetMs !== undefined) armWatchdog(entry, entry.budgetMs);
        return;
      }
      case 'event': {
        const topic = data['topic'];
        if (typeof topic !== 'string' || (topics && !topics.has(topic))) {
          log('dropped event with unknown topic', { topic: String(topic) });
          return;
        }
        dispatchEvent(topic, data['payload']);
        return;
      }
      default:
        log('dropped message of unexpected kind', { kind });
    }
  }

  function onMessageError(): void {
    if (state === 'disposed') return;
    // A message from the worker could not be deserialized; we cannot know which call it answered.
    log('messageerror');
    rejectAll('worker-crashed', `${name}: a message from the worker could not be deserialized`);
    options.onCrash?.({ kind: 'messageerror' });
  }

  port.addEventListener('message', onMessage);
  port.addEventListener('messageerror', onMessageError);
  // MessagePorts deliver nothing until started when listeners are attached with addEventListener.
  (port as { start?: () => void }).start?.();

  try {
    port.postMessage({ kind: 'hello', v: RPC_VERSION, init: options.init }, [...(options.transfer ?? [])]);
  } catch (error) {
    // Report asynchronously so the caller has attached its handlers by the time onCrash runs.
    queueMicrotask(() => {
      if (state === 'handshaking') {
        fail(new RpcError('bad-request', `${name}: could not send hello: ${describe(error)}`), {
          kind: 'bad-handshake',
        });
      }
    });
  }

  return {
    ready,
    get state() {
      return state;
    },
    get pendingCount() {
      return pending.size;
    },

    call<M extends MethodName<S>>(method: M, params: ParamsOf<S, M>, callOptions: RpcCallOptions = {}) {
      return new Promise<ResultOf<S, M>>((resolve, reject) => {
        if (state === 'disposed') {
          reject(new RpcError('disposed', `${name}.${method}: client disposed`));
          return;
        }
        if (state === 'failed') {
          reject(new RpcError('worker-crashed', `${name}.${method}: worker never became ready`));
          return;
        }
        const { signal } = callOptions;
        if (signal?.aborted === true) {
          reject(new RpcError('cancelled', `${name}.${method}: aborted`));
          return;
        }
        const id = nextId++;
        const onAbort = (): void => {
          const entry = pending.get(id);
          if (!entry) return;
          if (entry.sent) {
            abandon(id);
            postCancel(id);
          }
          rejectEntry(entry, new RpcError('cancelled', `${name}.${method}: aborted`));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        const entry: Pending = {
          id,
          method,
          params,
          transfer: callOptions.transfer ?? [],
          budgetMs:
            callOptions.budgetMs === undefined
              ? resolveBudget(budgets?.[method], params)
              : resolveBudget(callOptions.budgetMs, params),
          resolve,
          reject,
          detachAbort: () => {
            signal?.removeEventListener('abort', onAbort);
          },
          sent: false,
          timer: undefined,
          due: 0,
          graceUsed: false,
        };
        pending.set(id, entry);
        if (state === 'ready') send(entry);
      });
    },

    on(topic, listener) {
      let set = listeners.get(topic);
      if (!set) {
        set = new Set();
        listeners.set(topic, set);
      }
      const stored = listener as (payload: unknown) => void;
      set.add(stored);
      return () => {
        set.delete(stored);
      };
    },

    dispose(code: RpcErrorCode = 'disposed') {
      if (state === 'disposed') return;
      const wasHandshaking = state === 'handshaking';
      state = 'disposed';
      clearTimeout(handshakeTimer);
      port.removeEventListener('message', onMessage);
      port.removeEventListener('messageerror', onMessageError);
      if (wasHandshaking) rejectReady(new RpcError(code, `${name}: disposed before ready`));
      rejectAll(code, `${name}: client disposed`);
      abandoned.clear();
      listeners.clear();
    },
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
}
