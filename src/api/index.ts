/**
 * Factory surface for the API layer (owned by slice S2; signatures are frozen — additions are optional).
 *
 *  - createApiClient: spawns api.worker from the main thread under the managed-worker runtime (ready
 *    handshake, crash detection, respawn with backoff, circuit breaker) and returns the RPC facade.
 *    Stream deltas flow api.worker → markdown.worker over `deltaPort`; the UI thread never sees them.
 *  - createInProcessApiClient: the same MockBackend and handlers, run in-process for jsdom tests.
 *
 * The mock backend keeps its data in the worker's memory: nothing survives a reload or a worker respawn.
 */
import { registerDevApi } from '../dev/probes.ts';
import type { ApiClient } from './client.ts';
import type { StreamOutcome } from './contract/index.ts';
import { takeEarlyWorker } from './early-worker.ts';
import { createApiFacade, type ApiFacade, type ApiTransport } from './facade.ts';
import type { ApiSchema, ApiWorkerInit, RequestLogEntry } from './protocol.ts';
import type { EngineLossReason, LocalEngineInit } from './worker/local-engine.ts';
import type { MockScenario } from '../mocks/scenario.ts';
import { createManagedWorker, type WorkerLike } from '../workers/rpc/managed.ts';
import type { DeltaPortMessage } from '../workers/markdown/protocol.ts';

export type {
  ApiClient,
  CoreClient,
  RequestOptions,
  StreamHandle,
  StreamOptions,
  UploadHandle,
  UploadOptions,
} from './client.ts';
export { ApiRequestError } from './client.ts';
export type { RequestLogEntry } from './protocol.ts';

/**
 * True when a stream ended because it was stopped on this side: `stopped`, or a stop that landed before
 * the reply existed (an `error` outcome coded `cancelled`, see StreamHandle.cancel). Such an outcome is
 * the user's own action, never a failure to report with error or Retry UI.
 */
export function isStopOutcome(outcome: StreamOutcome): boolean {
  return outcome.kind === 'stopped' || (outcome.kind === 'error' && outcome.error.code === 'cancelled');
}

export interface ApiClientOptions {
  readonly scenario: MockScenario;
  readonly seed: number;
  /** Port to markdown.worker; api.worker forwards stream deltas over it. */
  readonly deltaPort: MessagePort;
  /**
   * A fresh port to markdown.worker for each respawned api.worker (the first port moved into the worker
   * that died). Without it, a respawned worker streams without deltas: lifecycle events still arrive and
   * `message.completed` carries the full content.
   */
  readonly connectDeltaPort?: () => MessagePort;
  /** Multiplies the mock backend's simulated latencies (tests; default 1, 0 = immediate). */
  readonly latencyScale?: number;
  /** Test hook: spawns the worker (default: the real api.worker module). */
  readonly spawn?: () => WorkerLike;
  /** The desktop app's own engine (local mode): sent in every generation's init, so a respawned worker keeps it. */
  readonly localEngine?: LocalEngineInit;
  /**
   * Local mode (L.10): where the engine listens now (the holder's token and port change when another launcher's engine
   * takes over). Asked when the worker's request got a 401 or could not reach the engine; the answer is sent back
   * with `retargetEngine`. Null (or a throw) answers "not found".
   */
  readonly reaskEngine?: (reason: EngineLossReason) => Promise<LocalEngineInit | null>;
  /**
   * The hub page: where the engine is now, pushed unasked when it changes (its business view moved). Each answer is
   * sent with `retargetEngine` and replaces `localEngine` in the init of a respawned worker. Answers the unsubscribe.
   */
  readonly engineChanges?: (listener: (engine: LocalEngineInit) => void) => () => void;
  /** The organisation this device chose to act in (accounts phase 2e): sent in every generation's init. */
  readonly account?: string;
}

export interface ApiClientHandle {
  readonly client: ApiClient;
  /** Resolves after the worker handshake; rejects if the worker never becomes ready. */
  readonly ready: Promise<void>;
  /** Dev/e2e: endpoint request log (laziness/perf assertions). */
  requestLog(): Promise<readonly RequestLogEntry[]>;
  /**
   * Dev/e2e (mock mode): replace a conversation's thread with `count` generated messages. Optional so
   * hand-written test doubles of this handle stay valid; both factories here provide it.
   */
  preloadMessages?(conversationId: string, count: number): Promise<void>;
  /**
   * Optional (added after the contract froze): makes `port` api.worker's delta port, for when the
   * markdown.worker holding the old one died. Every active stream is re-opened on it in full
   * (`stream.open` with the text so far), then its appends continue there. The newest port wins: one
   * handed over while no worker is ready replaces any older one still waiting and goes to the next ready
   * generation. The port is transferred; if it never reaches a worker (degraded, disposed) it is closed.
   * Absent on the in-process client (no ports).
   */
  attachDeltaPort?(port: MessagePort): void;
  dispose(): void;
}

const WORKER_NAME = 'api';

/**
 * Marks a promise as handled without hiding its rejection from anyone who awaits it: a client whose
 * worker never starts must not also raise an unhandled rejection when nobody awaited `ready`.
 */
function observed<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

function handleFor(
  facade: ApiFacade,
  ready: Promise<void>,
  onDispose: () => void,
  attachDeltaPort?: (port: MessagePort) => void,
): ApiClientHandle {
  let disposed = false;
  return {
    client: facade.client,
    ready,
    requestLog: () => facade.requestLog(),
    preloadMessages: (conversationId, count) => facade.preloadMessages(conversationId, count),
    ...(attachDeltaPort ? { attachDeltaPort } : {}),
    dispose() {
      if (disposed) return;
      disposed = true;
      facade.dispose();
      onDispose();
    },
  };
}

/** Spawns api.worker (from the main thread) and returns the RPC facade. */
export function createApiClient(options: ApiClientOptions): ApiClientHandle {
  /**
   * The latest port from `attachDeltaPort` that no worker holds yet. The newest port always wins: its
   * other end is the one markdown.worker reads now. A port that arrives while no worker is ready is never
   * parked as a call (a generation that dies before its handshake would hand the call to a successor that
   * got a newer port in its init); it waits here, goes into the next generation's init instead of a fresh
   * `connectDeltaPort` channel, or to the ready worker right after its handshake.
   */
  let pendingPort: MessagePort | undefined;

  function takePendingPort(): MessagePort | undefined {
    const port = pendingPort;
    pendingPort = undefined;
    return port;
  }

  function sendPendingPort(): void {
    if (managed.getState() !== 'ready') return;
    const port = takePendingPort();
    if (!port) return;
    managed.call('attachDeltaPort', { port }, { transfer: [port] }).catch(() => {
      // Sent, then the worker died: the port went with it (closing a transferred port is a no-op) and the
      // next generation gets a fresh channel. Not sent (disposed): nothing will read it.
      port.close();
    });
  }

  /** Whether the realtime connection should be open (re-sent to a respawned worker). */
  let realtimeActive = false;
  /** The engine every generation's init names: `localEngine`, then the latest `engineChanges` answer. */
  let localEngine: LocalEngineInit | undefined = options.localEngine;

  const managed = createManagedWorker<ApiSchema>({
    name: WORKER_NAME,
    // The first worker is the one the route-preload script started, when there is one (./early-worker.ts).
    // Statically analysable form: Vite bundles the worker as its own self-contained file.
    spawn:
      options.spawn ??
      (() =>
        takeEarlyWorker(WORKER_NAME) ??
        new Worker(new URL('./worker/api.worker.ts', import.meta.url), { type: 'module', name: 'api' })),
    init: (generation) => {
      const deltaPort = generation === 1 ? options.deltaPort : (takePendingPort() ?? options.connectDeltaPort?.());
      const init: ApiWorkerInit = {
        // Per build (vite.config.ts): production uses API_MODE, dev surfaces the mock, VITE_API_MODE overrides.
        mode: __API_MODE__,
        scenario: options.scenario,
        seed: options.seed,
        ...(deltaPort ? { deltaPort } : {}),
        ...(options.latencyScale === undefined ? {} : { latencyScale: options.latencyScale }),
        pageClockMs: Date.now(),
        ...(localEngine ? { localEngine } : {}),
        ...(options.account === undefined ? {} : { account: options.account }),
      };
      return { init, transfer: deltaPort ? [deltaPort] : [] };
    },
    topics: ['stream.event', 'upload.progress', 'api.event', 'engine.lost'],
    // The page's clock again, now that the worker answers (see `syncClock` in ./protocol.ts): sent before the calls
    // that waited for the worker, so their times are on it too.
    onReady: () => {
      void managed.call('syncClock', { pageClockMs: Date.now() }).catch(() => undefined);
    },
    onRespawn: () => {
      // A port handed over during the handshake (its init already had one) goes right after it.
      sendPendingPort();
      // The new worker starts without a realtime connection: reopen it if anyone listens.
      if (realtimeActive) void managed.call('realtimeSet', { active: true }).catch(() => undefined);
    },
  });
  void managed.ready.then(sendPendingPort, () => undefined);
  managed.subscribe((state) => {
    // No worker will ever read it.
    if (state === 'degraded' || state === 'disposed') takePendingPort()?.close();
  });
  const transport: ApiTransport = {
    call: (method, params, signal) => managed.call(method, params, signal ? { signal } : {}),
    on: (topic, listener) => managed.on(topic, listener),
    setRealtime: (active) => {
      if (active === realtimeActive) return;
      realtimeActive = active;
      // Parked until the worker is ready; idempotent on the worker side.
      void managed.call('realtimeSet', { active }).catch(() => undefined);
    },
  };
  options.engineChanges?.((engine) => {
    localEngine = engine;
    void managed.call('retargetEngine', { engine }).catch(() => undefined);
  });
  const reask = options.reaskEngine;
  if (reask) {
    managed.on('engine.lost', (lost) => {
      void reask(lost.reason)
        .catch(() => null)
        .then((engine) => managed.call('retargetEngine', { engine, answers: lost.id }))
        .catch(() => undefined);
    });
  }
  const facade = createApiFacade(transport);
  // Dev/e2e instrumentation (no-ops unless __DEV_SURFACES__).
  const unregister = [
    registerDevApi('requestLog', () => facade.requestLog()),
    registerDevApi('simulateIncoming', (conversationId) => facade.simulateIncoming(conversationId ?? null)),
    registerDevApi('simulatePresence', (personId, presence) =>
      facade.simulatePresence(personId ?? null, presence ?? null),
    ),
    registerDevApi('simulateCall', (conversationId, media) =>
      facade.simulateCall(conversationId ?? null, media ?? 'video'),
    ),
    registerDevApi('simulateConnection', (online) => facade.simulateConnection(online)),
  ];
  return handleFor(
    facade,
    observed(managed.ready.then(() => undefined)),
    () => {
      for (const off of unregister) off();
      managed.dispose();
    },
    (port) => {
      const state = managed.getState();
      if (state === 'degraded' || state === 'disposed') {
        port.close();
        return;
      }
      if (pendingPort !== port) pendingPort?.close();
      pendingPort = port;
      sendPendingPort();
    },
  );
}

export interface InProcessApiOptions {
  readonly scenario: MockScenario;
  readonly seed: number;
  /** Receives what api.worker would post on the delta port (wire to the in-process markdown client). */
  readonly deltaSink: (message: DeltaPortMessage) => void;
  /** Multiplies mock latencies (0 = immediate) for fast unit tests. */
  readonly latencyScale?: number;
}

/** Same MockBackend, run in-process (unit tests in jsdom; no workers). */
export function createInProcessApiClient(options: InProcessApiOptions): ApiClientHandle {
  // Lazy: keeps the mock data and backend out of the main bundle (only tests ever call this).
  const loading = observed(import('./in-process.ts').then((module) => module.createInProcessTransport(options)));
  let disposed = false;
  const transport: ApiTransport = {
    call: async (method, params, signal) => (await loading).transport.call(method, params, signal),
    on: (topic, listener) => {
      let off: (() => void) | undefined;
      let unsubscribed = false;
      void loading.then(
        (loaded) => {
          // Subscribed before any call can resolve: calls chain on the same promise, after this reaction.
          if (!unsubscribed && !disposed) off = loaded.transport.on(topic, listener);
        },
        () => undefined, // A failed load is reported through `ready` and every call.
      );
      return () => {
        unsubscribed = true;
        off?.();
      };
    },
    setRealtime: (active) => {
      void loading.then(
        (loaded) => {
          if (!disposed) loaded.transport.setRealtime(active);
        },
        () => undefined,
      );
    },
  };
  return handleFor(createApiFacade(transport), observed(loading.then(() => undefined)), () => {
    disposed = true;
    void loading.then(
      (loaded) => {
        loaded.dispose();
      },
      () => undefined,
    );
  });
}
