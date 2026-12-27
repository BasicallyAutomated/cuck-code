/**
 * Post-mount startup (frozen; Phase 1): reveal the window, then start what may wait for the first paint — the idle
 * prefetch (src/app/prefetch), the real-user Web Vitals (src/app/metrics) and the offline shell (web only,
 * src/app/offline). Extension points for the native shell (slice S6):
 *  - platform/tauri/app-ready.ts — logs the structured `app-ready` line (smoke harnesses wait for it)
 *  - platform/tauri/e2e.ts      — e2e-only WebDriver guest plugin (feature `e2e` builds only)
 */
import { logWebVital, startWebVitals } from './metrics/start.ts';
import { startShellCache } from './offline/shell-cache.ts';
import { startAppIdlePrefetch } from './prefetch/app.ts';
import type { Prefetcher } from './prefetch/prefetcher.ts';
import type { AppServices } from './services.ts';

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
    // rAF does not tick in hidden webviews; never block reveal on it.
    setTimeout(resolve, 100);
  });

export async function onFirstCommit(services: AppServices, prefetcher?: Prefetcher): Promise<void> {
  await nextFrame();
  await services.platform.revealWindow();
  // After the first paint: the top tabs' code once the page has loaded and the main thread idles.
  if (prefetcher !== undefined) startAppIdlePrefetch(prefetcher);
  // Buffered observers: LCP, CLS and the first inputs that happened before this point are still seen.
  void startWebVitals(logWebVital(services.platform));
  // Web production builds: register the offline shell's worker (switch on) or remove an earlier one (off).
  void startShellCache(services.platform);
  if (__TAURI_BUILD__ && services.platform.kind === 'tauri') {
    const { reportAppReady } = await import('../platform/tauri/app-ready.ts');
    await reportAppReady(services);
    if (import.meta.env.VITE_E2E === 'true') {
      const { installE2eHooks } = await import('../platform/tauri/e2e.ts');
      await installE2eHooks();
    }
  }
}
