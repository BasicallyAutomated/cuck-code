/**
 * The agent against the REAL server (./code.agent-real.spec.ts, A2.3): the code walk's harness
 * (./code-walk/playwright.config.ts: the walk server and the app's dev server in http mode) with this spec instead of
 * the walk's, on desktop Chromium, headless, everything it writes under test-results/code-agent-real/.
 *
 *   DATABASE_URL=<superuser url> pnpm exec playwright test -c tests/e2e/code.agent-real.config.ts
 *
 * Needs what the walk needs: a Postgres superuser URL and Docker with the image `cc-sandbox-node:24`.
 */
import { defineConfig, devices } from '@playwright/test';
import walk from './code-walk/playwright.config.ts';

const ROOT = new URL('../../', import.meta.url).pathname;
// The spec runs only under this config (the mock e2e suites skip it); the workers inherit it.
process.env['CODE_AGENT_REAL'] = '1';

export default defineConfig({
  ...walk,
  testDir: '.',
  testMatch: 'code.agent-real.spec.ts',
  outputDir: `${ROOT}test-results/code-agent-real/out`,
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
});
