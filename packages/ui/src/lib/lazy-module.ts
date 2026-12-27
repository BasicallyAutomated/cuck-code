/**
 * useLazyModule — loads a heavy engine's chunk (CodeMirror, xterm.js) when the component that needs it first mounts,
 * so the engine never weighs on the page that only might show it. One load per loader: the promise and its result
 * are cached, so a remount (a tab switched back, a virtualized row) renders the ready module synchronously, without
 * a fallback frame. A failed load (offline, a deploy replaced the chunk) is not cached: `retry` loads again.
 *
 * Loaders must be module-level functions (`() => import('./runtime.ts')`): the cache is keyed by the function.
 */
import { useCallback, useEffect, useState } from 'react';

export type LazyModuleState<M> =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly module: M }
  | { readonly status: 'error'; readonly error: unknown; readonly retry: () => void };

interface Entry<M> {
  promise: Promise<M>;
  module?: M;
}

const cache = new WeakMap<() => Promise<unknown>, Entry<unknown>>();

/** Starts (or reuses) the load of `load`; the entry records the module once it is there. */
export function preloadModule<M>(load: () => Promise<M>): Promise<M> {
  const cached = cache.get(load) as Entry<M> | undefined;
  if (cached !== undefined) return cached.promise;
  const entry: Entry<M> = {
    promise: load().then(
      (module) => {
        entry.module = module;
        return module;
      },
      (error: unknown) => {
        cache.delete(load);
        throw error;
      },
    ),
  };
  cache.set(load, entry);
  return entry.promise;
}

/** The module once loaded (synchronously when an earlier mount loaded it already). */
export function useLazyModule<M>(load: () => Promise<M>): LazyModuleState<M> {
  const ready = (cache.get(load) as Entry<M> | undefined)?.module;
  const [state, setState] = useState<LazyModuleState<M>>(() =>
    ready === undefined ? { status: 'loading' } : { status: 'ready', module: ready },
  );
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((count) => count + 1);
  }, []);

  useEffect(() => {
    if (state.status !== 'loading') return undefined;
    let live = true;
    preloadModule(load).then(
      (module) => {
        if (live) setState({ status: 'ready', module });
      },
      (error: unknown) => {
        if (live) setState({ status: 'error', error, retry });
      },
    );
    return () => {
      live = false;
    };
    // `retry` sets `loading` again (and bumps `attempt`), which starts a new load.
  }, [load, attempt, retry, state.status]);

  return state;
}
