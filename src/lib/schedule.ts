/**
 * Cooperative scheduling primitives, cross-engine (main thread and workers).
 *
 * The engine floor lacks `scheduler.yield` (Safari, WebKitGTK, older Firefox) and `requestIdleCallback`
 * (Safari, WebKitGTK), so both are feature-detected here and nowhere else: lint bans the bare globals
 * outside this file. Globals are read at call time through a typed view of `globalThis`, which keeps this
 * module valid under both the DOM and WebWorker libs and lets tests swap implementations.
 */

export interface IdleDeadlineLike {
  readonly didTimeout: boolean;
  timeRemaining(): number;
}

interface ScheduleGlobals {
  readonly scheduler?: { readonly yield?: () => Promise<void> };
  readonly requestIdleCallback?: (
    callback: (deadline: IdleDeadlineLike) => void,
    options?: { timeout: number },
  ) => number;
  readonly cancelIdleCallback?: (handle: number) => void;
  readonly requestAnimationFrame?: (callback: (time: number) => void) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
  readonly document?: { readonly visibilityState?: string };
}

function env(): ScheduleGlobals {
  return globalThis;
}

/**
 * Yields to the event loop so input and other tasks can run, then resumes ASAP.
 * `scheduler.yield()` resumes ahead of other queued tasks (no priority inversion) — and, in Chromium, ahead
 * of rendering too: back-to-back slices that each change the DOM merge into one long animation frame (until
 * the engine's starvation guard forces a frame, ~100 ms later). Work whose results are painted between
 * slices yields with `afterNextFrame` instead. The MessageChannel fallback is a plain macrotask without
 * setTimeout's 4 ms nesting clamp.
 */
export function yieldToMain(): Promise<void> {
  const scheduler = env().scheduler;
  if (typeof scheduler?.yield === 'function') return scheduler.yield();
  return yieldToTask();
}

/**
 * Yields with a plain task — MessageChannel (no 4 ms nesting clamp), or setTimeout where there is none —
 * never a `scheduler.yield()` continuation: a frame that is due renders before it resumes, so sliced work on
 * the main thread interleaves with frames instead of holding them back.
 */
export function yieldToTask(): Promise<void> {
  if (typeof MessageChannel !== 'function') {
    return new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  return new Promise((resolve) => {
    // A channel per call, closed after use: nothing stays referenced (and nothing keeps a Node test
    // process alive) once the yield completes.
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/** Budget the setTimeout fallback reports, matching the 50 ms cap browsers give idle callbacks. */
const FALLBACK_IDLE_BUDGET_MS = 50;

/**
 * Runs `callback` when the engine is idle (or after `timeoutMs` at the latest). Returns a cancel function.
 * Without requestIdleCallback it degrades to a short timeout with a synthetic 50 ms budget, so callers
 * must still check `timeRemaining()` and split their work.
 */
export function onIdle(
  callback: (deadline: IdleDeadlineLike) => void,
  options: { readonly timeoutMs?: number } = {},
): () => void {
  const globals = env();
  const request = globals.requestIdleCallback;
  const cancel = globals.cancelIdleCallback;
  if (typeof request === 'function' && typeof cancel === 'function') {
    const handle =
      options.timeoutMs === undefined
        ? request.call(globalThis, callback)
        : request.call(globalThis, callback, { timeout: options.timeoutMs });
    return () => {
      cancel.call(globalThis, handle);
    };
  }
  const handle = setTimeout(() => {
    const start = performance.now();
    callback({
      didTimeout: false,
      timeRemaining: () => Math.max(0, FALLBACK_IDLE_BUDGET_MS - (performance.now() - start)),
    });
  }, 1);
  return () => {
    clearTimeout(handle);
  };
}

export interface NextFrameOptions {
  /**
   * Upper bound on the wait. rAF never fires in hidden tabs and in native windows that are not shown yet
   * (Tauri starts hidden, and its webview may still report `visible`), so nothing may block on it alone.
   */
  readonly timeoutMs?: number;
}

const DEFAULT_FRAME_TIMEOUT_MS = 100;

/**
 * Resolves on the next animation frame, or after the timeout if no frame comes. When the document is
 * already hidden it resolves on the next macrotask instead of waiting out the timeout.
 */
export function nextFrame(options: NextFrameOptions = {}): Promise<void> {
  const globals = env();
  const raf = globals.requestAnimationFrame;
  const caf = globals.cancelAnimationFrame;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FRAME_TIMEOUT_MS;
  const hidden = globals.document?.visibilityState === 'hidden';
  return new Promise((resolve) => {
    if (typeof raf !== 'function' || hidden) {
      setTimeout(resolve, hidden ? 0 : Math.min(16, timeoutMs));
      return;
    }
    let settled = false;
    // Both callbacks fire asynchronously, so `timer` and `frame` are always initialised when they run.
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (typeof caf === 'function') caf.call(globalThis, frame);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const frame = raf.call(globalThis, finish);
  });
}

/**
 * Resolves once the next frame has rendered: after the next animation frame (`nextFrame`, with its timeout
 * for hidden or not-yet-shown windows), in a fresh task — so what runs next starts a new frame instead of
 * delaying the one that shows the previous slice's work. For sliced work that publishes to the screen
 * between slices (one publish per frame); see `yieldToMain` for why it cannot do that.
 */
export async function afterNextFrame(options: NextFrameOptions = {}): Promise<void> {
  await nextFrame(options);
  await yieldToTask();
}

export interface Slicer {
  /** The slice budget in ms. */
  readonly budgetMs: number;
  /** True once the current slice has used its budget; check between units of work. */
  shouldYield(): boolean;
  /** Yields to the main thread and starts a fresh slice. */
  yield(): Promise<void>;
  /** Yields only if the budget is spent (cheap to call after every unit of work). */
  maybeYield(): Promise<void>;
  /**
   * Runs `work` for every item, yielding whenever a slice's budget is spent. Rejects with the signal's
   * reason as soon as it is aborted (checked between items, never mid-item). At least one item runs per
   * slice, so a single item longer than the budget still makes progress. The budget carries across runs:
   * a run does not start a fresh slice, so runs chained in one task (one per queued message, say) yield
   * as soon as their combined work reaches the budget, before their first item if need be.
   */
  run<T>(items: Iterable<T>, work: (item: T, index: number) => void, signal?: AbortSignal): Promise<void>;
}

export interface SlicerOptions {
  /** Yield implementation (default `yieldToMain`); injectable for tests and worker-side use. */
  readonly yield?: () => Promise<void>;
  /** Clock (default `performance.now`). */
  readonly now?: () => number;
}

/**
 * Splits long synchronous work into slices of at most `budgetMs` (e.g. converting a history page's hast
 * to React elements in ≤ 4 ms slices) so input and frames are never blocked for longer than that.
 */
export function createSlicer(budgetMs: number, options: SlicerOptions = {}): Slicer {
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) throw new RangeError('createSlicer: budgetMs must be > 0');
  const doYield = options.yield ?? yieldToMain;
  const now = options.now ?? (() => performance.now());
  let sliceStart = now();

  const slicer: Slicer = {
    budgetMs,
    shouldYield: () => now() - sliceStart >= budgetMs,
    yield: async () => {
      await doYield();
      sliceStart = now();
    },
    maybeYield: () => (slicer.shouldYield() ? slicer.yield() : Promise.resolve()),
    run: async <T>(items: Iterable<T>, work: (item: T, index: number) => void, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      let index = 0;
      for (const item of items) {
        // Before every item, the first included: only a real yield starts a new slice. (After a long
        // idle the first run therefore yields once before it starts: one macrotask hop.)
        if (slicer.shouldYield()) {
          await slicer.yield();
          signal?.throwIfAborted();
        }
        work(item, index);
        index++;
      }
    },
  };
  return slicer;
}
