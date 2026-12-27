/**
 * Chromium-only DevTools Protocol helpers for Tier-B perf specs. Firefox/WebKit have no CDP: specs must
 * `test.skip(browserName !== 'chromium', '<reason>')` explicitly (never a silent pass); every helper
 * here throws on other engines so a missing skip fails loudly.
 *
 * Hidden-window specs: `Page.setWebLifecycleState` is exposed but does NOT suspend a visible page under
 * Playwright 1.63 / Chromium 153 (checked 2026-10 in headless shell, new headless and headed under Xvfb:
 * visibilityState stays 'visible', rAF and timers keep running). Use ./visibility.ts to emulate a hidden
 * page in every engine, assert suspension with ./rafSampler.ts (frames === 0), and keep the native WDIO
 * minimize-during-stream case as the authoritative check.
 */
import type { CDPSession, Page } from '@playwright/test';

/** Metrics diffed by default (CDP `Performance.getMetrics` names). */
export const DEFAULT_PERF_METRICS = [
  'ScriptDuration',
  'LayoutDuration',
  'RecalcStyleDuration',
  'TaskDuration',
  'LayoutCount',
  'RecalcStyleCount',
  'JSHeapUsedSize',
  'Nodes',
] as const;

export type PerfMetrics = Readonly<Record<string, number>>;

export type WebLifecycleState = 'frozen' | 'active';

export interface ChromiumCdp {
  readonly session: CDPSession;
  /** `Emulation.setCPUThrottlingRate` (1 = off, 4 = the plan's Tier-B setting). */
  setCpuThrottling(rate: number): Promise<void>;
  /** Raw `Performance.getMetrics` snapshot; `*Duration` values converted from seconds to milliseconds. */
  metrics(): Promise<PerfMetrics>;
  /**
   * Runs `step` and returns the metric deltas it caused (after − before) for `names`.
   * Durations are in ms; counts and sizes are plain differences. `ScriptDuration` only counts script
   * the PAGE schedules (events, timers, rAF, worker messages) — code run directly by `page.evaluate`
   * shows up in `TaskDuration` only — so drive scenarios through real input/timers, not evaluate loops.
   */
  measure(step: () => Promise<void>, names?: readonly string[]): Promise<PerfMetrics>;
  /**
   * Raw `Page.setWebLifecycleState`. Only freezes pages the browser already considers hidden — see the
   * module note: verify the effect (rafSampler) instead of assuming it.
   */
  setLifecycleState(state: WebLifecycleState): Promise<void>;
  detach(): Promise<void>;
}

export function isChromium(page: Page): boolean {
  return page.context().browser()?.browserType().name() === 'chromium';
}

function assertChromium(page: Page): void {
  if (!isChromium(page)) {
    const engine = page.context().browser()?.browserType().name() ?? 'unknown';
    throw new Error(`CDP helpers need Chromium (got ${engine}); skip this spec on other engines explicitly`);
  }
}

/** Seconds → ms for CDP duration metrics; everything else unchanged. */
function normalizeMetrics(metrics: readonly { name: string; value: number }[]): PerfMetrics {
  const result: Record<string, number> = {};
  for (const { name, value } of metrics) result[name] = name.endsWith('Duration') ? value * 1000 : value;
  return result;
}

export function diffMetrics(
  before: PerfMetrics,
  after: PerfMetrics,
  names: readonly string[] = DEFAULT_PERF_METRICS,
): PerfMetrics {
  const result: Record<string, number> = {};
  for (const name of names) result[name] = (after[name] ?? 0) - (before[name] ?? 0);
  return result;
}

export async function openCdp(page: Page): Promise<ChromiumCdp> {
  assertChromium(page);
  const session = await page.context().newCDPSession(page);
  let performanceEnabled = false;

  const metrics = async (): Promise<PerfMetrics> => {
    if (!performanceEnabled) {
      await session.send('Performance.enable');
      performanceEnabled = true;
    }
    const { metrics: raw } = await session.send('Performance.getMetrics');
    return normalizeMetrics(raw);
  };

  return {
    session,
    async setCpuThrottling(rate) {
      await session.send('Emulation.setCPUThrottlingRate', { rate });
    },
    metrics,
    async measure(step, names = DEFAULT_PERF_METRICS) {
      const before = await metrics();
      await step();
      return diffMetrics(before, await metrics(), names);
    },
    async setLifecycleState(state) {
      await session.send('Page.setWebLifecycleState', { state });
    },
    async detach() {
      await session.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => undefined);
      await session.detach().catch(() => undefined);
    },
  };
}

/** Throttles the CPU for the duration of `fn` and always restores it (even when `fn` throws). */
export async function withCpuThrottling<T>(page: Page, rate: number, fn: (cdp: ChromiumCdp) => Promise<T>): Promise<T> {
  const cdp = await openCdp(page);
  try {
    await cdp.setCpuThrottling(rate);
    return await fn(cdp);
  } finally {
    await cdp.detach();
  }
}
