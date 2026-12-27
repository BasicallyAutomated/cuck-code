/**
 * The worker-backed MarkdownClient: markdown.worker spawned from the main thread (never nested) as a
 * managed worker — ready handshake, per-call watchdog, respawn with backoff, circuit breaker.
 *
 * The delta port. The api.worker delta port is handed over only AFTER the handshake (`attachDeltaPort`),
 * not with `hello`: a port transferred to a worker that never starts is gone, while a port still held
 * here lets degraded mode show streaming text on the main thread instead of nothing. Once transferred, the
 * port dies with its worker; then `requestDeltaPort` (when the composition root provides it) yields a
 * fresh one, attached to the next generation before any queued call (or read here in degraded mode), and
 * live streams continue (see core.ts). Without it, live streams keep what they showed and end through
 * renderMessages. The other way round, `attachDeltaPort` takes the port of a respawned producer: it goes
 * to the current (or next ready) worker generation, or is read here in degraded mode.
 */
import { createManagedWorker, type ManagedWorker, type WorkerLike } from '../../workers/rpc/managed.ts';
import { isRpcError } from '../../workers/rpc/client.ts';
import { parseDeltaMessage } from '../../workers/markdown/delta.ts';
import type { MarkdownSchema, MarkdownStrings } from '../../workers/markdown/protocol.ts';
import { deferredWorker } from './deferred-worker.ts';
import { PROBE_BUDGET_MS, createClientCore, type ClientCore, type CoreHooks, type MarkdownBackend } from './core.ts';

/**
 * Watchdog budget of one editor-document parse (`toEditorDoc`): a whole document in one parse, so far above a
 * message's; past it the worker counts as wedged and is respawned (the editor then offers the source).
 */
export const EDITOR_DOC_BUDGET_MS = 10_000;

/** Generous: the first spawn loads and compiles the parser bundle (and the dev server transforms it). */
export const HANDSHAKE_TIMEOUT_MS = 10_000;

export interface WorkerClientOptions {
  readonly strings: MarkdownStrings;
  readonly catalogHash: string;
  readonly deltaPort: MessagePort;
  /** A fresh delta port when the one held by markdown.worker died with it (see index.ts). */
  readonly requestDeltaPort?: () => MessagePort | undefined;
  /** Test hook: spawns the worker (default: the real markdown.worker module). */
  readonly spawn?: () => WorkerLike;
  readonly handshakeTimeoutMs?: number;
  readonly backoffInitialMs?: number;
  readonly cacheBudgetNodes?: number;
}

function spawnRealMarkdownWorker(): WorkerLike {
  // Statically analysable: Vite bundles the worker as its own self-contained file.
  return new Worker(new URL('../../workers/markdown/markdown.worker.ts', import.meta.url), {
    type: 'module',
    name: 'markdown',
  });
}

/**
 * The default spawn: the FIRST worker starts on the first real call or when the main thread is idle
 * (./deferred-worker.ts), so a cold load does not compile the parser bundle while it draws; a respawn starts at once.
 */
function lazySpawner(): { readonly spawn: () => WorkerLike; readonly wake: () => void } {
  let wakeFirst: (() => void) | null = null;
  let spawned = false;
  return {
    spawn: () => {
      if (spawned) return spawnRealMarkdownWorker();
      spawned = true;
      const first = deferredWorker(spawnRealMarkdownWorker);
      wakeFirst = first.wake;
      return first.worker;
    },
    wake: () => {
      wakeFirst?.();
      wakeFirst = null;
    },
  };
}

type PortState =
  /** Here: degraded mode can read it. */
  | 'main'
  /** In an attach call that has not reached a worker yet. */
  | 'parked'
  /** Transferred to the current worker generation. */
  | 'worker'
  /** Went down with a crashed worker. */
  | 'lost';

function createWorkerBackend(options: WorkerClientOptions, hooks: CoreHooks): MarkdownBackend {
  let port = options.deltaPort;
  let portState: PortState = 'main';
  /** Identifies the latest attach call (an older one settling late must not change the state). */
  let attachSeq = 0;
  let listening = false;
  let degraded = false;
  let disposed = false;

  function onPortMessage(event: MessageEvent): void {
    const message = parseDeltaMessage(event.data);
    if (message) hooks.plainDelta(message);
  }

  /** Hands `target` to the current (or next ready) worker generation. */
  function attach(target: MessagePort): void {
    const seq = ++attachSeq;
    port = target;
    // Sent at once when a worker is ready (also inside onRespawn); parked until one is otherwise.
    portState = managed.getState() === 'ready' ? 'worker' : 'parked';
    managed.call('attachDeltaPort', { port: target }, { transfer: [target] }).then(
      () => {
        if (seq === attachSeq) portState = 'worker';
      },
      (error: unknown) => {
        if (seq !== attachSeq) return;
        // Rejected while parked = never sent: the port is still ours.
        if (portState === 'parked' && (isRpcError(error, 'degraded') || isRpcError(error, 'disposed'))) {
          portState = 'main';
          if (managed.getState() === 'degraded') degrade();
        } else {
          portState = 'lost';
        }
      },
    );
  }

  function degrade(): void {
    if (!disposed && !listening) {
      if (portState === 'lost' || portState === 'worker') {
        // It died with a worker (the circuit opens on a crash): read a fresh one here instead.
        const fresh = options.requestDeltaPort?.();
        if (fresh) {
          port = fresh;
          portState = 'main';
        }
      }
      if (portState === 'main') {
        listening = true;
        port.addEventListener('message', onPortMessage);
        port.start();
      }
    }
    if (degraded && !listening) return;
    degraded = true;
    hooks.degrade(listening);
  }

  const spawner = lazySpawner();
  const wake = spawner.wake;
  const managed: ManagedWorker<MarkdownSchema> = createManagedWorker<MarkdownSchema>({
    name: 'markdown',
    spawn: options.spawn ?? spawner.spawn,
    init: () => ({ init: { strings: options.strings, catalogHash: options.catalogHash } }),
    handshakeTimeoutMs: options.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS,
    ...(options.backoffInitialMs === undefined ? {} : { backoffInitialMs: options.backoffInitialMs }),
    topics: ['rendered', 'stream.patch', 'stream.final'],
    onEvent: (event) => {
      switch (event.topic) {
        case 'rendered':
          hooks.rendered(event.payload);
          return;
        case 'stream.patch':
          hooks.patch(event.payload);
          return;
        case 'stream.final':
          hooks.final(event.payload);
          return;
        default:
          return;
      }
    },
    onCrash: () => {
      if (portState !== 'worker') return;
      portState = 'lost';
      // Without a way to get a fresh port, live streams are orphaned now rather than after the respawn.
      if (!options.requestDeltaPort) hooks.orphanStreams();
    },
    onRespawn: () => {
      // A parked attach goes to this generation right after this callback; a transferred port is gone.
      if (portState !== 'lost' && portState !== 'worker') return;
      portState = 'lost';
      const fresh = options.requestDeltaPort?.();
      if (!fresh) {
        hooks.orphanStreams();
        return;
      }
      // The manager is 'ready' here, so this call reaches the new worker before any queued one.
      attach(fresh);
      hooks.reconnected();
    },
  });

  managed.subscribe((state) => {
    if (state === 'degraded') degrade();
  });

  managed.ready.then(
    () => {
      // Unless attachDeltaPort already handed a newer port over (parked for this first generation).
      if (!disposed && portState === 'main') attach(port);
    },
    () => {
      // Never ready: the subscription above handles 'degraded'; 'disposed' needs nothing.
    },
  );

  const ready = managed.ready.then(() => undefined);
  // Callers that never await `ready` must not see its rejection (degraded mode) as unhandled.
  ready.catch(() => undefined);

  return {
    ready,
    render: async (items, { budgetMs }) => {
      wake();
      await managed.call('renderMessages', { items }, { budgetMs });
    },
    evict(keys) {
      managed.call('evict', { keys }).catch(() => undefined);
    },
    stats: () =>
      managed.getState() === 'ready'
        ? managed.call('stats', null, { budgetMs: PROBE_BUDGET_MS })
        : Promise.resolve(null),
    toEditorDoc: (markdown) => {
      wake();
      return managed.call('toEditorDoc', { markdown }, { budgetMs: EDITOR_DOC_BUDGET_MS });
    },
    renderHtml: async (markdown, document) => {
      wake();
      return (await managed.call('renderHtml', { markdown, document })).html;
    },
    probe() {
      // A wedged worker trips this call's watchdog, which respawns it.
      managed.call('stats', null, { budgetMs: PROBE_BUDGET_MS }).catch(() => undefined);
    },
    attachDeltaPort(target) {
      wake();
      if (disposed) {
        target.close();
        return;
      }
      const previous = port;
      const previousState = portState;
      if (listening) {
        // Plain mode, reading the producer's old port here: read the new one instead.
        previous.removeEventListener('message', onPortMessage);
        listening = false;
      }
      // A port still held here (never transferred) has no reader any more.
      if (previousState === 'main' && previous !== target) previous.close();
      if (managed.getState() === 'degraded') {
        port = target;
        portState = 'main';
        degrade();
        return;
      }
      attach(target);
    },
    dispose() {
      disposed = true;
      port.removeEventListener('message', onPortMessage);
      if (portState === 'main') port.close();
      managed.dispose();
    },
  };
}

export function createWorkerMarkdownClient(options: WorkerClientOptions): ClientCore {
  return createClientCore(
    {
      catalogHash: options.catalogHash,
      ...(options.cacheBudgetNodes === undefined ? {} : { cacheBudgetNodes: options.cacheBudgetNodes }),
    },
    (hooks) => createWorkerBackend(options, hooks),
  );
}
