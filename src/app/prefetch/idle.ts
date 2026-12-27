/**
 * Idle prefetch: once the first page has loaded and the main thread is idle, the CODE of the most important other
 * tabs (the `PREFETCH.idleChunks` highest `navPriority`, ties in nav order), so the first switch to one of them
 * renders without waiting for its chunk. Never data: what a tab shows is fetched when the user shows intent (or
 * arrives). Skipped when the connection asked to save data or is 2G (`navigator.connection`).
 */
import { onIdle } from '../../lib/schedule.ts';
import type { NavEntry } from '../features/derive.ts';
import type { RouteId } from '../route-paths.ts';
import type { ConnectionInfo, Prefetcher } from './prefetcher.ts';

const SLOW_CONNECTIONS = new Set(['slow-2g', '2g']);

/** Whether the connection allows idle prefetching (no Network Information API: it does). */
export function idleAllowed(connection: ConnectionInfo | undefined): boolean {
  if (connection === undefined) return true;
  return connection.saveData !== true && !SLOW_CONNECTIONS.has(connection.effectiveType ?? '');
}

/** The `count` highest-priority nav entries (ties: nav order), as route ids. */
export function idleRoutes(entries: readonly NavEntry[], count: number): RouteId[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.navPriority - a.entry.navPriority || a.index - b.index)
    .slice(0, Math.max(0, count))
    .map(({ entry }) => entry.id as RouteId);
}

export interface IdlePrefetchOptions {
  readonly prefetcher: Pick<Prefetcher, 'code'>;
  readonly entries: readonly NavEntry[];
  readonly count: number;
  readonly connection: () => ConnectionInfo | undefined;
  /** The route on screen when the prefetch runs (never prefetched: `count` OTHER tabs are). */
  readonly current: () => RouteId | undefined;
  /** Resolves once the document has loaded (default: the window `load` event). */
  readonly loaded?: () => Promise<void>;
  /** Default: src/lib/schedule.ts `onIdle`. */
  readonly idle?: (callback: () => void) => () => void;
}

function documentLoaded(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    window.addEventListener(
      'load',
      () => {
        resolve();
      },
      { once: true },
    );
  });
}

/** Starts the idle prefetch; returns a function that stops it if it has not run yet. */
export function startIdlePrefetch({
  prefetcher,
  entries,
  count,
  connection,
  current,
  loaded = documentLoaded,
  idle = (callback) => onIdle(callback, { timeoutMs: 5_000 }),
}: IdlePrefetchOptions): () => void {
  if (count <= 0) return () => undefined;
  let stopped = false;
  let cancelIdle: (() => void) | undefined;
  void loaded().then(() => {
    if (stopped) return;
    cancelIdle = idle(() => {
      if (!idleAllowed(connection())) return;
      const here = current();
      prefetcher.code(
        idleRoutes(
          entries.filter((entry) => entry.id !== here),
          count,
        ),
      );
    });
  });
  return () => {
    stopped = true;
    cancelIdle?.();
  };
}
