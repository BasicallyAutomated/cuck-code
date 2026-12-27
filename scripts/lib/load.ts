/**
 * Load-aware gates: how many test workers (or parallel copies) a gate runs when the machine is already busy (other
 * agents, other lanes). Their defaults assume an idle machine; on a busy one they oversubscribe the CPU and tests
 * time out. One rule for all of them: below BUSY_SHARE of the cores (the 1-minute load average) nothing changes;
 * above it, a count gets its share of what the other load leaves idle (cores − load), never below its floor and
 * never above its default, and the gate prints one line saying so. An explicit count (its env variable) or CI wins.
 * Budgets are never touched here: `check:vitals` calibrates its own (tests/vitals).
 *
 * Used by `pnpm verify` (scripts/verify.ts: Playwright and vitest workers) and `pnpm check:generators` (removal
 * copies at a time, vitest workers). The Tier-B perf tests (`pnpm test:perf`) take their load policy from here too
 * (`calibratePerf`, `judgePerf`): they keep the simulated device constant instead of the worker count.
 */
import os from 'node:os';

/** Busy share of the cores (1-minute load average ÷ cores) from which a default is capped. */
export const BUSY_SHARE = 0.4;
/** Never fewer Playwright workers than this: one worker would make the e2e run take most of an hour. */
export const MIN_WORKERS = 2;
/** Never fewer vitest workers than this: the unit suite has ~290 files. */
export const MIN_VITEST_WORKERS = 4;

export interface LoadInput {
  /** os.loadavg()[0]. */
  readonly load: number;
  /** os.availableParallelism(). */
  readonly cores: number;
  /** The count the caller asked for (its env variable; '' or undefined when unset). */
  readonly requested?: string | undefined;
  readonly ci?: boolean;
  /** Who prints the notice (`verify`, `check:generators`). */
  readonly gate?: string;
}

export interface WorkerPlan {
  /** The count to use, or null to leave the tool's own choice (or the caller's). */
  readonly workers: number | null;
  /** The one line to print, or null when nothing changes. */
  readonly notice: string | null;
}

/** The machine right now. */
export function machineLoad(): Pick<LoadInput, 'load' | 'cores' | 'ci'> {
  return { load: os.loadavg()[0] ?? 0, cores: os.availableParallelism(), ci: Boolean(process.env['CI']) };
}

/**
 * The capped count for the current load, or null when nothing changes: `perUnit` cores of what the other load leaves
 * idle per unit (a worker, a copy), at least `min` and less than `fallback` (the tool's default).
 */
export function capForLoad(
  { load, cores }: Pick<LoadInput, 'load' | 'cores'>,
  { fallback, min, perUnit }: { readonly fallback: number; readonly min: number; readonly perUnit: number },
): number | null {
  if (cores <= 0 || load / cores < BUSY_SHARE) return null;
  const capped = Math.min(fallback, Math.max(min, Math.floor(Math.max(0, cores - load) / perUnit)));
  return capped >= fallback ? null : capped;
}

const busyLine = (gate: string, load: number, cores: number): string =>
  `${gate}: the machine is busy (load ${load.toFixed(1)} on ${String(cores)} cores, ` +
  `${String(Math.round((load / cores) * 100))}%)`;

/**
 * Playwright's worker count (PW_WORKERS): its default is half the cores; when busy, half of the idle cores, at least
 * MIN_WORKERS. An explicit PW_WORKERS or CI wins.
 */
export function planWorkers({ load, cores, requested, ci = false, gate = 'verify' }: LoadInput): WorkerPlan {
  if (ci || (requested !== undefined && requested !== '')) return { workers: null, notice: null };
  const fallback = Math.max(1, Math.floor(cores / 2));
  const workers = capForLoad({ load, cores }, { fallback, min: MIN_WORKERS, perUnit: 2 });
  if (workers === null) return { workers: null, notice: null };
  return {
    workers,
    notice:
      `${busyLine(gate, load, cores)}: Playwright runs ${String(workers)} workers instead of ${String(fallback)}, ` +
      `so tests are not starved into timeouts. Budgets are unchanged. Override: PW_WORKERS=<n> pnpm ${gate}`,
  };
}

/**
 * Vitest's `--maxWorkers` (VITEST_MAX_WORKERS): its default is all cores but one; when busy, the idle cores, at least
 * MIN_VITEST_WORKERS. Under a load spike, CPU-bound unit tests (the markdown stream properties) otherwise time out.
 * An explicit VITEST_MAX_WORKERS wins (and is passed on); CI is left alone.
 */
export function planVitestWorkers({ load, cores, requested, ci = false, gate = 'verify' }: LoadInput): WorkerPlan {
  if (ci) return { workers: null, notice: null };
  if (requested !== undefined && requested !== '') return { workers: Number(requested), notice: null };
  const fallback = Math.max(1, cores - 1);
  const workers = capForLoad({ load, cores }, { fallback, min: MIN_VITEST_WORKERS, perUnit: 1 });
  if (workers === null) return { workers: null, notice: null };
  return {
    workers,
    notice:
      `${busyLine(gate, load, cores)}: vitest runs ${String(workers)} workers instead of ${String(fallback)}. ` +
      `Override: VITEST_MAX_WORKERS=<n> pnpm ${gate}`,
  };
}

/**
 * How many of `copies` independent jobs, each running `coresEach` processes at once (check:generators: a copy of the
 * tree with its static gates in parallel), run at the same time: all of them on a quiet machine; when busy, as many
 * as the idle cores hold, at least one. An explicit count (`requested`, from GEN_COPIES) wins; CI is left alone.
 */
export function planCopies(
  { load, cores, requested, ci = false, gate = 'check:generators' }: LoadInput,
  copies: number,
  coresEach: number,
): WorkerPlan {
  if (ci) return { workers: null, notice: null };
  if (requested !== undefined && requested !== '') return { workers: Math.max(1, Number(requested)), notice: null };
  const workers = capForLoad({ load, cores }, { fallback: copies, min: 1, perUnit: coresEach });
  if (workers === null) return { workers: null, notice: null };
  return {
    workers,
    notice:
      `${busyLine(gate, load, cores)}: ${String(workers)} of its ${String(copies)} copies run at a time, so its ` +
      `gates are not starved into timeouts. Override: GEN_COPIES=<n> pnpm ${gate}`,
  };
}

/** Runs `tasks` with at most `limit` at once; the results in the order of `tasks`. */
export async function pool<T>(tasks: readonly (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      const task = tasks[index];
      if (task) results[index] = await task();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, worker));
  return results;
}

// ── Tier-B perf (tests/e2e/chat/perf.spec.ts) ────────────────────────────────────────────────────────────────────
// Its budgets (no long animation frame, a prepend guard, script per frame) are absolute times on a device simulated
// by CDP CPU throttling: PERF_LOAD.targetRate × slower than the quiet workstation. Other work on the machine hurts
// them two ways: it slows the CPU on average (the same throttle then simulates a slower device), and it delays the
// renderer and the throttler's own timers, which shows up as single long frames even when the average holds
// (measured 2026-10-16: 22 busy cores of 48 left the probe at ×1.0–1.07, yet raw runs failed the frame-time and
// fence tests). The policy:
//  - before each measurement a fixed CPU probe (tests/vitals/collect.ts `cpuProbe`, the one check:vitals uses, at
//    the same 4× throttle) says how much slower the machine is than on the quiet reference: the slowdown. On a quiet
//    machine it reads the median of its runs, like the reference; on a busy one (load from BUSY_SHARE of the cores)
//    the `busyProbeQuantile`: the budgets are about single frames, and with SMT the renderer runs at the speed of
//    the slow runs whenever it shares a core with other work (measured: lone 52–56 ms frames at a median ×1.0);
//  - the throttle is lowered by that factor (targetRate ÷ slowdown, never below 1), so the simulated device stays
//    the one the budgets were set on — the budgets themselves never move;
//  - a slowdown the throttle cannot absorb (over `maxSlowdown`) is a saturated machine: nothing is measured;
//  - the probe runs again afterwards. A PASS counts unless the throttle had been lowered and the load then went
//    away (by more than `drift`): that ran on a faster device than the budgets'. A pass on a machine that got busier
//    ran on a slower one, so it stands;
//  - a MISS counts only on a quiet machine (load under BUSY_SHARE of the cores, both probes within `quietSlowdown`,
//    the load steady within `drift`); a miss on a busy one may be the machine's jitter, so it is not judged;
//  - an unjudged measurement is repeated after `retryWaitMs`, at most `attempts` times in all. A test none of whose
//    measurements could be judged FAILS with every reason and the last miss: it never passes unjudged.
// Every decision is printed in one line. PERF_LOAD_CALIBRATION=off measures at targetRate without probes and judges
// everything (a quiet machine, or to see the raw numbers); it is printed too.

export const PERF_LOAD = {
  /** The CPU throttle the Tier-B budgets were set at, on the quiet reference machine. */
  targetRate: 4,
  /** Above this slowdown the machine is saturated: the throttle cannot be lowered enough, nothing is judged. */
  maxSlowdown: 3,
  /** The load may change by this factor between the probes around a measurement for it to count. */
  drift: 1.25,
  /** Probe runs per calibration, and which of them a busy machine's calibration reads (0.5 = the median). */
  probeRuns: 15,
  busyProbeQuantile: 0.9,
  /** A machine whose probes stay within this slowdown (and whose load is under BUSY_SHARE) is quiet. */
  quietSlowdown: 1.1,
  /** Measurements per test, the first included. */
  attempts: 3,
  /** Wait before an unjudged measurement is repeated (lets a burst of other work pass). */
  retryWaitMs: 20_000,
} as const;

export interface PerfCalibration {
  /** Probe time ÷ quiet reference (1 = as quiet as the reference). */
  readonly slowdown: number;
  /** The CDP CPU throttle to measure at (targetRate on a quiet machine), or null when saturated. */
  readonly rate: number | null;
  /** One line saying what was measured and decided. */
  readonly notice: string;
}

const fixed = (value: number, digits = 2): string => value.toFixed(digits);

/** The throttle for a probe of `probeMs` against the quiet `referenceMs` (see the policy above). */
export function calibratePerf(
  {
    probeMs,
    referenceMs,
    quantile = 0.5,
  }: { readonly probeMs: number; readonly referenceMs: number; readonly quantile?: number },
  { load, cores }: Pick<LoadInput, 'load' | 'cores'>,
  policy: Pick<typeof PERF_LOAD, 'targetRate' | 'maxSlowdown'> = PERF_LOAD,
): PerfCalibration {
  const slowdown = referenceMs > 0 && Number.isFinite(probeMs) ? probeMs / referenceMs : Number.POSITIVE_INFINITY;
  const machine =
    `CPU probe ${quantile === 0.5 ? 'median' : `p${String(Math.round(quantile * 100))}`} ${fixed(probeMs, 0)} ms ` +
    `vs ${fixed(referenceMs, 0)} ms quiet (×${fixed(slowdown)}), ` +
    `load ${load.toFixed(1)} on ${String(cores)} cores`;
  if (!(slowdown <= policy.maxSlowdown)) {
    return {
      slowdown,
      rate: null,
      notice: `perf: the machine is saturated (${machine}, over ×${String(policy.maxSlowdown)}): not judging now`,
    };
  }
  const rate = Math.min(policy.targetRate, Math.max(1, policy.targetRate / slowdown));
  const throttle =
    rate === policy.targetRate
      ? `CPU throttle ${String(policy.targetRate)}× (as quiet as the reference)`
      : `CPU throttle ${fixed(rate)}× instead of ${String(policy.targetRate)}×, so the simulated device is the budgets' own`;
  return { slowdown, rate, notice: `perf: ${machine}: ${throttle}. Budgets unchanged.` };
}

export interface PerfVerdict {
  /** True when the measurement counts (pass or miss); false when it must be repeated. */
  readonly judged: boolean;
  /** One line: why it is not judged, or null when it is. */
  readonly notice: string | null;
}

export interface PerfMeasurement {
  /** The calibration before the measurement (its rate is what was measured at). */
  readonly before: Pick<PerfCalibration, 'slowdown' | 'rate'>;
  /** The probe after it. */
  readonly after: Pick<PerfCalibration, 'slowdown'>;
  /** The measurement missed a budget. */
  readonly missed: boolean;
  /** The machine's load over the measurement (the higher 1-minute average of before and after), and its cores. */
  readonly load: number;
  readonly cores: number;
}

/** Whether a measurement counts (see the policy above). */
export function judgePerf(
  { before, after, missed, load, cores }: PerfMeasurement,
  policy: Pick<typeof PERF_LOAD, 'drift' | 'maxSlowdown' | 'quietSlowdown' | 'targetRate'> = PERF_LOAD,
): PerfVerdict {
  const probes = `probe ×${fixed(before.slowdown)} before, ×${fixed(after.slowdown)} after`;
  if (!(after.slowdown <= policy.maxSlowdown)) {
    return { judged: false, notice: `perf: the machine was saturated after the measurement (${probes}): not judged` };
  }
  const change = after.slowdown / before.slowdown;
  if (!missed) {
    // A pass counts unless the throttle was lowered for a load that then went away: the device was faster than the
    // budgets' own. (A pass on a machine that got busier ran on a slower one: it stands.)
    const compensated = (before.rate ?? policy.targetRate) < policy.targetRate;
    if (compensated && change < 1 / policy.drift) {
      return {
        judged: false,
        notice:
          `perf: passed, but the load the throttle was lowered for went away (${probes}; allowed ` +
          `×${String(policy.drift)}): not judged`,
      };
    }
    return { judged: true, notice: null };
  }
  // A miss counts only on a quiet machine whose load held: otherwise it may be the machine's.
  const quiet =
    cores > 0 &&
    load / cores < BUSY_SHARE &&
    Math.max(before.slowdown, after.slowdown) <= policy.quietSlowdown &&
    change <= policy.drift;
  if (!quiet) {
    return {
      judged: false,
      notice:
        `perf: missed a budget while the machine was busy (load ${load.toFixed(1)} on ${String(cores)} cores, ` +
        `${probes}): not judged`,
    };
  }
  return { judged: true, notice: null };
}

/** Which quantile of the probe runs the calibration reads now: the median, or `busyProbeQuantile` when busy. */
export function perfProbeQuantile(
  { load, cores }: Pick<LoadInput, 'load' | 'cores'>,
  policy: Pick<typeof PERF_LOAD, 'busyProbeQuantile'> = PERF_LOAD,
): number {
  return cores > 0 && load / cores >= BUSY_SHARE ? policy.busyProbeQuantile : 0.5;
}
