/**
 * Vitest projects:
 *   node     — tools/ (lint rules via RuleTester), scripts/, brand/ (schema, generators), config/, tests/node
 *   unit     — src/ + tests/unit in jsdom (fast; no layout — render counts, stores, pipeline logic)
 *   server   — server/ tests (*.test.ts), each on a SQLite file of its own (`pnpm server:test`; not part of `pnpm test`)
 *   browser  — tests/browser + *.browser.test.tsx in real engines via Playwright (layout, scrolling,
 *              real workers). Chromium on the host; Firefox/WebKit in the Playwright container
 *              (BROWSERS=chromium,firefox,webkit).
 *
 * Parallel runs. Each lane (`E2E_LANE`, default 'host'; the Playwright container sets 'container') has its
 * own Vite cache, so concurrent runs — host agents with their own E2E_LANE, the container on the same bind
 * mount — never re-optimize the dependencies another run is loading (a 60 s "iframe did not become ready",
 * or two Reacts after a mid-run reload). Every dependency the browser project loads is listed in
 * BROWSER_DEPS (tests/setup/browser-deps.ts) and optimized before the first test, so a run does not
 * discover one mid-way and reload; discovery stays on, so a missing entry costs a reload, never a failure.
 */
import path from 'node:path';
import { playwright } from '@vitest/browser-playwright';
import type { Plugin } from 'vite';
import { defineConfig, mergeConfig } from 'vitest/config';
import { resolveBaseLane } from './tests/e2e/server.ts';
import { BROWSER_DEPS } from './tests/setup/browser-deps.ts';
import viteConfig from './vite.config.ts';

const browsers = (process.env['BROWSERS'] ?? 'chromium').split(',') as ('chromium' | 'firefox' | 'webkit')[];

/**
 * Firefox runs one test file at a time. Vitest gives each parallel file a page of its own, but Firefox's pages do
 * not keep to themselves: a click from another file landed in the middle of a drag (a `pointerdown` the test never
 * sent), and the focus, pointer and frame-timing tests failed by turns, 8 to 26 a run, every one of them passing
 * alone. One page at a time, the whole project took about 2.5 minutes. Chromium's and WebKit's pages keep to
 * themselves and stay parallel.
 */
const ONE_FILE_AT_A_TIME: ReadonlySet<string> = new Set(['firefox']);

/**
 * Per-test budget of the in-process projects (node, unit). Vitest's 5 s default assumes an idle machine, but
 * the host runs several lanes and agents at once: CPU-bound tests — the fast-check properties in
 * tests/unit/markdown/stream.test.ts take ~2–3.5 s even on a quiet host — crossed it under load (load
 * average ~43) and turned `pnpm test`, and with it check:host, red at random. A hang still fails, just later.
 * Timing-sensitive assertions (ratios, frame budgets) are unaffected: they measure, they do not time out.
 */
const IN_PROCESS_TEST_TIMEOUT_MS = 20_000;
/**
 * How long `expect.poll` (and, in tests/setup/unit.ts, RTL's `findBy*`/`waitFor`) waits for its condition. The
 * 1 s defaults failed at random under the same load (a mock realtime connection opening, a page's error state
 * rendering); waiting longer changes nothing for a passing test, which returns as soon as the condition holds.
 */
const IN_PROCESS_WAIT_TIMEOUT_MS = 5_000;

/**
 * `CAPABILITIES_FILE=<path>`: every import of config/capabilities.ts (vi.mock's `importOriginal` too) resolves to
 * that file instead, a copy with some switches flipped. `pnpm check:capabilities` uses it to run each capability's
 * tests with its switch at the other value, without touching the real file.
 */
function capabilitiesFile(file: string | undefined): Plugin[] {
  if (file === undefined || file === '') return [];
  const real = path.resolve(import.meta.dirname, 'config/capabilities.ts');
  const override = path.resolve(file);
  return [
    {
      name: 'test:capabilities-file',
      enforce: 'pre',
      async resolveId(source, importer, options) {
        if (!source.endsWith('capabilities.ts')) return null;
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        return resolved?.id === real ? override : null;
      },
    },
  ];
}

/**
 * `TEST_JSON_REPORT=<path>`: also write Vitest's JSON report there, beside the default console output.
 * scripts/flaky-gate.sh sets it for the test shards, and the flaky-test quarantine decides the shard from that report
 * (docs/ci-shards.md § Flaky tests).
 */
const JSON_REPORT = process.env['TEST_JSON_REPORT'];

export default defineConfig((env) => {
  const base = typeof viteConfig === 'function' ? viteConfig({ ...env, command: 'serve', mode: 'test' }) : viteConfig;
  return mergeConfig(base, {
    plugins: capabilitiesFile(process.env['CAPABILITIES_FILE']),
    // Per lane (see the header); every project derives its own cache below this one.
    cacheDir: `node_modules/.vite/lane-${resolveBaseLane()}`,
    // The Tauri dev server needs strictPort; Vitest's browser server must not (parallel runs/worktrees).
    server: { strictPort: false },
    test: {
      // Vitest's file-system module cache (node_modules/.vitest-cache, shared by every run in the checkout) does not
      // key a module by what the override plugin resolves its imports to: a test file transformed while another
      // CAPABILITIES_FILE was the override kept that file's path in its `vi.mock` of config/capabilities.ts, so its
      // pins never reached the code under test (every switch failed check:capabilities, W1 T3 2026-11-13). Runs with
      // an override transform afresh and keep nothing; plain runs keep the cache.
      ...(process.env['CAPABILITIES_FILE'] ? { fsModuleCache: false } : {}),
      ...(JSON_REPORT ? { reporters: ['default', ['json', { outputFile: JSON_REPORT }]] } : {}),
      projects: [
        {
          extends: true,
          test: {
            name: 'node',
            environment: 'node',
            testTimeout: IN_PROCESS_TEST_TIMEOUT_MS,
            expect: { poll: { timeout: IN_PROCESS_WAIT_TIMEOUT_MS } },
            include: [
              'tools/**/*.test.ts',
              'scripts/**/*.test.ts',
              'brand/**/*.test.ts',
              'config/**/*.test.ts',
              'tests/node/**/*.test.ts',
              // Cross-host parity suites (the language-server tools: tests/parity/lsp, A5.4).
              'tests/parity/**/*.test.ts',
              'site/**/*.test.ts',
              // The workspace packages: unit tests and the tool-host conformance suite (Node and in-memory hosts).
              'packages/**/*.test.{ts,tsx}',
              // The sandbox runner (runner/README.md): its pure parts and a fake engine; the real-engine proof is
              // scripts/verify/sandbox.ts.
              'runner/**/*.test.ts',
            ],
            // The UI kits render in the DOM: the unit and browser projects run them.
            exclude: ['packages/{ui,chat-ui}/**', '**/node_modules/**'],
          },
        },
        {
          extends: true,
          test: {
            name: 'unit',
            environment: 'jsdom',
            testTimeout: IN_PROCESS_TEST_TIMEOUT_MS,
            expect: { poll: { timeout: IN_PROCESS_WAIT_TIMEOUT_MS } },
            include: [
              'src/**/*.test.{ts,tsx}',
              'packages/{ui,chat-ui}/src/**/*.test.{ts,tsx}',
              'tests/unit/**/*.test.{ts,tsx}',
            ],
            exclude: ['{src,packages/ui/src,packages/chat-ui/src}/**/*.browser.test.{ts,tsx}'],
            setupFiles: ['tests/setup/unit.ts'],
          },
        },
        {
          // The engine's integration tests, each on a SQLite file of its own: `pnpm server:test` (not in `pnpm test`).
          extends: true,
          test: {
            name: 'server',
            environment: 'node',
            testTimeout: IN_PROCESS_TEST_TIMEOUT_MS,
            hookTimeout: 60_000,
            include: ['server/**/*.test.ts'],
          },
        },
        {
          extends: true,
          optimizeDeps: { include: [...BROWSER_DEPS] },
          test: {
            name: 'browser',
            include: [
              'tests/browser/**/*.test.{ts,tsx}',
              'src/**/*.browser.test.{ts,tsx}',
              'packages/{ui,chat-ui}/src/**/*.browser.test.{ts,tsx}',
            ],
            setupFiles: ['tests/setup/browser.ts'],
            // The same budget as the in-process projects: a real engine under the same load (Firefox and WebKit in
            // the cross-engine shard) opened a menu or applied an outside value after the 1 s default had run out.
            expect: { poll: { timeout: IN_PROCESS_WAIT_TIMEOUT_MS } },
            browser: {
              enabled: true,
              headless: true,
              provider: playwright(),
              instances: browsers.map((browser) =>
                ONE_FILE_AT_A_TIME.has(browser) ? { browser, fileParallelism: false } : { browser },
              ),
            },
          },
        },
      ],
    },
  });
});
