/**
 * Workers the route-preload script (tools/vite-plugin-route-preload) spawned before the entry ran, adopted by the
 * first spawn of their client: api.worker starts downloading and evaluating while the entry is still loading,
 * instead of after createServices (a page whose first screen is data, like the dashboard, paints that much sooner).
 *
 * Taken once: a respawn always creates a fresh worker. Absent in dev (the script is build-only), in tests and inside
 * workers: the client spawns its own. One whose script failed to load (`error` before the app took it) is
 * terminated and not adopted, so the client's own spawn reports the failure with its handshake and error handling.
 */

interface EarlyWorker {
  readonly worker: Worker;
  failed: boolean;
}

declare global {
  interface Window {
    /** Set by the route-preload script: worker name → the worker it spawned. */
    __earlyWorkers?: Record<string, EarlyWorker | undefined>;
  }
}

/** The worker the preload script spawned under `name`, once; undefined when there is none (or it failed). */
export function takeEarlyWorker(name: string): Worker | undefined {
  if (typeof window === 'undefined') return undefined;
  const workers = window.__earlyWorkers;
  const early = workers?.[name];
  if (workers === undefined || early === undefined) return undefined;
  workers[name] = undefined;
  if (early.failed) {
    early.worker.terminate();
    return undefined;
  }
  return early.worker;
}
