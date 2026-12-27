/**
 * Lab measurement for `pnpm check:vitals`: one cold load of a route (or one tab switch) in a fresh Chromium context,
 * with the CPU and the network shaped by CDP (config/budgets.ts VITALS_LAB). Chromium only (CDP, longtask entries).
 *
 * The page side is ONE self-contained init script (`installCollector`, serialized by Playwright, so it may not
 * close over anything), installed before the app's first script: PerformanceObservers for paint, LCP, layout
 * shifts and long tasks, all `buffered`. Long tasks feed Total Blocking Time: the part of each task over 50 ms,
 * from First Contentful Paint until the page is idle (no request for 500 ms, then no loading state left).
 */
import type { Browser, Page } from '@playwright/test';
import { VITALS_LAB } from '../../config/budgets.ts';
import { quantile } from './stats.ts';

export interface LoadSample {
  readonly lcpMs: number;
  readonly fcpMs: number;
  readonly tbtMs: number;
  readonly cls: number;
  /** Responses received (the document, scripts, styles, fonts, images, workers). */
  readonly requests: number;
  /** Bytes on the wire: response bodies (as encoded) and headers. */
  readonly bytes: number;
}

export interface SwitchSample {
  /** From the click to the destination's populated region in the DOM. */
  readonly ms: number;
  /** The destination page showed its route fallback (the lazy chunk was not there yet). */
  readonly sawRouteFallback: boolean;
  /** The destination's region was ever in the loading state (its primary query was not cached). */
  readonly sawLoading: boolean;
  /** Requests made after the cold load settled, until the destination was populated. */
  readonly requests: number;
}

interface CollectorState {
  fcp: number;
  lcp: number;
  cls: number;
  longTasks: { start: number; duration: number }[];
}

declare global {
  interface Window {
    __vitalsLab?: CollectorState;
    __vitalsSwitch?: Promise<Omit<SwitchSample, 'requests'>>;
  }
}

/** The init script: runs in the page before any of its scripts. Self-contained (serialized). */
function installCollector(): void {
  const state: CollectorState = { fcp: 0, lcp: 0, cls: 0, longTasks: [] };
  window.__vitalsLab = state;
  const observe = (type: string, onEntry: (entry: PerformanceEntry) => void): void => {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) onEntry(entry);
    }).observe({ type, buffered: true });
  };
  observe('paint', (entry) => {
    if (entry.name === 'first-contentful-paint') state.fcp = entry.startTime;
  });
  observe('largest-contentful-paint', (entry) => {
    state.lcp = entry.startTime;
  });
  // CLS: shifts not caused by input, grouped in session windows (gaps under 1 s, at most 5 s); the largest counts.
  let session = 0;
  let sessionStart = 0;
  let previous = 0;
  observe('layout-shift', (entry) => {
    const shift = entry as PerformanceEntry & { readonly value: number; readonly hadRecentInput: boolean };
    if (shift.hadRecentInput) return;
    if (session === 0 || shift.startTime - previous > 1000 || shift.startTime - sessionStart > 5000) {
      session = 0;
      sessionStart = shift.startTime;
    }
    session += shift.value;
    previous = shift.startTime;
    state.cls = Math.max(state.cls, session);
  });
  observe('longtask', (entry) => {
    state.longTasks.push({ start: entry.startTime, duration: entry.duration });
  });
}

/** A context with the lab's CPU and network shaping and the collector installed; counts responses and bytes. */
export async function labContext(browser: Browser, baseURL: string, { idlePrefetch = true } = {}) {
  const context = await browser.newContext({ baseURL, viewport: { ...VITALS_LAB.viewport } });
  await context.addInitScript(installCollector);
  // The app skips its idle prefetch on 2G (src/app/prefetch/idle.ts): only the page's own requests remain. The
  // network shaping below is unchanged; only what the page reads from navigator.connection is.
  if (!idlePrefetch) {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'connection', { configurable: true, value: { effectiveType: '2g' } });
    });
  }
  const traffic = { requests: 0, bytes: 0, pending: [] as Promise<void>[] };
  context.on('requestfinished', (request) => {
    traffic.requests += 1;
    traffic.pending.push(
      request.sizes().then(
        (sizes) => {
          traffic.bytes += sizes.responseBodySize + sizes.responseHeadersSize;
        },
        () => undefined,
      ),
    );
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: VITALS_LAB.cpuThrottle });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: VITALS_LAB.network.latencyMs,
    downloadThroughput: (VITALS_LAB.network.downloadKbps * 1000) / 8,
    uploadThroughput: (VITALS_LAB.network.uploadKbps * 1000) / 8,
  });
  const settledTraffic = async (): Promise<{ requests: number; bytes: number }> => {
    await Promise.all(traffic.pending);
    return { requests: traffic.requests, bytes: traffic.bytes };
  };
  return { context, page, settledTraffic };
}

/** Waits until the page is idle: no request for 500 ms, and no region or route still loading. */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(
    () => document.querySelector('main [data-state="loading"], main [role="progressbar"]') === null,
  );
}

/** One cold load of `path`: Web Vitals, requests and bytes. */
export async function coldLoad(
  browser: Browser,
  baseURL: string,
  path: string,
  options: { readonly idlePrefetch?: boolean } = {},
): Promise<LoadSample> {
  const { context, page, settledTraffic } = await labContext(browser, baseURL, options);
  try {
    await page.goto(path, { waitUntil: 'load' });
    await settle(page);
    const state = await page.evaluate(() => window.__vitalsLab);
    if (state === undefined) throw new Error('vitals collector missing');
    const tbtMs = state.longTasks
      .filter((task) => task.start + task.duration > state.fcp)
      .reduce((sum, task) => {
        const start = Math.max(task.start, state.fcp);
        return sum + Math.max(0, task.start + task.duration - start - 50);
      }, 0);
    const traffic = await settledTraffic();
    return { lcpMs: state.lcp, fcpMs: state.fcp, tbtMs, cls: state.cls, ...traffic };
  } finally {
    await context.close();
  }
}

export interface SwitchOptions {
  /** Hover the destination's nav item this long before clicking (0: click straight away). */
  readonly hoverMs: number;
  /** The destination's nav link name and page heading. */
  readonly title: string;
}

/**
 * Loads `from`, waits until idle, then follows the primary-nav link named `title` and times the click until the
 * destination page (its h1 is `title`) shows a populated region.
 */
export async function tabSwitch(
  browser: Browser,
  baseURL: string,
  from: string,
  { hoverMs, title }: SwitchOptions,
): Promise<SwitchSample> {
  const { context, page, settledTraffic } = await labContext(browser, baseURL);
  try {
    await page.goto(from, { waitUntil: 'load' });
    await settle(page);
    const before = (await settledTraffic()).requests;
    const link = page.getByRole('navigation').getByRole('link', { name: title, exact: true });
    // Installed (awaited) before any gesture, so the click cannot come first.
    await page.evaluate(watchSwitch, title);
    if (hoverMs > 0) {
      await link.hover();
      // The scenario: the pointer rests on the item this long before the click.
      await page.waitForTimeout(hoverMs);
    }
    await link.click();
    const result = await page.evaluate(() => {
      const pending = window.__vitalsSwitch;
      if (pending === undefined) throw new Error('switch watcher missing');
      return pending;
    });
    const after = (await settledTraffic()).requests;
    return { ...result, requests: after - before };
  } finally {
    await context.close();
  }
}

/**
 * In the page: `window.__vitalsSwitch` resolves once the page titled `title` shows a populated region, timed from
 * the next click.
 */
function watchSwitch(title: string): void {
  window.__vitalsSwitch = new Promise((resolve) => {
    let clickedAt = -1;
    let sawRouteFallback = false;
    let sawLoading = false;
    const check = (): void => {
      if (clickedAt < 0) return;
      const main = document.querySelector('main');
      if (main === null) return;
      if (main.querySelector('[role="status"], [role="progressbar"]') !== null && main.querySelector('h1') === null) {
        sawRouteFallback = true;
      }
      if (main.querySelector('h1')?.textContent !== title) return;
      const states = [...main.querySelectorAll('[role="region"][data-state]')].map((region) =>
        region.getAttribute('data-state'),
      );
      if (states.includes('loading')) sawLoading = true;
      if (states.length > 0 && states.every((state) => state === 'success' || state === 'empty')) {
        observer.disconnect();
        resolve({ ms: performance.now() - clickedAt, sawRouteFallback, sawLoading });
      }
    };
    const observer = new MutationObserver(check);
    document.addEventListener(
      'click',
      () => {
        clickedAt = performance.now();
        observer.observe(document.body, { subtree: true, childList: true, attributes: true });
        check();
      },
      { capture: true, once: true },
    );
  });
}

/**
 * In the page: a fixed piece of main-thread work like a page load's (script: objects, strings, JSON; then DOM and
 * layout: build a list, read its height, remove it), timed. The same work every time, so its duration says how much
 * CPU the browser is getting, whatever else the machine is doing.
 */
function probeWork(): number {
  const began = performance.now();
  const rows: { id: number; label: string }[] = [];
  let sum = 0;
  for (let index = 0; index < 60_000; index++) {
    const row = { id: index, label: `row ${String(index)}` };
    rows.push(row);
    sum += row.label.length % 7;
  }
  const parsed = JSON.parse(JSON.stringify(rows.slice(0, 8_000))) as { id: number }[];
  sum += parsed.length;
  const list = document.createElement('ul');
  for (const row of rows.slice(0, 1_500)) {
    const item = document.createElement('li');
    item.textContent = row.label;
    list.append(item);
  }
  document.body.append(list);
  sum += list.getBoundingClientRect().height;
  list.remove();
  return sum < 0 ? -1 : performance.now() - began;
}

/**
 * How long the fixed probe (probeWork) takes in the lab's throttled Chromium, the `q` quantile of `runs` (default the
 * median): compared with VITALS_LAB.calibration.probeMs (the quiet workstation's median), it says how much slower
 * this machine is right now. The Tier-B perf tests read a higher quantile (scripts/lib/load.ts PERF_LOAD).
 */
export async function cpuProbe(browser: Browser, runs = 7, q = 0.5): Promise<number> {
  const context = await browser.newContext({ viewport: { ...VITALS_LAB.viewport } });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: VITALS_LAB.cpuThrottle });
    await page.setContent('<!doctype html><title>probe</title><body></body>');
    // One run to warm the JIT, then the measured ones.
    await page.evaluate(probeWork);
    const times: number[] = [];
    for (let run = 0; run < runs; run++) times.push(await page.evaluate(probeWork));
    return quantile(times, q);
  } finally {
    await context.close();
  }
}
