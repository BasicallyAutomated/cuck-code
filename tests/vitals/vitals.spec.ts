/**
 * `pnpm check:vitals`: lab Web Vitals of the production web build (dist/web, served by `vite preview --mode web`
 * with its real headers) against config/budgets.ts VITALS_BUDGETS. Each budgeted route loads VITALS_LAB.runs
 * times from a cold cache with 4× CPU throttling and a shaped network (./collect.ts); the MEDIAN of LCP, TBT and
 * CLS must stay within the route's budget. A tab switch (from the default route to the first other tab) is timed
 * with and without a 200 ms hover first, for the record (docs/architecture/performance.md › Startup and navigation
 * performance).
 *
 * Load: the budgets were measured on a quiet workstation. Before and after each route's runs a fixed probe of
 * main-thread work runs in the same throttled Chromium (./collect.ts `cpuProbe`); its time against the quiet
 * reference (VITALS_LAB.calibration) is how much slower this machine is right now, and the timing budgets (LCP, TBT)
 * are multiplied by that factor, never below 1 and never above `calibration.maxScale`. The factor is printed with
 * every result. CLS does not depend on the CPU and is never scaled. CI's hosted runners calibrate the same way.
 * VITALS_BUDGET_SCALE=<n> (≥ 1) replaces the calibration with a fixed factor: an emergency override (in CI, the
 * repository variable of the same name), never the normal way to pass.
 *
 * Every number lands in the report as an annotation and in `vitals.json` beside the test results.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { VITALS_BUDGETS, VITALS_LAB } from '../../config/budgets.ts';
import { DEFAULT_FEATURE, FEATURES } from '../../config/features.ts';
import { paths, pickDefaultRoute, type RouteId } from '../../src/app/route-paths.ts';
import { en } from '../../src/copy/en/index.ts';
import { coldLoad, cpuProbe, tabSwitch, type LoadSample, type SwitchSample } from './collect.ts';
import { budgetScale, fixedBudgetScale, median } from './stats.ts';

const results: Record<string, unknown> = {};

/** A fixed factor for the timing budgets instead of the calibration: the emergency override (./stats.ts). */
const fixedScale = fixedBudgetScale(process.env['VITALS_BUDGET_SCALE']);

test.afterAll(() => {
  const { outputDir } = test.info().project;
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(path.join(outputDir, 'vitals.json'), `${JSON.stringify(results, null, 2)}\n`);
});

const round = (value: number, digits = 0): number => Number(value.toFixed(digits));

function summarize(samples: readonly LoadSample[]) {
  return {
    lcpMs: round(median(samples.map((sample) => sample.lcpMs))),
    fcpMs: round(median(samples.map((sample) => sample.fcpMs))),
    tbtMs: round(median(samples.map((sample) => sample.tbtMs))),
    cls: round(median(samples.map((sample) => sample.cls)), 3),
    requests: median(samples.map((sample) => sample.requests)),
    kB: round(median(samples.map((sample) => sample.bytes)) / 1000, 1),
  };
}

const ENABLED: readonly string[] = FEATURES;
/** Where `/` lands, and the tab a switch goes to: the first other enabled feature (both from config/features.ts). */
const HOME: RouteId = pickDefaultRoute([...FEATURES], DEFAULT_FEATURE);
const SWITCH_TO: RouteId | undefined = FEATURES.find((id) => id !== HOME);

for (const [id, budget] of Object.entries(VITALS_BUDGETS)) {
  test(`cold load of ${id} stays within its budget`, async ({ browser, baseURL }) => {
    test.skip(!ENABLED.includes(id), `${id} is not in config/features.ts: delete its line in VITALS_BUDGETS`);
    const before = fixedScale === null ? await cpuProbe(browser) : 0;
    const samples: LoadSample[] = [];
    for (let run = 0; run < VITALS_LAB.runs; run++) {
      samples.push(await coldLoad(browser, baseURL ?? '', paths.route(id as RouteId)));
    }
    const probeMs = fixedScale === null ? round((before + (await cpuProbe(browser))) / 2) : null;
    const { probeMs: referenceMs, maxScale } = VITALS_LAB.calibration;
    const scale = fixedScale ?? round(budgetScale(probeMs ?? 0, referenceMs, maxScale), 2);
    const how =
      probeMs === null
        ? `timings × ${String(scale)} (VITALS_BUDGET_SCALE)`
        : `timings × ${String(scale)}: CPU probe ${String(probeMs)} ms vs ${String(referenceMs)} ms quiet, cap ${String(maxScale)}`;
    // One more load with the idle prefetch held back: what the page itself needs (requests, bytes).
    const own = await coldLoad(browser, baseURL ?? '', paths.route(id as RouteId), { idlePrefetch: false });
    const summary = {
      ...summarize(samples),
      pageRequests: own.requests,
      pageKB: round(own.bytes / 1000, 1),
      budgetScale: scale,
      probeMs,
    };
    results[id] = { median: summary, runs: samples, page: own };
    test.info().annotations.push({ type: 'vitals', description: `${id}: ${JSON.stringify(summary)}` });
    process.stdout.write(`vitals ${id}: ${JSON.stringify(summary)} (budget ${JSON.stringify(budget)}; ${how})\n`);
    expect.soft(summary.lcpMs, 'LCP (ms)').toBeLessThanOrEqual(budget.lcpMs * scale);
    expect.soft(summary.tbtMs, 'TBT (ms)').toBeLessThanOrEqual(budget.tbtMs * scale);
    expect.soft(summary.cls, 'CLS').toBeLessThanOrEqual(budget.cls);
  });
}

test('tab switch, with and without hovering first', async ({ browser, baseURL }) => {
  test.skip(SWITCH_TO === undefined, 'needs a second tab');
  if (SWITCH_TO === undefined) return;
  const title = en.shell.routes[SWITCH_TO];
  const variants: Record<string, SwitchSample[]> = { click: [], hover200: [] };
  for (let run = 0; run < VITALS_LAB.runs; run++) {
    variants['click']?.push(await tabSwitch(browser, baseURL ?? '', paths.route(HOME), { hoverMs: 0, title }));
    variants['hover200']?.push(await tabSwitch(browser, baseURL ?? '', paths.route(HOME), { hoverMs: 200, title }));
  }
  const summary = Object.fromEntries(
    Object.entries(variants).map(([name, samples]) => [
      name,
      {
        ms: round(median(samples.map((sample) => sample.ms))),
        routeFallback: samples.filter((sample) => sample.sawRouteFallback).length,
        loading: samples.filter((sample) => sample.sawLoading).length,
        requests: median(samples.map((sample) => sample.requests)),
      },
    ]),
  );
  results['tabSwitch'] = { median: summary, runs: variants };
  test.info().annotations.push({ type: 'vitals', description: `tab switch: ${JSON.stringify(summary)}` });
  process.stdout.write(`vitals tab switch ${HOME} → ${SWITCH_TO}: ${JSON.stringify(summary)}\n`);
});
