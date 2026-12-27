/**
 * The app's prefetcher, wired to its services: the enabled features' targets (APP_FEATURES), the query client's
 * staleness window, the browser's location and connection. src/main.tsx creates it once, hands its link intent to
 * UiProvider and the prefetcher itself to PrefetcherContext; src/app/startup.ts starts the idle prefetch. The same
 * code runs in Tauri (its webview has no Network Information API: nothing is skipped for the connection there).
 */
import { PREFETCH } from '../../../config/app.config.ts';
import { registerDevApi } from '../../dev/probes.ts';
import type { PrefetchLogEntry } from '../../dev/types.ts';
import { appPath, type RouteId } from '../route-paths.ts';
import { APP_FEATURES } from '../features/registry.ts';
import type { AppServices } from '../services.ts';
import { appLayout } from '../shell/layout.ts';
import { browserConnection } from './connection.ts';
import { startIdlePrefetch } from './idle.ts';
import { createPrefetcher, type Prefetcher } from './prefetcher.ts';

/** TanStack's own default when the client sets none. */
const DEFAULT_STALE_MS = 0;

export function createAppPrefetcher(services: Pick<AppServices, 'api' | 'queryClient' | 'platform'>): Prefetcher {
  const staleTime = services.queryClient.getDefaultOptions().queries?.staleTime;
  // Dev/e2e builds: every settled prefetch, in order (`window.__app.prefetchLog()`; e2e waits on it).
  const settled: PrefetchLogEntry[] = [];
  registerDevApi('prefetchLog', () => [...settled]);
  return createPrefetcher({
    targets: APP_FEATURES.prefetchTargets,
    context: () => ({ queryClient: services.queryClient, api: services.api, layout: appLayout() }),
    currentPath: () => appPath(),
    staleMs: typeof staleTime === 'number' ? staleTime : DEFAULT_STALE_MS,
    connection: browserConnection,
    onSettled: (kind, route, outcome) => {
      if (outcome === 'failed') services.platform.log('warn', 'prefetch.failed', { kind, route });
      if (__DEV_SURFACES__) settled.push({ kind, route, outcome });
    },
  });
}

/**
 * The idle prefetch of the app's tabs (PREFETCH.idleChunks of them); returns its stop function. A tab only some people
 * are offered (its `nav.shown`: Machines, for this app's admins) is never prefetched idly: who is asking may not be
 * one of them (an admin's pointer on it still prefetches it, as on any link).
 */
export function startAppIdlePrefetch(prefetcher: Prefetcher): () => void {
  return startIdlePrefetch({
    prefetcher,
    entries: APP_FEATURES.nav.filter((entry) => entry.shown === undefined),
    count: PREFETCH.idleChunks,
    connection: browserConnection,
    current: (): RouteId | undefined => prefetcher.targetOf(appPath())?.routeId,
  });
}
