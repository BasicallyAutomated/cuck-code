/**
 * The code module's browser walk (A1.13) against the REAL server and a REAL sandbox: files, search, git, a terminal
 * and the tests, at desktop and phone sizes. Unlike the e2e suites (the mock backend, `vite preview`), this runs the
 * app's dev server in http mode (`VITE_API_MODE=http`, `VITE_API_BASE_URL`) against
 * server/features/code/walk-server.ts, which starts the server, a runner on this machine's Docker socket, the coding
 * image's sandbox and the sample project on a SQLite file of its own. Needs the image `cc-sandbox-node:24`
 * (server/features/code/sandbox/Dockerfile).
 *
 *   pnpm exec playwright test -c tests/e2e/code-walk/playwright.config.ts
 *
 * The dev server sends no CSP (the e2e suites prove the CSP against the production build).
 */
import { defineConfig, devices } from '@playwright/test';

const API_PORT = Number(process.env['CODE_WALK_PORT'] ?? '47613');
const WEB_PORT = Number(process.env['CODE_WALK_WEB_PORT'] ?? '47614');
const ROOT = new URL('../../../', import.meta.url).pathname;
export const WALK_STATE = process.env['CODE_WALK_STATE'] ?? `${ROOT}test-results/code-walk/state.json`;
const web = `http://127.0.0.1:${String(WEB_PORT)}`;
const api = `http://127.0.0.1:${String(API_PORT)}`;

export default defineConfig({
  testDir: '.',
  testMatch: '*.walk.ts',
  outputDir: `${ROOT}test-results/code-walk/out`,
  reporter: [['list']],
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: { baseURL: web, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'node server/features/code/walk-server.ts',
      cwd: ROOT,
      url: `${api}/v1/status`,
      timeout: 120_000,
      reuseExistingServer: false,
      // SIGTERM and time to remove its sandboxes, drop its database and stop (walk-server.ts).
      gracefulShutdown: { signal: 'SIGTERM', timeout: 20_000 },
      stdout: 'pipe',
      env: {
        CODE_WALK_PORT: String(API_PORT),
        CODE_WALK_WEB_ORIGIN: web,
        CODE_WALK_STATE: WALK_STATE,
      },
    },
    {
      command: `pnpm exec vite --host 127.0.0.1 --port ${String(WEB_PORT)} --strictPort`,
      cwd: ROOT,
      url: web,
      timeout: 180_000,
      reuseExistingServer: false,
      env: { VITE_API_MODE: 'http', VITE_API_BASE_URL: api },
    },
  ],
});
