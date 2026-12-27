/**
 * The site's smoke test (site/tests/smoke.spec.ts): builds the site, serves it with `vite preview` on its own port,
 * and checks it in Chromium on a desktop and a phone. `pnpm --filter @cuckcode/site test:smoke`.
 *   SITE_PORT   preview port (default 4621)
 *   PW_WORKERS  worker cap (a count or a share like '25%'); default 2
 */
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['SITE_PORT'] ?? 4621);
const workersEnv = process.env['PW_WORKERS'] ?? '2';

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  outputDir: '../test-results/site',
  reporter: [['list']],
  workers: workersEnv.endsWith('%') ? workersEnv : Number(workersEnv),
  forbidOnly: process.env['CI'] !== undefined,
  use: { baseURL: `http://127.0.0.1:${String(port)}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'pixel', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `pnpm exec vite build && pnpm exec vite preview --port ${String(port)} --strictPort`,
    url: `http://127.0.0.1:${String(port)}/`,
    env: { SITE_PORT: String(port) },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
