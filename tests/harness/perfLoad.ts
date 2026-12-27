/**
 * Load-aware Tier-B measurements (tests/e2e/chat/perf.spec.ts). The policy and its numbers live in
 * scripts/lib/load.ts (`PERF_LOAD`, `calibratePerf`, `judgePerf`), next to the worker caps `pnpm verify` uses; this
 * file runs it in Playwright: probe the CPU (tests/vitals/collect.ts `cpuProbe`, the probe and quiet reference
 * `check:vitals` calibrates with), measure at the calibrated throttle, probe again, and repeat a measurement the load
 * invalidated. Budgets are never touched: the caller asserts them on the judged result.
 *
 * PERF_LOAD_CALIBRATION=off skips the probes: every measurement runs at the target throttle and counts (a quiet
 * machine, or to read raw numbers). The run says so.
 */
import { test, type Page } from '@playwright/test';
import { VITALS_LAB } from '../../config/budgets.ts';
import {
  calibratePerf,
  judgePerf,
  machineLoad,
  PERF_LOAD,
  perfProbeQuantile,
  type PerfCalibration,
} from '../../scripts/lib/load.ts';
import { cpuProbe } from '../vitals/collect.ts';

const CALIBRATION = process.env['PERF_LOAD_CALIBRATION'] ?? 'on';
if (CALIBRATION !== 'on' && CALIBRATION !== 'off') {
  throw new Error(`PERF_LOAD_CALIBRATION must be 'on' or 'off', got '${CALIBRATION}'`);
}

/** How long a test with `measurement` ms per attempt may take: every attempt, its waits and probes. */
export function perfTimeout(measurementMs: number): number {
  return PERF_LOAD.attempts * (measurementMs + PERF_LOAD.retryWaitMs + 30_000);
}

async function calibrate(page: Page): Promise<PerfCalibration> {
  const browser = page.context().browser();
  if (!browser) throw new Error('perfLoad: the page has no browser to probe the CPU in');
  const machine = machineLoad();
  const quantile = perfProbeQuantile(machine);
  return calibratePerf(
    {
      probeMs: await cpuProbe(browser, PERF_LOAD.probeRuns, quantile),
      referenceMs: VITALS_LAB.calibration.probeMs,
      quantile,
    },
    machine,
  );
}

function say(label: string, line: string): void {
  console.log(`${line} [${label}]`);
  test.info().annotations.push({ type: 'perf load', description: `${label}: ${line}` });
}

/**
 * Runs `measure(rate)` — which must do its own setup (open the page it measures), apply `rate` as its CDP CPU
 * throttle and return its numbers — then `assess(result)`, which asserts the budgets (throws on a miss), until one
 * measurement can be judged. A judged miss fails the test with the budget's own message; a test none of whose
 * measurements could be judged in PERF_LOAD.attempts tries fails with every reason and the last miss. Never an
 * unjudged pass.
 */
export async function measureUnderLoad<T>(
  page: Page,
  label: string,
  measure: (rate: number) => Promise<T>,
  assess: (result: T) => void,
): Promise<void> {
  if (CALIBRATION === 'off') {
    say(label, `perf: PERF_LOAD_CALIBRATION=off: throttle ${String(PERF_LOAD.targetRate)}×, no load probes`);
    assess(await measure(PERF_LOAD.targetRate));
    return;
  }
  const reasons: string[] = [];
  let lastMiss: Error | null = null;
  for (let attempt = 1; attempt <= PERF_LOAD.attempts; attempt++) {
    if (attempt > 1) await page.waitForTimeout(PERF_LOAD.retryWaitMs);
    const loadBefore = machineLoad();
    const before = await calibrate(page);
    say(label, `${before.notice} (attempt ${String(attempt)} of ${String(PERF_LOAD.attempts)})`);
    if (before.rate === null) {
      reasons.push(before.notice);
      continue;
    }
    const result = await measure(before.rate);
    const after = await calibrate(page);
    let miss: Error | null = null;
    try {
      assess(result);
    } catch (error) {
      miss = error instanceof Error ? error : new Error(String(error));
    }
    const verdict = judgePerf({
      before,
      after,
      missed: miss !== null,
      load: Math.max(loadBefore.load, machineLoad().load),
      cores: loadBefore.cores,
    });
    if (verdict.judged) {
      if (miss !== null) throw miss;
      return;
    }
    if (miss !== null) lastMiss = miss;
    say(label, verdict.notice ?? 'perf: not judged');
    reasons.push(verdict.notice ?? 'not judged');
  }
  const last = lastMiss === null ? '' : ` Last miss: ${lastMiss.message}`;
  throw new Error(
    `perf: ${label} was never judged in ${String(PERF_LOAD.attempts)} attempts: ${reasons.join('; ')}. Re-run on a ` +
      `quieter machine, or with PERF_LOAD_CALIBRATION=off to read the raw numbers. The budgets were not relaxed.` +
      last,
  );
}
