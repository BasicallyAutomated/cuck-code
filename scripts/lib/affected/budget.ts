/**
 * Gate shard budgets (ledger A3.31; docs/ci-shards.md § Shard budgets): no T3 shard should take more than about 10
 * minutes. A sliced family (the capability flips, the generators' single removals, the e2e spec groups, the unit
 * tests) is split further, automatically, when its slowest recorded slice grows past the budget: `planShards` gives the
 * slice count each family needs, and scripts/t3.sh reads it (`node scripts/lib/affected/shard-plan.ts --sh`). A shard
 * that cannot be sliced keeps the default budget unless it is listed in BUDGET_EXCEPTIONS with its reason; the budget
 * test (scripts/affected.budget.test.ts) fails on any shard whose estimate, after the plan, is over its budget.
 */
import type { RecordedDurations } from './durations.ts';

/** About 10 minutes on an idle rig (DESIGN.md § Test tiers; docs/ci-shards.md). */
export const SHARD_BUDGET_S = 600;

export interface ShardFamily {
  readonly name: string;
  /** The t3.sh variable that holds its slice count. */
  readonly variable: 'CAP_SHARDS' | 'GEN_ALONE_SHARDS' | 'E2E_SHARDS' | 'E2E_CROSS_SHARDS' | 'UNIT_SHARDS';
  /** Its shards are `<prefix><k>`; a family of one slice may also run as its bare name (`unit`). */
  readonly prefix: string;
  readonly bare: string | null;
  /** t3.sh's count when nothing is recorded; a plan never goes below it. */
  readonly defaultCount: number;
  /** The most slices the family may be split into (each slice is a checkout and an install). */
  readonly maxCount: number;
}

export const FAMILIES: readonly ShardFamily[] = [
  { name: 'capabilities', variable: 'CAP_SHARDS', prefix: 'capabilities-', bare: null, defaultCount: 8, maxCount: 24 },
  {
    name: 'generators-alone',
    variable: 'GEN_ALONE_SHARDS',
    prefix: 'generators-alone-',
    bare: null,
    defaultCount: 5,
    maxCount: 12,
  },
  { name: 'e2e-chromium', variable: 'E2E_SHARDS', prefix: 'e2e-chromium-', bare: null, defaultCount: 4, maxCount: 12 },
  { name: 'e2e-cross', variable: 'E2E_CROSS_SHARDS', prefix: 'e2e-cross-', bare: null, defaultCount: 4, maxCount: 12 },
  { name: 'unit', variable: 'UNIT_SHARDS', prefix: 'unit-', bare: 'unit', defaultCount: 1, maxCount: 8 },
];

/** Shards that cannot be sliced today, with the budget they are held to and why. */
export const BUDGET_EXCEPTIONS: Readonly<Record<string, { readonly budgetS: number; readonly why: string }>> = {
  'generators-generate': {
    budgetS: 1500,
    why: 'stages 1 and 2 of check:generators are one round trip (generate, every gate, byte-identical); slicing them is a change to scripts/gen',
  },
  'generators-together': {
    budgetS: 1200,
    why: 'one copy with every removable feature removed, then its gates and the unit tests: one copy cannot be split',
  },
  'browser-cross': {
    budgetS: 1200,
    why: 'one Vitest run over two browser projects in the Playwright image; a split by project needs run.sh to take --project',
  },
};

/** The family a shard name belongs to, or null. */
export function familyOf(name: string): ShardFamily | null {
  for (const family of FAMILIES) {
    if (family.bare === name) return family;
    if (name.startsWith(family.prefix) && /^\d+$/.test(name.slice(family.prefix.length))) return family;
  }
  return null;
}

export interface ShardEstimate {
  readonly shard: string;
  readonly estimateS: number;
  readonly budgetS: number;
  /** The recorded time (for a family: its slowest slice, at the recorded count). */
  readonly recordedS: number;
}

export interface ShardPlan {
  /** Each family's slice count (t3.sh's variables). */
  readonly counts: Readonly<Record<ShardFamily['variable'], number>>;
  /** Why a count differs from the default. */
  readonly splits: readonly {
    readonly family: string;
    readonly from: number;
    readonly to: number;
    readonly why: string;
  }[];
  readonly estimates: readonly ShardEstimate[];
  /** The shards still over budget after the plan (the budget test fails on any). */
  readonly over: readonly ShardEstimate[];
}

const budgetOf = (shard: string): number => BUDGET_EXCEPTIONS[shard]?.budgetS ?? SHARD_BUDGET_S;

/**
 * The split the recorded durations call for. A family's slowest slice, recorded under n slices, is assumed to scale as
 * n/m under m slices (the slices are round-robin or weight-balanced, so their imbalance carries over); its count is the
 * least m at or above the default that brings that under the budget, capped at its maximum.
 */
export function planShards(recorded: RecordedDurations, budgetS = SHARD_BUDGET_S): ShardPlan {
  const counts = Object.fromEntries(FAMILIES.map((f) => [f.variable, f.defaultCount])) as Record<
    ShardFamily['variable'],
    number
  >;
  const splits: { family: string; from: number; to: number; why: string }[] = [];
  const estimates: ShardEstimate[] = [];
  for (const family of FAMILIES) {
    const slices = Object.entries(recorded.shards).filter(([name]) => familyOf(name) === family);
    if (slices.length === 0) continue;
    const [slowest, entry] = slices.reduce((a, b) => (b[1].seconds > a[1].seconds ? b : a));
    const at = entry.slices ?? family.defaultCount;
    const needed = Math.ceil((entry.seconds * at) / budgetS - 1e-9);
    const count = Math.min(family.maxCount, Math.max(family.defaultCount, needed));
    counts[family.variable] = count;
    if (count !== family.defaultCount)
      splits.push({
        family: family.name,
        from: family.defaultCount,
        to: count,
        why: `${slowest} took ${String(entry.seconds)} s at ${String(at)} slice(s), over the ${String(budgetS)} s budget`,
      });
    const estimateS = Math.round((entry.seconds * at) / count);
    estimates.push({ shard: `${family.prefix}*`, estimateS, budgetS, recordedS: entry.seconds });
  }
  for (const [shard, entry] of Object.entries(recorded.shards)) {
    if (familyOf(shard) !== null) continue;
    estimates.push({ shard, estimateS: entry.seconds, budgetS: budgetOf(shard), recordedS: entry.seconds });
  }
  estimates.sort((a, b) => b.estimateS / b.budgetS - a.estimateS / a.budgetS || a.shard.localeCompare(b.shard));
  return { counts, splits, estimates, over: estimates.filter((e) => e.estimateS > e.budgetS) };
}

/** The shards over budget as recorded, before any split (what the slowest-shard test checks of the raw record). */
export function overAsRecorded(recorded: RecordedDurations): readonly ShardEstimate[] {
  return Object.entries(recorded.shards)
    .map(([shard, entry]) => ({ shard, estimateS: entry.seconds, budgetS: budgetOf(shard), recordedS: entry.seconds }))
    .filter((e) => e.estimateS > e.budgetS)
    .sort((a, b) => b.estimateS - a.estimateS);
}
