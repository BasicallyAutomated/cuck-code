/**
 * E2E-only WebDriver guest hooks. src/app/startup.ts calls this only when `VITE_E2E === 'true'`, which only
 * the native E2E build sets (docker/run.sh e2e-linux and the CI e2e jobs, together with cargo feature `e2e`
 * and src-tauri/tauri.e2e.conf.json, whose frontend is the `--mode e2e` build).
 *
 * The guard below starts with `__DEV_SURFACES__`, a literal `false` in production builds, on purpose:
 * startup.ts reads `import.meta.env['VITE_E2E']`, which Vite does not fold to a constant, so without it the
 * production bundle would still ship '@wdio/tauri-plugin' as a (never loaded) lazy chunk. With it, the
 * minifier drops the import and the package from every release build (docker/lib/assert-no-webdriver.sh
 * checks the built frontend for it).
 *
 * Importing '@wdio/tauri-plugin' installs `window.wdioTauri` (the execute bridge @wdio/tauri-service drives,
 * console forwarding, invoke interception for mocks). It needs `withGlobalTauri` and the `wdio:default`
 * permission, both of which exist only in the E2E config.
 */
import { error as logError } from '@tauri-apps/plugin-log';

export async function installE2eHooks(): Promise<void> {
  if (!__DEV_SURFACES__ || import.meta.env.VITE_E2E !== 'true') return;
  try {
    await import('@wdio/tauri-plugin');
  } catch {
    // Never break the app over test tooling: the WebdriverIO session then fails with a clear
    // "plugin not available" error instead of a boot-error page.
    await logError('e2e.hooks.unavailable').catch(() => undefined);
  }
}
