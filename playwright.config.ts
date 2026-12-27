/**
 * Playwright e2e against the `--mode e2e` production build (dev surfaces on) served by `vite preview`,
 * which sends the real web security headers (CSP included) — CSP is never verified against `vite` dev.
 *
 * Host (AlmaLinux 9): Chromium projects only. Firefox and WebKit builds are not supported on EL9, so
 * they run inside the official Playwright image via docker/playwright/run.sh, which sets
 * PW_ALL_BROWSERS=1 to add the firefox, webkit and iphone projects.
 *
 * Build directory, port, artifact folders and server reuse come from tests/e2e/server.ts, which keeps
 * worktrees and lanes (host / container) from sharing a server or deleting each other's files:
 *   E2E_LANE          lane name (default 'host') → dist/e2e-<lane>, test-results/<lane>, playwright-report/<lane>;
 *                     rebrand and perf runs add a suffix ('<lane>-rebrand', '<lane>-perf') and never share a build
 *   E2E_PORT          preview port (default: derived from the checkout path and lane)
 *   PW_REUSE_SERVER=1 reuse a server already listening on that port (never in CI; verified by global-setup)
 *
 * Scope and speed (all optional):
 *   PW_WORKERS          worker cap: a count or a share of the cores ('8', '25%'). Default: Playwright's 50%,
 *                       so two lanes running at once (host + container, two agents) should each take less.
 *                       Ignored in CI (2); `--workers` on the command line still wins.
 *   PW_PREBUILT=1       the caller has JUST built this lane's dist/e2e-<lane>, so the webServer only serves it.
 *                       docker/playwright/run.sh does this (the build takes ~2 s on the host and ~30 s inside
 *                       the container), and so does `pnpm check:host`, right after `check:bundles` built that
 *                       directory and checked its bundle boundaries (one e2e build per lane, never the shared
 *                       dist/e2e). Nothing checks that the build is current, so set it only right after
 *                       `pnpm build:e2e --outDir "$(node tests/e2e/server.ts outDir)"`.
 *   PW_CHROMIUM=visual  the Chromium-based projects shrink to `chromium` running the gallery spec only, whose
 *                       visual baselines CI renders in the Playwright image. For run.sh `cross`, next to a host
 *                       lane that runs every Chromium project. Default 'all'.
 *
 *   PW_PERF=1           run ONLY the `perf` project: tests tagged `@perf` (Tier B: CPU-throttled frame
 *                       timing), one worker, nothing else in parallel — their budgets hold only on an
 *                       otherwise idle machine, so every other project leaves them out. `pnpm test:perf`
 *                       sets it (lane '<lane>-perf'); check flows run it after the other e2e, never next to them.
 *   BRAND_FILE          rebrand runs (`pnpm check:rebrand`, lane '<lane>-rebrand'): screenshot assertions are
 *                       skipped, because the visual baselines are the default brand's (tests/e2e/rebrand
 *                       checks the brand itself).
 *
 * Clock (tests/e2e/clock.ts): every test runs at 2026-09-30 15:00 in UTC (MOCK_EPOCH_MS), whatever the machine's
 * clock and zone: `timezoneId` below, the moment through the shared fixtures. To prove a spec does not depend on it:
 *   E2E_NOW             an ISO instant to start at instead, or `real` for the machine's clock
 *   E2E_TIMEZONE        an IANA zone instead of UTC, or `system` for the machine's zone
 *
 * Test tags:
 *   `@skip-variants`  tests whose outcome cannot depend on what the variant projects change (fallbacks: JS
 *                     feature detection; small: 320 px viewport; text-200 and text-200-compact: root font
 *                     size), e.g. theme persistence or stream mechanics, skip those projects. Untagged tests
 *                     run everywhere, so a missing tag costs time, never coverage.
 *   `@perf`           Tier-B timing budgets: only in the `perf` project (PW_PERF=1).
 */
import {
  defineConfig,
  devices,
  type PlaywrightTestOptions,
  type PlaywrightWorkerOptions,
  type Project,
} from '@playwright/test';
import { E2E_CLOCK } from './tests/e2e/clock.ts';
import type { E2eOptions } from './tests/e2e/options.ts';
import { resolveE2eServer } from './tests/e2e/server.ts';

type E2eProject = Project<PlaywrightTestOptions & E2eOptions, PlaywrightWorkerOptions>;

const CI = Boolean(process.env['CI']);
const ALL_BROWSERS = process.env['PW_ALL_BROWSERS'] === '1';
const PREBUILT = process.env['PW_PREBUILT'] === '1';
const PERF = process.env['PW_PERF'] === '1';
const REBRAND = Boolean(process.env['BRAND_FILE']);
/** Also write Playwright's JSON report here (scripts/flaky-gate.sh; docs/ci-shards.md § Flaky tests). */
const JSON_REPORT = process.env['TEST_JSON_REPORT'];
const server = resolveE2eServer();

const CHROMIUM_SCOPES = ['all', 'visual'] as const;
const chromiumScope = process.env['PW_CHROMIUM'] ?? 'all';
if (!(CHROMIUM_SCOPES as readonly string[]).includes(chromiumScope)) {
  throw new Error(`PW_CHROMIUM must be one of ${CHROMIUM_SCOPES.join(', ')}, got '${chromiumScope}'`);
}
const ALL_CHROMIUM = chromiumScope === 'all';

const workersEnv = process.env['PW_WORKERS'] ?? '';
if (workersEnv !== '' && !/^[1-9]\d*%?$/.test(workersEnv)) {
  throw new Error(`PW_WORKERS must be a positive count or percentage ('8', '25%'), got '${workersEnv}'`);
}
// Playwright takes a count as a number and a share as a '<n>%' string; '' (unset) keeps its default.
const workers = workersEnv.endsWith('%') ? workersEnv : Number(workersEnv);

/**
 * Features the 'fallbacks' project hides from `CSS.supports()`, so code that feature-detects in JS
 * takes its fallback path (TextArea auto-grow). Only JS detection changes: stylesheet `@supports`
 * blocks (e.g. the legacy `::-webkit-scrollbar` styling) are evaluated natively, so an entry that no
 * script queries would claim coverage that does not exist.
 */
export const FORCED_JS_FALLBACKS = ['field-sizing'] as const;

/** Tests tagged with this skip the variant projects (see the header). */
export const SKIP_VARIANTS_TAG = '@skip-variants';
/** Tests tagged with this run only in the `perf` project (see the header). */
export const PERF_TAG = '@perf';
const tagPattern = (tag: string): RegExp => new RegExp(`${tag}\\b`);

/** Desktop Chromium (or a phone) with one thing changed, each for the checks named on it. */
const variantProjects: E2eProject[] = [
  { name: 'fallbacks', use: { ...devices['Desktop Chrome'], unsupportedCss: FORCED_JS_FALLBACKS } },
  // WCAG 1.4.10 reflow: 1280×1024 at 400% zoom.
  { name: 'small', use: { ...devices['Desktop Chrome'], viewport: { width: 320, height: 256 } } },
  // WCAG 1.4.4 resize text.
  { name: 'text-200', use: { ...devices['Desktop Chrome'], rootFontSize: '200%' } },
  // WCAG 1.4.4 on a phone: the compact layout has far less room for doubled text than the desktop one
  // (e.g. segmented controls and shortcut hints must wrap). Page-level layout only: the components have
  // their own 390×800 / 200% case in the gallery spec.
  {
    name: 'text-200-compact',
    use: { ...devices['Pixel 7'], rootFontSize: '200%' },
    testMatch: ['**/shell/**/*.spec.ts', '**/chat/states.spec.ts', '**/reflow.spec.ts'],
  },
];

/**
 * Tier B (`@perf`): Chromium (CDP throttling), one test at a time, alone. Its own lane ('<lane>-perf',
 * tests/e2e/server.ts), so it never shares a build, a port or a report with a regular run.
 */
const perfProject: E2eProject = {
  name: 'perf',
  use: { ...devices['Desktop Chrome'] },
  testMatch: '**/perf.spec.ts',
  grep: tagPattern(PERF_TAG),
  fullyParallel: false,
  workers: 1,
  // A timing budget missed once may be the machine (other lanes, other agents); missed twice, it is the code.
  retries: 1,
};

/** The per-test time of the WebKit projects (webkit, iphone): twice the default 30 s (see the webkit project). */
const WEBKIT_TIMEOUT = 60_000;

/** Every regular project leaves Tier B out; the variant projects also leave out `@skip-variants`. */
const regular = (project: E2eProject, ...skip: RegExp[]): E2eProject => ({
  ...project,
  grepInvert: [tagPattern(PERF_TAG), ...skip],
});

const regularProjects: E2eProject[] = [
  regular({
    name: 'chromium',
    use: { ...devices['Desktop Chrome'] },
    ...(ALL_CHROMIUM ? {} : { testMatch: '**/gallery/gallery.spec.ts' }),
  }),
  ...(ALL_BROWSERS
    ? [
        regular({ name: 'firefox', use: { ...devices['Desktop Firefox'] } }),
        // WebKit gets twice the per-test time: Playwright's Linux WebKit renders about half of Chromium's frames on
        // the same page (the whole gallery: 6 a second against 12, idle CI VM) and an axe scan takes about 2.5 s on
        // the overlay playground, so a test with a handful of scans and transitions outgrew 30 s while passing.
        regular({ name: 'webkit', use: { ...devices['Desktop Safari'] }, timeout: WEBKIT_TIMEOUT }),
      ]
    : []),
  ...(ALL_CHROMIUM ? [regular({ name: 'pixel', use: { ...devices['Pixel 7'] } })] : []),
  ...(ALL_BROWSERS ? [regular({ name: 'iphone', use: { ...devices['iPhone 15'] }, timeout: WEBKIT_TIMEOUT })] : []),
  ...(ALL_CHROMIUM ? variantProjects.map((project) => regular(project, tagPattern(SKIP_VARIANTS_TAG))) : []),
];

const projects: E2eProject[] = PERF ? [perfProject] : regularProjects;

const preview =
  `pnpm exec vite preview --mode e2e --outDir ${server.outDir} --host ${server.host} ` +
  `--port ${String(server.port)} --strictPort`;

export default defineConfig<E2eOptions>({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './tests/e2e/global-setup.ts',
  outputDir: server.outputDir,
  fullyParallel: !PERF,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  ...(PERF ? { workers: 1 } : CI ? { workers: 2 } : workers ? { workers } : {}),
  // The visual baselines are the default brand's: a rebrand run checks everything else.
  ignoreSnapshots: REBRAND,
  reporter: [
    ['list'],
    ['html', { outputFolder: server.reportDir, open: 'never' }],
    ...(JSON_REPORT ? [['json', { outputFile: JSON_REPORT }] as const] : []),
  ],
  use: {
    baseURL: server.baseURL,
    // The pinned zone (tests/e2e/clock.ts); the pinned moment is a context init script (tests/e2e/fixtures.ts).
    ...(E2E_CLOCK.timezoneId === null ? {} : { timezoneId: E2E_CLOCK.timezoneId }),
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects,
  webServer: {
    command: PREBUILT ? preview : `pnpm build:e2e --outDir ${server.outDir} && ${preview}`,
    url: server.baseURL,
    reuseExistingServer: server.reuseExistingServer,
    // Includes the production build of the e2e bundle.
    timeout: 300_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
