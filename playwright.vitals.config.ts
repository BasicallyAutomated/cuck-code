/**
 * `pnpm check:vitals` (tests/vitals): lab Web Vitals budgets against the PRODUCTION web build. Unlike the e2e
 * config it serves dist/web (`vite preview --mode web`: the real security and caching headers, no dev surfaces),
 * which must be current: `pnpm check:vitals` builds it first; `pnpm verify` runs the spec right after
 * `check:bundles` built it. Chromium only (CDP throttling), one worker, nothing in parallel: the budgets are
 * timings. Its own lane ('<lane>-vitals', tests/e2e/server.ts) for the port and the output folders.
 */
import { defineConfig, devices } from '@playwright/test';
import { resolveBaseLane, resolveE2eServer } from './tests/e2e/server.ts';

const server = resolveE2eServer({
  ...process.env,
  E2E_LANE: `${resolveBaseLane()}-vitals`,
  BRAND_FILE: '',
  PW_PERF: '',
});

export default defineConfig({
  testDir: 'tests/vitals',
  testMatch: '**/*.spec.ts',
  outputDir: server.outputDir,
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  // Medians already absorb a disturbed run; a retry would hide a real regression behind a lucky second try.
  retries: 0,
  timeout: 180_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: server.baseURL },
  projects: [{ name: 'vitals', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command:
      `pnpm exec vite preview --mode web --outDir dist/web --host ${server.host} ` +
      `--port ${String(server.port)} --strictPort`,
    url: server.baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
