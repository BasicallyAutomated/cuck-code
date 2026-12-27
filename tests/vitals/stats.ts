/**
 * Numbers for `pnpm check:vitals` with no browser in them (node tests import them): the median of the runs, and the
 * calibration factor of the timing budgets.
 */

/**
 * The factor the timing budgets are multiplied by: the measured slowdown (probe ÷ reference), never below 1 (a fast
 * moment never tightens a budget) and never above `max` (a machine that slow cannot say anything about the code).
 */
export function budgetScale(probeMs: number, referenceMs: number, max: number): number {
  if (!Number.isFinite(probeMs) || referenceMs <= 0) return 1;
  return Math.min(max, Math.max(1, probeMs / referenceMs));
}

/**
 * VITALS_BUDGET_SCALE: a fixed factor that replaces the calibration (an emergency override, e.g. a CI runner far
 * slower than the cap allows for). Unset or empty (CI passes an unset repository variable as '') means calibrate.
 * Anything else must be a number ≥ 1: a typo must not silently tighten or drop the budgets.
 */
export function fixedBudgetScale(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const scale = Number(value);
  if (!Number.isFinite(scale) || scale < 1) throw new Error(`VITALS_BUDGET_SCALE must be a number ≥ 1, got '${value}'`);
  return scale;
}

/** The median of `values` (the mean of the middle two for an even count). */
export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? Number.NaN)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** The `q` quantile of `values` (0.5 is the median), interpolated between the two nearest ranks. */
export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const position = Math.min(1, Math.max(0, q)) * (sorted.length - 1);
  const below = Math.floor(position);
  const low = sorted[below] ?? Number.NaN;
  const high = sorted[Math.min(sorted.length - 1, below + 1)] ?? low;
  return low + (high - low) * (position - below);
}
