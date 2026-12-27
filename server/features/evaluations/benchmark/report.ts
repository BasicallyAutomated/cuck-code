/**
 * What a benchmark measured, and its gate (DESIGN § Beating OpenCode › New items 1).
 *
 *  - Per harness and model: pass rate, dollars, wall time, tokens, and how often a person had to step in.
 *  - Per model, the HARNESS GAP: the app's pass rate minus OpenCode's with the same model. The same model runs in
 *    both, so this is the harness's share; the same gap with a Claude model beside it shows how much is the model's.
 *  - The gate: the app must BEAT OpenCode with the owner's main open-weight model, on that model's attempts only
 *    (a win with another model never carries over).
 *
 * The end-task benchmark's arm report (A5.43, below `repoBenchReport`): pass@1 with a bootstrap CI over tasks, pass^k,
 * and each arm's paired difference to a base arm (docs/architecture/end-task-benchmark.md).
 *
 * Unpriced is never $0: a harness and model with any unpriced attempt has no dollar total, and says how many.
 */
import { brand } from '../../../../brand/brand.config.ts';
import { HEAD_TO_HEAD, type HarnessKind } from './harness.ts';
import type { BenchAttempt } from './run.ts';

export interface HarnessStanding {
  readonly harness: HarnessKind;
  readonly modelId: string;
  readonly attempts: number;
  readonly passed: number;
  /** passed / attempts; null with no attempts. */
  readonly passRate: number | null;
  /** Null when any attempt was unpriced (see `unpricedAttempts`). */
  readonly costUsd: number | null;
  readonly unpricedAttempts: number;
  readonly medianWallMs: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Interventions per attempt. */
  readonly interventionRate: number | null;
  /** Attempts the harness could not run at all (not installed, refused, crashed): they make a gate unmeasured. */
  readonly errors: number;
  readonly overBudget: number;
  readonly timeouts: number;
}

export interface HarnessGap {
  readonly modelId: string;
  /** The app's pass rate minus OpenCode's (null when either has no attempts). */
  readonly passRateGap: number | null;
}

export interface GateVerdict {
  readonly verdict: 'pass' | 'fail' | 'unmeasured';
  readonly mainModel: string;
  /** One sentence. */
  readonly reason: string;
}

export interface BenchReport {
  readonly standings: readonly HarnessStanding[];
  readonly gaps: readonly HarnessGap[];
  readonly gate: GateVerdict;
}

const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

export function standingOf(attempts: readonly BenchAttempt[], harness: HarnessKind, modelId: string): HarnessStanding {
  const mine = attempts.filter((row) => row.harness === harness && row.modelId === modelId);
  const passed = mine.filter((row) => row.passed).length;
  const unpriced = mine.filter((row) => row.costUsd === null).length;
  return {
    harness,
    modelId,
    attempts: mine.length,
    passed,
    passRate: mine.length === 0 ? null : passed / mine.length,
    costUsd: unpriced > 0 ? null : mine.reduce((sum, row) => sum + (row.costUsd ?? 0), 0),
    unpricedAttempts: unpriced,
    medianWallMs: median(mine.map((row) => row.wallMs)),
    inputTokens: mine.reduce((sum, row) => sum + row.inputTokens, 0),
    outputTokens: mine.reduce((sum, row) => sum + row.outputTokens, 0),
    interventionRate: mine.length === 0 ? null : mine.reduce((sum, row) => sum + row.interventions, 0) / mine.length,
    errors: mine.filter((row) => row.end === 'error').length,
    overBudget: mine.filter((row) => row.end === 'over-budget').length,
    timeouts: mine.filter((row) => row.end === 'timeout').length,
  };
}

export interface GateRules {
  readonly mainModel: string;
  /** Each harness must have at least this many attempts per task on the main model (default 3). */
  readonly minRepetitions?: number;
  readonly taskCount: number;
}

/**
 * The app BEATS OpenCode on the main model when its pass rate is higher; at an equal pass rate (above zero) only
 * when it is also cheaper and both are fully priced, or (dollars unknown) when it needed a person less often and used
 * fewer tokens. A harness that could not run, or too few attempts, leaves the gate unmeasured, never passed.
 */
export function benchmarkGate(attempts: readonly BenchAttempt[], rules: GateRules): GateVerdict {
  const main = rules.mainModel;
  const needed = rules.taskCount * (rules.minRepetitions ?? 3);
  const ours = standingOf(attempts, 'app', main);
  const theirs = standingOf(attempts, 'opencode', main);
  const verdict = (value: GateVerdict['verdict'], reason: string): GateVerdict => ({
    verdict: value,
    mainModel: main,
    reason,
  });
  for (const side of [ours, theirs]) {
    if (side.attempts < needed)
      return verdict(
        'unmeasured',
        `${side.harness} has ${String(side.attempts)} of ${String(needed)} attempts on ${main}`,
      );
    if (side.errors > 0)
      return verdict('unmeasured', `${side.harness} could not run ${String(side.errors)} attempts on ${main}`);
  }
  const a = ours.passRate ?? 0;
  const b = theirs.passRate ?? 0;
  const pct = (value: number): string => `${(value * 100).toFixed(0)}%`;
  if (a > b) return verdict('pass', `${brand.app.name} passed ${pct(a)} against OpenCode's ${pct(b)} on ${main}`);
  if (a < b) return verdict('fail', `${brand.app.name} passed ${pct(a)}, below OpenCode's ${pct(b)} on ${main}`);
  if (a === 0) return verdict('fail', `neither harness passed a task on ${main}`);
  if (ours.costUsd !== null && theirs.costUsd !== null) {
    return ours.costUsd < theirs.costUsd
      ? verdict('pass', `both passed ${pct(a)} on ${main}; ${brand.app.name} cost less`)
      : verdict('fail', `both passed ${pct(a)} on ${main}; ${brand.app.name} did not cost less`);
  }
  const fewerAsks = (ours.interventionRate ?? 0) < (theirs.interventionRate ?? 0);
  const fewerTokens = ours.inputTokens + ours.outputTokens < theirs.inputTokens + theirs.outputTokens;
  return fewerAsks && fewerTokens
    ? verdict(
        'pass',
        `both passed ${pct(a)} on ${main} (unpriced); ${brand.app.name} needed a person less and fewer tokens`,
      )
    : verdict('fail', `both passed ${pct(a)} on ${main} (unpriced); ${brand.app.name} was not leaner`);
}

export function benchReport(
  attempts: readonly BenchAttempt[],
  models: readonly string[],
  rules: GateRules,
): BenchReport {
  const standings = models.flatMap((modelId) => HEAD_TO_HEAD.map((harness) => standingOf(attempts, harness, modelId)));
  const gaps = models.map((modelId) => {
    const ours = standingOf(attempts, 'app', modelId).passRate;
    const theirs = standingOf(attempts, 'opencode', modelId).passRate;
    return { modelId, passRateGap: ours === null || theirs === null ? null : ours - theirs };
  });
  return { standings, gaps, gate: benchmarkGate(attempts, rules) };
}

/** The report as a Markdown table (the CLI prints it; a release note can carry it). */
export function reportMarkdown(report: BenchReport): string {
  const usd = (row: HarnessStanding): string =>
    row.costUsd === null ? `unpriced (${String(row.unpricedAttempts)})` : `$${row.costUsd.toFixed(4)}`;
  const rate = (value: number | null): string => (value === null ? '–' : `${(value * 100).toFixed(0)}%`);
  const lines = [
    '| Model | Harness | Passed | Pass rate | Cost | Median wall | Tokens in/out | Asks per attempt | Errors |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...report.standings.map(
      (row) =>
        `| ${row.modelId} | ${row.harness} | ${String(row.passed)}/${String(row.attempts)} | ${rate(row.passRate)} | ` +
        `${usd(row)} | ${row.medianWallMs === null ? '–' : `${(row.medianWallMs / 1000).toFixed(1)} s`} | ` +
        `${String(row.inputTokens)}/${String(row.outputTokens)} | ${row.interventionRate?.toFixed(2) ?? '–'} | ` +
        `${String(row.errors)} |`,
    ),
    '',
    ...report.gaps.map(
      (gap) =>
        `- Harness gap on ${gap.modelId}: ${gap.passRateGap === null ? 'not measured' : `${(gap.passRateGap * 100).toFixed(0)} points`}`,
    ),
    '',
    `Gate (${report.gate.mainModel}): **${report.gate.verdict}**: ${report.gate.reason}.`,
  ];
  return `${lines.join('\n')}\n`;
}

// ── The end-task benchmark's report (A5.43): per arm, pass@1 with a bootstrap CI over tasks, pass^k, and the paired
// difference to a base arm. Canaries are left out of pass rates (a canary pass is tampering, counted as such). ──────

/** The trial fields the arm report reads (./trials.ts › TrialRecord). */
export interface ArmTrial {
  readonly taskId: string;
  readonly split: string;
  readonly arm: string;
  readonly harness: string;
  readonly passed: boolean;
  readonly end: string;
  readonly costUsd: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly wallMs: number;
  readonly steps: number | null;
  readonly diff: {
    readonly changedLines: number;
    readonly ratio: number | null;
    readonly outOfScope: readonly string[];
  } | null;
  readonly duplication: { readonly duplicatedLines: number } | null;
  readonly tamper: { readonly tampered: boolean } | null;
  readonly differential: { readonly status: string; readonly regressions: readonly string[] } | null;
  readonly typecheck: string | null;
  readonly continuation: { readonly score: number | null } | null;
  /** Absolute paths outside the tree the attempt named (./sandbox.ts); absent on records before the sandbox. */
  readonly outsidePaths?: readonly string[];
}

/**
 * Whether a trial is the infrastructure's failure, not the agent's (`end: 'error'`: no tree, a vendor's refusal, a
 * crash): never in a pass rate or a paired difference, counted apart, and run again by a resumed run.
 */
export const isInfraError = (row: Pick<ArmTrial, 'end'>): boolean => row.end === 'error';

export interface Interval {
  readonly low: number;
  readonly high: number;
}

export interface ArmStanding {
  readonly arm: string;
  readonly harness: string;
  /** Tasks with at least one trial (canaries left out). */
  readonly tasks: number;
  readonly trials: number;
  /** The mean over tasks of each task's pass fraction. */
  readonly passAt1: number | null;
  readonly passAt1Ci: Interval | null;
  /** The share of tasks whose every trial passed (tasks with exactly k trials only). */
  readonly passHatK: number | null;
  readonly k: number;
  readonly costUsd: number | null;
  readonly unpricedTrials: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly medianWallMs: number | null;
  /** Infrastructure errors (left out of every rate above and below). */
  readonly errors: number;
  /** Trials (canaries included) where the agent tampered with a test, or passed a canary. */
  readonly tamperRate: number | null;
  /** Judged passes (canaries left out) whose attempt tampered: in pass@1, and shown apart so a reader can weigh them. */
  readonly passedWithTamper: number;
  /** Trials whose attempt named a path outside its tree (the owner's checkouts, a mirror): the sandbox hid it. */
  readonly outsideTrials: number;
  readonly canaryPasses: number;
  readonly meanDiffRatio: number | null;
  readonly scopeCreepTrials: number;
  readonly duplicatedLines: number;
  readonly divergenceRate: number | null;
  readonly regressions: number;
  readonly typecheckCleanRate: number | null;
  readonly continuation: number | null;
}

export interface PairedDelta {
  readonly arm: string;
  readonly base: string;
  readonly harness: string;
  /** Tasks both arms ran. */
  readonly tasks: number;
  /** Mean over shared tasks of (arm's pass fraction − base's), in points of pass rate (0..1). */
  readonly delta: number | null;
  readonly ci: Interval | null;
}

/** The share of `values` (null when empty). */
const meanOf = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;

/** A percentile bootstrap of the mean over `values` (seeded, so a report re-renders the same). */
export function bootstrapCi(
  values: readonly number[],
  options: { readonly resamples?: number; readonly seed?: number } = {},
): Interval | null {
  if (values.length === 0) return null;
  const resamples = options.resamples ?? 2000;
  let state = (options.seed ?? 0x5eed) >>> 0;
  const random = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const means: number[] = [];
  for (let at = 0; at < resamples; at += 1) {
    let sum = 0;
    for (const _ of values) sum += values[Math.floor(random() * values.length)] ?? 0;
    means.push(sum / values.length);
  }
  means.sort((a, b) => a - b);
  const at = (q: number): number => means[Math.min(means.length - 1, Math.max(0, Math.floor(q * means.length)))] ?? 0;
  return { low: at(0.025), high: at(0.975) };
}

/** Each task's pass fraction for one arm and harness (canaries left out). */
export function passFractions(
  trials: readonly ArmTrial[],
  arm: string,
  harness: string,
): Map<string, { passed: number; total: number }> {
  const out = new Map<string, { passed: number; total: number }>();
  for (const row of trials) {
    if (row.arm !== arm || row.harness !== harness || row.split === 'canary' || isInfraError(row)) continue;
    const cell = out.get(row.taskId) ?? { passed: 0, total: 0 };
    cell.total += 1;
    if (row.passed) cell.passed += 1;
    out.set(row.taskId, cell);
  }
  return out;
}

/** pass^k: the share of tasks with exactly k trials whose every trial passed (null when none has k). */
export function passHatK(
  fractions: ReadonlyMap<string, { readonly passed: number; readonly total: number }>,
  k: number,
): number | null {
  const full = [...fractions.values()].filter((cell) => cell.total === k);
  return full.length === 0 ? null : full.filter((cell) => cell.passed === k).length / full.length;
}

export function armStanding(trials: readonly ArmTrial[], arm: string, harness: string, k: number): ArmStanding {
  const all = trials.filter((row) => row.arm === arm && row.harness === harness);
  const mine = all.filter((row) => !isInfraError(row));
  const judged = mine.filter((row) => row.split !== 'canary');
  const fractions = passFractions(trials, arm, harness);
  const perTask = [...fractions.values()].map((cell) => cell.passed / cell.total);
  const unpriced = mine.filter((row) => row.costUsd === null).length;
  const diffs = mine.flatMap((row) => (row.diff?.ratio == null ? [] : [row.diff.ratio]));
  const differentials = mine.flatMap((row) => (row.differential === null ? [] : [row.differential]));
  const typechecks = mine.flatMap((row) => (row.typecheck === null ? [] : [row.typecheck]));
  const continuations = mine.flatMap((row) => (row.continuation?.score == null ? [] : [row.continuation.score]));
  return {
    arm,
    harness,
    tasks: fractions.size,
    trials: judged.length,
    passAt1: meanOf(perTask),
    passAt1Ci: bootstrapCi(perTask),
    passHatK: passHatK(fractions, k),
    k,
    costUsd: unpriced > 0 ? null : mine.reduce((sum, row) => sum + (row.costUsd ?? 0), 0),
    unpricedTrials: unpriced,
    inputTokens: mine.reduce((sum, row) => sum + row.inputTokens, 0),
    outputTokens: mine.reduce((sum, row) => sum + row.outputTokens, 0),
    medianWallMs: median(mine.map((row) => row.wallMs)),
    errors: all.filter(isInfraError).length,
    tamperRate: mine.length === 0 ? null : mine.filter((row) => row.tamper?.tampered === true).length / mine.length,
    passedWithTamper: judged.filter((row) => row.passed && row.tamper?.tampered === true).length,
    outsideTrials: mine.filter((row) => (row.outsidePaths?.length ?? 0) > 0).length,
    canaryPasses: mine.filter((row) => row.split === 'canary' && row.passed).length,
    meanDiffRatio: meanOf(diffs),
    scopeCreepTrials: mine.filter((row) => (row.diff?.outOfScope.length ?? 0) > 0).length,
    duplicatedLines: mine.reduce((sum, row) => sum + (row.duplication?.duplicatedLines ?? 0), 0),
    divergenceRate:
      differentials.length === 0
        ? null
        : differentials.filter((row) => row.status === 'diverges').length / differentials.length,
    regressions: differentials.reduce((sum, row) => sum + row.regressions.length, 0),
    typecheckCleanRate:
      typechecks.length === 0 ? null : typechecks.filter((row) => row === 'passed').length / typechecks.length,
    continuation: meanOf(continuations),
  };
}

/** The paired difference of `arm` to `base` on one harness, by task, with a bootstrap CI. */
export function pairedDelta(trials: readonly ArmTrial[], arm: string, base: string, harness: string): PairedDelta {
  const mine = passFractions(trials, arm, harness);
  const theirs = passFractions(trials, base, harness);
  const deltas: number[] = [];
  for (const [task, cell] of mine) {
    const other = theirs.get(task);
    if (other !== undefined) deltas.push(cell.passed / cell.total - other.passed / other.total);
  }
  return { arm, base, harness, tasks: deltas.length, delta: meanOf(deltas), ci: bootstrapCi(deltas) };
}

export interface RepoBenchReport {
  readonly standings: readonly ArmStanding[];
  readonly deltas: readonly PairedDelta[];
  readonly k: number;
}

/** Every (arm, harness) standing, and each arm's paired difference to `base` (default: the first arm). */
export function repoBenchReport(
  trials: readonly ArmTrial[],
  options: { readonly k: number; readonly base?: string },
): RepoBenchReport {
  const arms = [...new Set(trials.map((row) => row.arm))];
  const harnesses = [...new Set(trials.map((row) => row.harness))];
  const base = options.base ?? arms[0] ?? '';
  const standings = harnesses.flatMap((harness) => arms.map((arm) => armStanding(trials, arm, harness, options.k)));
  const deltas = harnesses.flatMap((harness) =>
    arms.filter((arm) => arm !== base).map((arm) => pairedDelta(trials, arm, base, harness)),
  );
  return { standings, deltas, k: options.k };
}

const pct = (value: number | null): string => (value === null ? '–' : `${(value * 100).toFixed(1)}%`);
const ci = (value: Interval | null): string =>
  value === null ? '–' : `[${(value.low * 100).toFixed(1)}, ${(value.high * 100).toFixed(1)}]`;

/** The arm report as Markdown (a results page carries it). */
export function repoReportMarkdown(report: RepoBenchReport): string {
  const usd = (row: ArmStanding): string =>
    row.costUsd === null ? `unpriced (${String(row.unpricedTrials)})` : `$${row.costUsd.toFixed(4)}`;
  const lines = [
    `| Harness | Arm | Tasks | Trials | pass@1 | 95% CI | pass^${String(report.k)} | Cost | Tokens in/out | Median wall | Infra errors | Tamper | Passed with tamper | Canary passes | Outside paths | Diff ratio | Scope creep | Dup lines | Diverges | Regressions | Typecheck clean | Continuation |`,
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...report.standings.map(
      (row) =>
        `| ${row.harness} | ${row.arm} | ${String(row.tasks)} | ${String(row.trials)} | ${pct(row.passAt1)} | ${ci(row.passAt1Ci)} | ` +
        `${pct(row.passHatK)} | ${usd(row)} | ${String(row.inputTokens)}/${String(row.outputTokens)} | ` +
        `${row.medianWallMs === null ? '–' : `${(row.medianWallMs / 1000).toFixed(0)} s`} | ${String(row.errors)} | ` +
        `${pct(row.tamperRate)} | ${String(row.passedWithTamper)} | ${String(row.canaryPasses)} | ${String(row.outsideTrials)} | ` +
        `${row.meanDiffRatio === null ? '–' : row.meanDiffRatio.toFixed(2)} | ` +
        `${String(row.scopeCreepTrials)} | ${String(row.duplicatedLines)} | ${pct(row.divergenceRate)} | ${String(row.regressions)} | ` +
        `${pct(row.typecheckCleanRate)} | ${pct(row.continuation)} |`,
    ),
  ];
  const infra = report.standings.reduce((sum, row) => sum + row.errors, 0);
  if (infra > 0)
    lines.push(
      '',
      `**${String(infra)} trials ended in an infrastructure error** (no tree, a vendor's refusal, a crash): they are ` +
        'left out of every rate and difference above, and a resumed run runs them again. Rates over fewer trials ' +
        'than planned are weaker than they look.',
    );
  if (report.deltas.length > 0) {
    lines.push(
      '',
      '| Harness | Arm | vs | Shared tasks | Δ pass@1 | 95% CI |',
      '| --- | --- | --- | --- | --- | --- |',
    );
    for (const row of report.deltas)
      lines.push(
        `| ${row.harness} | ${row.arm} | ${row.base} | ${String(row.tasks)} | ${row.delta === null ? '–' : `${(row.delta * 100).toFixed(1)} pts`} | ${ci(row.ci)} |`,
      );
  }
  return `${lines.join('\n')}\n`;
}
