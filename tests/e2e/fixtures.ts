/**
 * Shared Playwright fixtures. Every spec imports `test`/`expect` from here, never from @playwright/test.
 *
 *  cspViolations (auto) — collects `securitypolicyviolation` from every page/navigation of the test's
 *                         context and fails the test at teardown unless it opted out with a reason
 *                         (teardown first lets violations still in flight arrive, see `settle`). A test
 *                         that already failed keeps its violations attached but is not failed twice.
 *  consoleErrors        — console.error messages + uncaught page errors seen in the context (minus the
 *                         exact engine diagnostics in KNOWN_ENGINE_DIAGNOSTICS).
 *  a11y                 — axe scan (tests/harness/a11y.ts tag set) of the current page.
 *  dataUi               — "every button/svg outside message content is a library component" check.
 *  scenario             — `?mock=` URLs from route ids (tests/harness/scenario.ts) + goto / gotoPath /
 *                         reload, which resolve once the app has rendered (or revealed its boot error).
 *                         Specs navigate to the app ONLY through these (see `navigateToApp`): a bare
 *                         page.goto/page.reload waits for `load`, which Playwright's Firefox sometimes
 *                         never reports. (data: URLs and routed probe pages, which are not the app, may.)
 *  shortcuts            — `Mod+…` chords resolved the way the app resolves its Mod key on this page.
 *  focus                — "focus never falls to <body>" over a whole flow, sampled every frame
 *                         (tests/harness/focusSampler.ts).
 *  clock                — the pinned e2e clock (./clock.ts): every page of the context starts at the same moment
 *                         in the same zone (`timezoneId` in playwright.config.ts) and the app's mock backend
 *                         follows the page. `now()` is that moment as the page sees it (use it, never Node's
 *                         Date.now(), for anything the app compares with its clock); `pin()` moves it.
 *
 * Project options (`unsupportedCss`, `rootFontSize`; see ./options.ts) become init scripts on the
 * context, so they apply before the app's first script on every navigation.
 */
import { test as base, errors, expect, type BrowserContext, type ConsoleMessage, type Page } from '@playwright/test';
import type { CspViolation } from '../../src/dev/types.ts';
import { detectPlatform, readPlatformProbe } from '../../src/lib/platform-detect.ts';
import { formatA11yViolations, scanA11y, type A11yScanOptions, type A11yViolation } from '../harness/a11y.ts';
import { DEFAULT_DATA_UI_QUERY, findUnstampedElements } from '../harness/dataUi.ts';
import { createFocusSampler, type FocusReport } from '../harness/focusSampler.ts';
import { scenarioUrl, type RouteTarget, type ScenarioInput } from '../harness/scenario.ts';
import { atHourOfDay, E2E_CLOCK, installPageClock, offsetTo } from './clock.ts';
import type { E2eOptions } from './options.ts';

export { expect };
export type { E2eOptions };

/** A violation as reported to the runner (the collector adds the document it happened in). */
export interface ReportedCspViolation extends CspViolation {
  readonly documentURL: string;
}

export interface CspViolationsFixture {
  /** Violations reported so far by any page of this test's context. */
  list(): readonly ReportedCspViolation[];
  /** Skip the zero-violation teardown check — only for tests that provoke violations on purpose. */
  allowViolations(reason: string): void;
  /**
   * Waits until violations still in flight have reached `list()`: every http(s) page of the context
   * finishes loading, goes network-idle (≥500 ms without requests, so late fonts, lazy chunks and
   * workers have been requested and short post-load timers have fired; capped per page), renders two
   * more frames, and answers one round trip (binding calls queued before it are delivered first).
   * Runs automatically before the teardown check.
   */
  settle(): Promise<void>;
  /**
   * Runs `capture` — a `page.screenshot()` or `expect(…).toHaveScreenshot()` — and drops what Playwright's
   * WebKit build provokes with it. Every WebKit screenshot makes Playwright's injected inspector script
   * insert an inline stylesheet, which the app CSP (`style-src 'self'`) blocks: one `style-src-elem`
   * 'inline' violation plus one "Refused to apply a stylesheet" console error per capture.
   *
   * Dropped only in WebKit, only while `capture` runs (and its reports drain), and only with that exact
   * signature: the same violation at any other time, e.g. from a script-inserted <style>, still fails.
   * There is no stack to tell them apart by — WebKit runs Playwright's init scripts, this reporter
   * included, as `web-inspector://bootstrap.js`, so a genuine violation carries the same frames.
   * (The only-on-failure screenshot needs none of this: a failed test is not failed again for CSP.)
   */
  ignoringScreenshotArtifacts<T>(capture: () => Promise<T>): Promise<T>;
}

export interface ConsoleErrorsFixture {
  /**
   * `console.error` texts and uncaught page errors seen so far in this test's context (async: Error
   * arguments are resolved in the page, see `describeConsoleError`).
   */
  list(): Promise<readonly string[]>;
}

export interface A11yFixture {
  scan(options?: A11yScanOptions): Promise<readonly A11yViolation[]>;
  expectNoViolations(options?: A11yScanOptions): Promise<void>;
}

export interface DataUiFixture {
  /** Descriptions of required elements (button, [role=button], svg) missing `data-ui`. */
  unstamped(): Promise<readonly string[]>;
  expectAllStamped(): Promise<void>;
}

export interface ScenarioFixture {
  url(target: RouteTarget, input?: ScenarioInput, extraParams?: Readonly<Record<string, string>>): string;
  /**
   * Navigates and resolves once the app has rendered into #root (or revealed its boot error) — never on a
   * document lifecycle event, which Playwright's Firefox sometimes never reports under parallel workers.
   */
  goto(target: RouteTarget, input?: ScenarioInput, extraParams?: Readonly<Record<string, string>>): Promise<void>;
  /**
   * `goto` for a raw same-origin path that is no route (e.g. an unknown URL for the not-found page):
   * `path` starts with '/' and is resolved against the baseURL.
   */
  gotoPath(path: string): Promise<void>;
  /**
   * Reloads the current document like `goto` navigates (init scripts added since run in the new one), e.g.
   * to prove a setting persists or a pre-paint script applies it.
   */
  reload(): Promise<void>;
  /**
   * `goto` on `localhost` instead of the loopback address the server binds: for what needs a domain, not an IP
   * (WebAuthn's relying party, tests/e2e/shell/security.spec.ts).
   */
  gotoOnLocalhost(
    target: RouteTarget,
    input?: ScenarioInput,
    extraParams?: Readonly<Record<string, string>>,
  ): Promise<void>;
}

export type ModKeyName = 'Meta' | 'Control';

export interface ShortcutsFixture {
  /**
   * The key the app treats as Mod on this page: `window.__app.modKey()` when the app registered it,
   * otherwise the app's own detector (src/lib/platform-detect.ts) run on this page's navigator — never
   * user-agent sniffing, which disagrees with the app under device emulation (e.g. Desktop Safari on
   * Linux keeps `navigator.platform` 'Linux x86_64', so the app picks Control).
   */
  modKey(): Promise<ModKeyName>;
  /** 'Mod+Shift+K' → 'Control+Shift+K' | 'Meta+Shift+K' (other chords pass through). */
  resolve(chord: string): Promise<string>;
  press(chord: string): Promise<void>;
}

export interface FocusFixture {
  /**
   * Runs `flow` while sampling `document.activeElement` every frame, then fails unless focus was on an
   * element on every one of them (the message lists the trail, e.g. `button[New chat] → body → h1`).
   * Focus something first: a sample is taken as the flow starts. Within one document only (client-side
   * navigation is fine; a full page load ends the sampling, and is reported as such).
   */
  neverOnBody<T>(flow: () => Promise<T>): Promise<T>;
  /** Runs `flow` under the same sampler and returns what it saw, for flows with their own expectations. */
  sample<T>(flow: () => Promise<T>): Promise<{ readonly result: T; readonly report: FocusReport }>;
}

export interface ClockFixture {
  /** The page clock's "now" (epoch ms): the pinned start plus the time since the context was created. */
  now(): number;
  /** The zone pages run in (`timezoneId`), or null for the machine's (`E2E_TIMEZONE=system`). */
  readonly timezoneId: string | null;
  /**
   * Moves the page clock so that "now" reads `atMs` (it flows on from there). Call it before the first navigation:
   * documents loaded after it start there, and so do their api.workers, which take the page's clock when spawned.
   */
  pin(atMs: number): Promise<void>;
  /** `hour`:00 of the page clock's current day, in its zone (e.g. "this morning" for `pin`). */
  atHour(hour: number): number;
}

interface E2eFixtures {
  cspViolations: CspViolationsFixture;
  consoleErrors: ConsoleErrorsFixture;
  a11y: A11yFixture;
  dataUi: DataUiFixture;
  scenario: ScenarioFixture;
  shortcuts: ShortcutsFixture;
  focus: FocusFixture;
  clock: ClockFixture;
}

// ── in-page scripts (serialized by Playwright: no references outside their own bodies) ─────────────

function installCspReporter(binding: string): void {
  document.addEventListener(
    'securitypolicyviolation',
    (event) => {
      const report = (window as unknown as Record<string, ((violation: unknown) => Promise<void>) | undefined>)[
        binding
      ];
      void report?.({
        directive: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
        columnNumber: event.columnNumber,
        sample: event.sample,
        disposition: event.disposition,
        documentURL: event.documentURI,
      });
    },
    { capture: true },
  );
}

function forceCssUnsupported(features: readonly string[]): void {
  const original = CSS.supports.bind(CSS);
  const blocked = (text: string): boolean => features.some((feature) => text.includes(feature));
  function supports(property: string, value: string): boolean;
  function supports(conditionText: string): boolean;
  function supports(first: string, value?: string): boolean {
    if (blocked(first)) return false;
    return value === undefined ? original(first) : original(first, value);
  }
  Object.defineProperty(CSS, 'supports', { value: supports, configurable: true, writable: true });
}

function applyRootFontSize(size: string): void {
  // CSSOM writes are not subject to CSP style-src (unlike a style attribute in markup).
  const apply = (): boolean => {
    const root = document.documentElement as HTMLElement | null;
    if (!root) return false;
    root.style.setProperty('font-size', size, 'important');
    return true;
  };
  if (apply()) return;
  const observer = new MutationObserver(() => {
    if (apply()) observer.disconnect();
  });
  observer.observe(document, { childList: true });
}

/**
 * The app is up: its first commit rendered into #root, or main() gave up and revealed the boot-error
 * block (specs that care assert which; boot.spec.ts does).
 */
function isAppReady(): boolean {
  return (
    (document.getElementById('root')?.childElementCount ?? 0) > 0 ||
    document.documentElement.dataset['bootError'] === 'true'
  );
}

function registeredModKey(): 'meta' | 'ctrl' | null {
  return window.__app?.modKey?.() ?? null;
}

/** Resolves once two more frames have rendered and the task queue has turned once. */
function afterNextFrames(): Promise<void> {
  return new Promise((resolve) => {
    // Frames never come while rendering is suspended (hidden-page emulation): never stall teardown.
    const fallback = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        clearTimeout(fallback);
        setTimeout(resolve, 0);
      });
    });
  });
}

// ── context-level collectors (installed before the test's first page exists) ──────────────────────

const CSP_BINDING = '__e2eReportCspViolation';
/** Navigations into the app wait this long for it to be ready once they committed (cold workers under load). */
const APP_READY_TIMEOUT_MS = 30_000;
/** A navigation that has not committed by then is lost (see `navigateToApp`) and is replaced once. */
const NAVIGATION_COMMIT_TIMEOUT_MS = 10_000;
/** Cap per page for each settle wait (load, network idle): a page that never goes idle costs this much. */
const SETTLE_TIMEOUT_MS = 2_000;

/**
 * Every navigation into the app (`scenario.goto`, `gotoPath`, `reload`): `commit`, then the app's own
 * readiness — never a later document lifecycle event. Under parallel workers, Playwright's Firefox sometimes
 * loses track of the navigation into the document the app's Cross-Origin-Opener-Policy moves to a new
 * browsing-context group: the app boots, page.goto/page.reload never settle (whatever `waitUntil`; about 1
 * navigation in 250), and every later action waits for that navigation to finish. The commit comes within a
 * second otherwise, so a navigation that has not committed after NAVIGATION_COMMIT_TIMEOUT_MS is lost: it is
 * replaced once (the new navigation supersedes it). Later loads (fonts, chunks) are awaited where they matter
 * (cspViolations.settle, web-first assertions).
 */
async function navigateToApp(page: Page, first: 'reload' | { readonly url: string }): Promise<void> {
  const commit = { waitUntil: 'commit', timeout: NAVIGATION_COMMIT_TIMEOUT_MS } as const;
  // A lost reload is replaced by a navigation to the same URL: a second page.reload() while the first is
  // still pending gets the first one's abort reported as its own (net::ERR_ABORTED) in Chromium.
  const url = first === 'reload' ? page.url() : first.url;
  try {
    await (first === 'reload' ? page.reload(commit) : page.goto(url, commit));
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    await page.goto(url, commit);
  }
  await page.waitForFunction(isAppReady, undefined, { timeout: APP_READY_TIMEOUT_MS });
}

function formatFocusTrail(report: FocusReport): string {
  return (
    `focus was on <body> on ${String(report.onBody)} of ${String(report.frames)} frames: ` + report.trail.join(' → ')
  );
}

/** Lets reports the page has already raised reach the runner: two frames, then one round trip. */
/**
 * Lets popups, dialogs and toasts finish entering or leaving before axe looks: mid-fade their text is measured at the
 * fade's opacity (contrast 1.1 for a closing popout), and a dialog still at opacity 0 is no "open dialog" to axe's
 * modal guess. Waits for Base UI's transition attributes to go (a popup stuck leaving fails here, as it should) and
 * then, at most 2 s, for the transitions and finite animations still running.
 */
async function settleMotion(page: Page): Promise<void> {
  await expect(page.locator('[data-starting-style], [data-ending-style]')).toHaveCount(0);
  await page.evaluate(async () => {
    const running = document
      .getAnimations()
      .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity))
      .map((animation) => animation.finished.catch(() => undefined));
    await Promise.race([Promise.all(running), new Promise((resolve) => setTimeout(resolve, 2_000))]);
  });
}

async function drainPage(page: Page): Promise<void> {
  if (page.isClosed()) return;
  try {
    await page.evaluate(afterNextFrames);
    await page.evaluate(() => 0);
  } catch {
    // Closed or navigating meanwhile: its reports were delivered with the old document or never will be.
  }
}

async function settlePage(page: Page): Promise<void> {
  // about:blank / data: / setContent pages carry no policy, so nothing can still be in flight there.
  if (page.isClosed() || !/^https?:/.test(page.url())) return;
  try {
    await page.waitForLoadState('load', { timeout: SETTLE_TIMEOUT_MS });
    await page.waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS });
  } catch {
    // Still busy after the cap: check what has arrived rather than fail the test for being busy.
  }
  await drainPage(page);
}

/**
 * Console errors an ENGINE logs about valid markup, dropped from `consoleErrors` by engine and EXACT
 * text (never a pattern or substring, so every other console error still fails). Say why each is harmless.
 */
const KNOWN_ENGINE_DIAGNOSTICS: readonly { readonly browserName: string; readonly text: string }[] = [
  // index.html's viewport meta sets `interactive-widget=resizes-content` for Chrome and Firefox on
  // Android (the on-screen keyboard resizes the layout viewport). WebKit (Safari, WKWebView, WebKitGTK)
  // does not know the key, ignores it, and logs this as an error on every load.
  { browserName: 'webkit', text: 'Viewport argument key "interactive-widget" not recognized and ignored.' },
];

function isKnownEngineDiagnostic(browserName: string, text: string): boolean {
  return KNOWN_ENGINE_DIAGNOSTICS.some((known) => known.browserName === browserName && known.text === text);
}

/** What one WebKit screenshot provokes under the app CSP (see `ignoringScreenshotArtifacts`). */
function isScreenshotCspArtifact(violation: ReportedCspViolation): boolean {
  return violation.directive === 'style-src-elem' && violation.blockedURI === 'inline';
}
const SCREENSHOT_CONSOLE_ARTIFACT =
  "Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the " +
  'style-src directive of the Content Security Policy.';

interface ContextCollectors {
  readonly browserName: string;
  readonly cspViolations: ReportedCspViolation[];
  readonly consoleErrors: string[];
  /** Requests that failed outright or answered 5xx (attached to a failed test, see `context`). */
  readonly failedRequests: string[];
  readonly pending: Promise<void>[];
  /** Open `ignoringScreenshotArtifacts` windows (only ever opened in WebKit). */
  screenshotWindows: number;
  /** The page clock's offset from the real one (./clock.ts), or null on the real clock (`E2E_NOW=real`). */
  clockOffsetMs: number | null;
}

/**
 * Firefox and WebKit render an Error argument as just "Error" in `text()`, so ask the page for each
 * Error's name and message (falls back to `text()` once the handle is gone, e.g. after navigation).
 */
async function describeConsoleError(message: ConsoleMessage): Promise<string> {
  const errors = await Promise.all(
    message
      .args()
      .map((arg) =>
        arg.evaluate((value) => (value instanceof Error ? `${value.name}: ${value.message}` : null)).catch(() => null),
      ),
  );
  const details = errors.filter((detail): detail is string => detail !== null && !message.text().includes(detail));
  return [message.text(), ...details].join(' | ');
}

const collectors = new WeakMap<BrowserContext, ContextCollectors>();

function collectorsOf(context: BrowserContext): ContextCollectors {
  const found = collectors.get(context);
  if (!found) throw new Error('e2e collectors missing: import `test` from tests/e2e/fixtures.ts');
  return found;
}

export const test = base.extend<E2eOptions & E2eFixtures>({
  unsupportedCss: [[], { option: true }],
  rootFontSize: [null, { option: true }],

  context: async ({ context, unsupportedCss, rootFontSize, browserName }, use, testInfo) => {
    const state: ContextCollectors = {
      browserName,
      cspViolations: [],
      consoleErrors: [],
      failedRequests: [],
      pending: [],
      screenshotWindows: 0,
      clockOffsetMs: E2E_CLOCK.startMs === null ? null : offsetTo(E2E_CLOCK.startMs),
    };
    collectors.set(context, state);
    // First, so even the CSP reporter's document starts on the pinned clock.
    if (state.clockOffsetMs !== null) await context.addInitScript(installPageClock, state.clockOffsetMs);
    await context.exposeBinding(CSP_BINDING, (_source, violation: ReportedCspViolation) => {
      if (state.screenshotWindows > 0 && isScreenshotCspArtifact(violation)) return;
      state.cspViolations.push(violation);
    });
    await context.addInitScript(installCspReporter, CSP_BINDING);
    if (unsupportedCss.length > 0) await context.addInitScript(forceCssUnsupported, [...unsupportedCss]);
    if (rootFontSize !== null) await context.addInitScript(applyRootFontSize, rootFontSize);
    context.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (isKnownEngineDiagnostic(browserName, text)) return;
      if (state.screenshotWindows > 0 && text === SCREENSHOT_CONSOLE_ARTIFACT) return;
      state.pending.push(
        describeConsoleError(message).then((described) => {
          state.consoleErrors.push(described);
        }),
      );
    });
    context.on('weberror', (webError) => {
      const error = webError.error();
      state.consoleErrors.push(`uncaught: ${error.stack ?? error.message}`);
    });
    context.on('requestfailed', (request) => {
      state.failedRequests.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'failed'}`);
    });
    context.on('response', (response) => {
      if (response.status() >= 500)
        state.failedRequests.push(`${response.request().method()} ${response.url()}: ${String(response.status())}`);
    });
    await use(context);
    // A failed test says what the browser saw: an app that fell to its error screen (a route's chunk that did not
    // load, a render that threw) shows only "ran into a problem" in the snapshot, never why.
    if (testInfo.status !== testInfo.expectedStatus) {
      await Promise.all(state.pending);
      const lines = [
        ...state.consoleErrors.map((line) => `console: ${line}`),
        ...state.failedRequests.map((line) => `request: ${line}`),
      ];
      if (lines.length > 0) {
        await testInfo.attach('browser-diagnostics', { body: lines.join('\n'), contentType: 'text/plain' });
      }
    }
  },

  cspViolations: [
    async ({ context }, use, testInfo) => {
      const state = collectorsOf(context);
      const { cspViolations } = state;
      const optOut = { reason: null as string | null };
      const settle = async (): Promise<void> => {
        await Promise.all(context.pages().map(settlePage));
      };
      const ignoringScreenshotArtifacts = async <T>(capture: () => Promise<T>): Promise<T> => {
        if (state.browserName !== 'webkit') return capture();
        state.screenshotWindows += 1;
        try {
          return await capture();
        } finally {
          // Reports arrive asynchronously: the capture's own must land while the window is still open.
          await Promise.all(context.pages().map(drainPage));
          state.screenshotWindows -= 1;
        }
      };
      await use({
        list: () => [...cspViolations],
        allowViolations: (reason) => {
          optOut.reason = reason;
          testInfo.annotations.push({ type: 'csp-violations-allowed', description: reason });
        },
        settle,
        ignoringScreenshotArtifacts,
      });
      if (optOut.reason === null) await settle();
      if (cspViolations.length > 0) {
        await testInfo.attach('csp-violations.json', {
          body: JSON.stringify(cspViolations, null, 2),
          contentType: 'application/json',
        });
      }
      if (optOut.reason !== null) return;
      // A test that already failed is not failed again for CSP: Playwright takes the only-on-failure
      // screenshot BEFORE fixture teardown, and in WebKit that screenshot provokes a violation of its own
      // (see `ignoringScreenshotArtifacts`) — a misleading second error. Nothing is hidden: the violations
      // stay attached, and the check runs again once the primary failure is fixed.
      const alreadyFailed = testInfo.status !== 'passed' && testInfo.status !== 'skipped';
      if (alreadyFailed) {
        if (cspViolations.length > 0) {
          testInfo.annotations.push({
            type: 'csp-violations-unchecked',
            description: `${String(cspViolations.length)} attached (csp-violations.json); checked once the test passes`,
          });
        }
        return;
      }
      expect(cspViolations, 'CSP violations (opt out with cspViolations.allowViolations(reason))').toEqual([]);
    },
    { auto: true },
  ],

  consoleErrors: async ({ context }, use) => {
    const { consoleErrors, pending } = collectorsOf(context);
    await use({
      list: async () => {
        await Promise.all(pending);
        return [...consoleErrors];
      },
    });
  },

  a11y: async ({ page }, use) => {
    await use({
      scan: (options) => scanA11y(page, options),
      expectNoViolations: async (options) => {
        await settleMotion(page);
        const violations = await scanA11y(page, options);
        expect(violations, `axe violations:\n${formatA11yViolations(violations)}`).toHaveLength(0);
      },
    });
  },

  dataUi: async ({ page }, use) => {
    const unstamped = (): Promise<string[]> => page.evaluate(findUnstampedElements, DEFAULT_DATA_UI_QUERY);
    await use({
      unstamped,
      expectAllStamped: async () => {
        expect(await unstamped(), 'button/[role=button]/svg outside message content without data-ui').toEqual([]);
      },
    });
  },

  scenario: async ({ page, baseURL }, use) => {
    const gotoUrl = (url: string): Promise<void> => navigateToApp(page, { url });
    const localhost = new URL(baseURL ?? 'http://127.0.0.1');
    localhost.hostname = 'localhost';
    await use({
      url: scenarioUrl,
      goto: (target, input, extraParams) => gotoUrl(scenarioUrl(target, input, extraParams)),
      gotoPath: async (path) => {
        if (!path.startsWith('/') || path.startsWith('//')) {
          throw new Error(`scenario.gotoPath takes a same-origin path starting with '/', got '${path}'`);
        }
        await gotoUrl(path);
      },
      reload: () => navigateToApp(page, 'reload'),
      gotoOnLocalhost: (target, input, extraParams) =>
        gotoUrl(new URL(scenarioUrl(target, input, extraParams), localhost).href),
    });
  },

  focus: async ({ page }, use) => {
    const sample = async <T>(flow: () => Promise<T>): Promise<{ result: T; report: FocusReport }> => {
      const sampler = await page.evaluateHandle(createFocusSampler);
      await sampler.evaluate((s) => {
        s.start();
      });
      try {
        const result = await flow();
        const report = await sampler
          .evaluate((s) => s.stop())
          .catch((error: unknown) => {
            // The handle dies with its document: a full page load is outside what one sampler can see.
            throw new Error(`focus sampling needs one document; the flow loaded a new page (${String(error)})`);
          });
        return { result, report };
      } finally {
        await sampler.dispose().catch(() => undefined);
      }
    };
    await use({
      sample,
      neverOnBody: async (flow) => {
        const { result, report } = await sample(flow);
        expect(report.onBody, formatFocusTrail(report)).toBe(0);
        return result;
      },
    });
  },

  clock: async ({ context }, use) => {
    const state = collectorsOf(context);
    const now = (): number => Date.now() + (state.clockOffsetMs ?? 0);
    await use({
      now,
      timezoneId: E2E_CLOCK.timezoneId,
      pin: async (atMs) => {
        const offset = offsetTo(atMs);
        state.clockOffsetMs = offset;
        await context.addInitScript(installPageClock, offset);
        await Promise.all(
          context
            .pages()
            .filter((page) => /^https?:/.test(page.url()))
            .map((page) => page.evaluate(installPageClock, offset)),
        );
      },
      atHour: (hour) => atHourOfDay(now(), hour, E2E_CLOCK.timezoneId),
    });
  },

  shortcuts: async ({ page }, use) => {
    const modKey = async (): Promise<ModKeyName> => {
      const resolved =
        (await page.evaluate(registeredModKey)) ?? detectPlatform(await page.evaluate(readPlatformProbe)).modKey;
      return resolved === 'meta' ? 'Meta' : 'Control';
    };
    const resolve = async (chord: string): Promise<string> => {
      if (!/(^|\+)Mod(\+|$)/.test(chord)) return chord;
      const mod = await modKey();
      return chord
        .split('+')
        .map((key) => (key === 'Mod' ? mod : key))
        .join('+');
    };
    await use({
      modKey,
      resolve,
      press: async (chord) => {
        await page.keyboard.press(await resolve(chord));
      },
    });
  },
});
