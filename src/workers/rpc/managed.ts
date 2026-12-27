/**
 * Managed worker: an RpcClient over a Worker that survives crashes.
 *
 *  - Crash = handshake timeout (incl. the packaged-WebView2 silent hang), a call exceeding its watchdog
 *    budget, a 'messageerror', the Worker's 'error' event (script load failure, uncaught exception —
 *    also how a failed `onInit` reports itself), or `spawn()` throwing (e.g. CSP).
 *  - On a crash the worker is terminated, its in-flight calls reject with 'worker-crashed' (or 'timeout'
 *    for the call that tripped the watchdog) and are NOT retried — a call may be what killed the worker;
 *    callers decide. A replacement is spawned after an exponential backoff, and `onRespawn` runs once it
 *    is ready, before calls queued meanwhile are sent, so callers can resend state (e.g. active streams).
 *  - Circuit breaker: at most `maxRespawns` respawns per sliding `windowMs`; the crash after that switches
 *    to 'degraded' for the rest of the session (the caller's plain-text fallback), and every call then
 *    rejects at once with 'degraded'. Generations that crash before their handshake completes also count
 *    without any time limit: a worker that never starts (silent hang, CSP, script load failure) crashes
 *    only once per handshake timeout, which with a long timeout would otherwise outpace the window and
 *    respawn forever while parked calls and `ready` hang. So `maxRespawns + 1` consecutive failed starts
 *    degrade too, however long they take.
 *  - Calls made before a worker is ready (start-up, respawn) wait in the manager, not in a client, so a
 *    worker that dies during its handshake does not take them down; they go to the next generation that
 *    becomes ready (honouring their AbortSignal meanwhile) or fail with 'degraded' / 'disposed'.
 *  - `getState()`/`subscribe()` expose 'starting' | 'ready' | 'respawning' | 'degraded' | 'disposed'
 *    (useSyncExternalStore-compatible). Subscribers are notified last in each transition, after the
 *    respawn is scheduled, `ready` settled and parked calls flushed or failed, and each one is isolated, so a
 *    subscriber that throws or re-enters the manager cannot leave a transition half done.
 */
import {
  RpcError,
  createRpcClient,
  defaultRpcLogger,
  type RpcBudgets,
  type RpcCallOptions,
  type RpcClient,
  type RpcCrashReason,
  type RpcEventOf,
  type RpcLogger,
} from './client.ts';
import type { EventTopic, MethodName, ParamsOf, ResultOf, RpcPort, RpcSchema } from './protocol.ts';

export type ManagedWorkerState = 'starting' | 'ready' | 'respawning' | 'degraded' | 'disposed';

/**
 * What managed.ts needs from a Worker (a real Worker satisfies it; tests pass fakes). An intersection,
 * not `extends`, so the 'error' overloads add to RpcPort's instead of replacing them.
 */
export type WorkerLike = RpcPort & {
  terminate(): void;
  addEventListener(type: 'error', listener: (event: Event) => void): void;
  removeEventListener(type: 'error', listener: (event: Event) => void): void;
};

export type ManagedCrashReason = RpcCrashReason | { readonly kind: 'error' } | { readonly kind: 'spawn-failed' };

export interface ManagedInit<S extends RpcSchema> {
  readonly init: S['init'];
  readonly transfer?: readonly Transferable[];
}

export interface ManagedWorkerOptions<S extends RpcSchema> {
  readonly name: string;
  /** Creates a fresh Worker (called again on every respawn). */
  readonly spawn: () => WorkerLike;
  /**
   * Init payload per spawn (1-based). A function because transferred values (MessagePorts) are consumed
   * by each hello, so a respawn needs new ones.
   */
  readonly init: (generation: number) => ManagedInit<S>;
  /** Default 10 s. */
  readonly handshakeTimeoutMs?: number;
  readonly budgets?: RpcBudgets<S>;
  readonly topics?: readonly EventTopic<S>[];
  /** First respawn delay; doubles per respawn within the window. Default 250 ms. */
  readonly backoffInitialMs?: number;
  /** Default 4 s. */
  readonly backoffMaxMs?: number;
  /** Respawns allowed per window (and consecutive failed starts allowed) before degrading. Default 2. */
  readonly maxRespawns?: number;
  /** Sliding window of the circuit breaker for workers that did start. Default 30 s. */
  readonly windowMs?: number;
  /** Every pushed event, from whichever worker generation is current. */
  readonly onEvent?: (event: RpcEventOf<S>) => void;
  /**
   * After any worker is ready, the first one included, before `onRespawn` and the calls queued meanwhile: what a
   * call made here sends reaches the worker before everything that waited for it.
   */
  readonly onReady?: (info: S['ready'], generation: number) => void;
  /** After a replacement is ready (not on the first start); queued calls are sent right after it. */
  readonly onRespawn?: (info: S['ready'], generation: number) => void;
  readonly onCrash?: (reason: ManagedCrashReason, generation: number) => void;
  readonly log?: RpcLogger;
}

export interface ManagedWorker<S extends RpcSchema> {
  /** First successful handshake; rejects with 'degraded' / 'disposed' if there never is one. */
  readonly ready: Promise<S['ready']>;
  /** Ready info of the current worker (undefined until ready). */
  readonly readyInfo: S['ready'] | undefined;
  /** 1-based spawn counter. */
  readonly generation: number;
  call<M extends MethodName<S>>(method: M, params: ParamsOf<S, M>, options?: RpcCallOptions): Promise<ResultOf<S, M>>;
  on<T extends EventTopic<S>>(topic: T, listener: (payload: S['events'][T]) => void): () => void;
  getState(): ManagedWorkerState;
  subscribe(listener: (state: ManagedWorkerState) => void): () => void;
  dispose(): void;
}

interface Parked {
  readonly start: (client: RpcClient<RpcSchema>) => void;
  readonly fail: (error: RpcError) => void;
}

const DEFAULTS = {
  handshakeTimeoutMs: 10_000,
  backoffInitialMs: 250,
  backoffMaxMs: 4_000,
  maxRespawns: 2,
  windowMs: 30_000,
} as const;

/** Rethrows out-of-band: one faulty callback must not break the manager, but it must still be reported. */
function reportLater(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

type WorkerCrashListener = (name: string, reason: ManagedCrashReason, generation: number) => void;

const crashListeners = new Set<WorkerCrashListener>();

/**
 * Every managed worker's crashes, app-wide, after its own `onCrash`: the error reporting hook
 * (src/app/lifecycle/errors, capability `lifecycle.errorReporting`) listens here. Returns the unsubscribe.
 */
export function onWorkerCrash(listener: WorkerCrashListener): () => void {
  crashListeners.add(listener);
  return () => {
    crashListeners.delete(listener);
  };
}

export function createManagedWorker<S extends RpcSchema>(options: ManagedWorkerOptions<S>): ManagedWorker<S> {
  const { name } = options;
  const log = options.log ?? defaultRpcLogger(name);
  const handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULTS.handshakeTimeoutMs;
  const backoffInitialMs = options.backoffInitialMs ?? DEFAULTS.backoffInitialMs;
  const backoffMaxMs = options.backoffMaxMs ?? DEFAULTS.backoffMaxMs;
  const maxRespawns = options.maxRespawns ?? DEFAULTS.maxRespawns;
  const windowMs = options.windowMs ?? DEFAULTS.windowMs;

  const stateListeners = new Set<(state: ManagedWorkerState) => void>();
  const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
  const respawnTimes: number[] = [];
  let parked: Parked[] = [];
  let state: ManagedWorkerState = 'starting';
  /** Last state subscribers were told about (a transition into the same state is not a change). */
  let notifiedState: ManagedWorkerState = 'starting';
  let generation = 0;
  /** Whether the current generation completed its handshake. */
  let generationReady = false;
  /** Generations in a row that crashed before their handshake completed (reset by a successful start). */
  let failedStarts = 0;
  let worker: WorkerLike | undefined;
  let client: RpcClient<S> | undefined;
  let detachWorker: (() => void) | undefined;
  let respawnTimer: ReturnType<typeof setTimeout> | undefined;
  let readyInfo: S['ready'] | undefined;
  let everReady = false;

  let resolveFirstReady!: (info: S['ready']) => void;
  let rejectFirstReady!: (error: RpcError) => void;
  const ready = new Promise<S['ready']>((resolve, reject) => {
    resolveFirstReady = resolve;
    rejectFirstReady = reject;
  });
  void ready.catch(() => undefined);

  /**
   * Tells subscribers about the current state. Every transition assigns `state` first (guards read it),
   * finishes its work, and calls this last, so a subscriber that throws or re-enters (`call`, `dispose`)
   * runs against a consistent manager and cannot stop a respawn from being scheduled or `ready` from
   * settling.
   */
  function notifyState(): void {
    const current = state;
    if (current === notifiedState) return;
    notifiedState = current;
    for (const listener of [...stateListeners]) {
      // A re-entrant transition has already told everyone about a newer state.
      if (state !== current) return;
      try {
        listener(current);
      } catch (error) {
        reportLater(error);
      }
    }
  }

  function dispatch(event: RpcEventOf<S>): void {
    try {
      options.onEvent?.(event);
    } catch (error) {
      reportLater(error);
    }
    const set = eventListeners.get(event.topic);
    if (!set) return;
    for (const listener of [...set]) {
      try {
        listener(event.payload);
      } catch (error) {
        reportLater(error);
      }
    }
  }

  /** Re-reads `state` after a callback: TS keeps narrowing it across calls that may have changed it. */
  function stateNow(): ManagedWorkerState {
    return state;
  }

  function teardown(code: 'worker-crashed' | 'degraded' | 'disposed'): void {
    detachWorker?.();
    detachWorker = undefined;
    client?.dispose(code);
    client = undefined;
    try {
      worker?.terminate();
    } catch {
      // Already gone.
    }
    worker = undefined;
    readyInfo = undefined;
  }

  function failParked(error: RpcError): void {
    const waiting = parked;
    parked = [];
    for (const entry of waiting) entry.fail(error);
  }

  function crash(reason: ManagedCrashReason, crashedGeneration: number): void {
    if (crashedGeneration !== generation || state === 'degraded' || state === 'disposed') return;
    log('worker crashed', { kind: reason.kind, generation: crashedGeneration });
    teardown('worker-crashed');
    if (!generationReady) failedStarts++;
    try {
      options.onCrash?.(reason, crashedGeneration);
    } catch (error) {
      reportLater(error);
    }
    for (const listener of crashListeners) {
      try {
        listener(name, reason, crashedGeneration);
      } catch (error) {
        reportLater(error);
      }
    }
    // onCrash may have disposed the manager.
    if (stateNow() === 'disposed') return;
    const now = performance.now();
    while (respawnTimes.length > 0 && now - (respawnTimes[0] ?? now) >= windowMs) respawnTimes.shift();
    // Respawns that still count against the breaker: recent ones, or every failed start in the current run.
    const recentRespawns = Math.max(respawnTimes.length, failedStarts - 1);
    if (recentRespawns >= maxRespawns) {
      degrade();
      return;
    }
    const delay = Math.min(backoffMaxMs, backoffInitialMs * 2 ** recentRespawns);
    respawnTimes.push(now);
    state = 'respawning';
    respawnTimer = setTimeout(() => {
      respawnTimer = undefined;
      start();
    }, delay);
    notifyState();
  }

  function degrade(): void {
    log('circuit open: degraded for this session', { generation });
    state = 'degraded';
    const error = new RpcError('degraded', `${name}: worker unavailable for this session`);
    failParked(error);
    if (!everReady) rejectFirstReady(error);
    notifyState();
  }

  function start(): void {
    if (state === 'degraded' || state === 'disposed') return;
    generation++;
    generationReady = false;
    const current = generation;
    let spawned: WorkerLike;
    let payload: ManagedInit<S>;
    try {
      payload = options.init(current);
      spawned = options.spawn();
    } catch {
      // Reported asynchronously so the factory's caller can subscribe before the first state change.
      queueMicrotask(() => {
        crash({ kind: 'spawn-failed' }, current);
      });
      return;
    }
    worker = spawned;
    const onError = (): void => {
      crash({ kind: 'error' }, current);
    };
    spawned.addEventListener('error', onError);
    detachWorker = () => {
      spawned.removeEventListener('error', onError);
    };

    const next = createRpcClient<S>(spawned, {
      name,
      init: payload.init,
      ...(payload.transfer ? { transfer: payload.transfer } : {}),
      handshakeTimeoutMs,
      ...(options.budgets ? { budgets: options.budgets } : {}),
      ...(options.topics ? { topics: options.topics } : {}),
      log,
      onEvent: dispatch,
      onCrash: (reason) => {
        crash(reason, current);
      },
      onReady: (info) => {
        if (current !== generation) return;
        readyInfo = info;
        generationReady = true;
        failedStarts = 0;
        // Assigned before onReady and onRespawn so the calls they make go straight to the new worker.
        state = 'ready';
        try {
          options.onReady?.(info, current);
        } catch (error) {
          reportLater(error);
        }
        // onReady may have disposed the manager; then the parked calls have already been failed.
        if (current !== generation || stateNow() !== 'ready') return;
        if (!everReady) {
          everReady = true;
          resolveFirstReady(info);
        } else {
          try {
            options.onRespawn?.(info, current);
          } catch (error) {
            reportLater(error);
          }
        }
        // onRespawn may have disposed the manager; then the parked calls have already been failed.
        if (current !== generation || stateNow() !== 'ready') return;
        // After onRespawn, so resent state reaches the worker before calls queued meanwhile.
        const waiting = parked;
        parked = [];
        for (const entry of waiting) entry.start(next);
        notifyState();
      },
    });
    client = next;
  }

  start();

  return {
    ready,
    get readyInfo() {
      return readyInfo;
    },
    get generation() {
      return generation;
    },

    call<M extends MethodName<S>>(method: M, params: ParamsOf<S, M>, callOptions: RpcCallOptions = {}) {
      if (state === 'degraded') {
        return Promise.reject(new RpcError('degraded', `${name}.${method}: worker unavailable for this session`));
      }
      if (state === 'disposed') return Promise.reject(new RpcError('disposed', `${name}.${method}: disposed`));
      if (state === 'ready' && client) return client.call(method, params, callOptions);
      // Starting or respawning: park until a worker is ready, keeping the caller's abort. Parked calls never
      // reached a worker, so they cannot have caused a crash and safely carry over to the next generation.
      return new Promise<ResultOf<S, M>>((resolve, reject) => {
        const { signal } = callOptions;
        if (signal?.aborted === true) {
          reject(new RpcError('cancelled', `${name}.${method}: aborted`));
          return;
        }
        const entry: Parked = {
          start: (next) => {
            signal?.removeEventListener('abort', onAbort);
            (next as unknown as RpcClient<S>).call(method, params, callOptions).then(resolve, reject);
          },
          fail: (error) => {
            signal?.removeEventListener('abort', onAbort);
            reject(error);
          },
        };
        function onAbort(): void {
          parked = parked.filter((candidate) => candidate !== entry);
          reject(new RpcError('cancelled', `${name}.${method}: aborted`));
        }
        signal?.addEventListener('abort', onAbort, { once: true });
        parked.push(entry);
      });
    },

    on(topic, listener) {
      let set = eventListeners.get(topic);
      if (!set) {
        set = new Set();
        eventListeners.set(topic, set);
      }
      const stored = listener as (payload: unknown) => void;
      set.add(stored);
      return () => {
        set.delete(stored);
      };
    },

    getState: () => state,

    subscribe(listener) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },

    dispose() {
      if (state === 'disposed') return;
      state = 'disposed';
      clearTimeout(respawnTimer);
      respawnTimer = undefined;
      teardown('disposed');
      const error = new RpcError('disposed', `${name}: disposed`);
      failParked(error);
      if (!everReady) rejectFirstReady(error);
      eventListeners.clear();
      notifyState();
      stateListeners.clear();
    },
  };
}
