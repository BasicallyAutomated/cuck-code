/**
 * Model per task (A2.32, § Choosing the model for each job): the ROUTER decides how hard a task is, never the model
 * asking. Pure decisions over `@cuckcode/model-routing`'s tiers; the hub's billing router then picks a model in that
 * tier and who pays, and a fallback never leaves the tier (`walkChain`).
 *
 *  - `routeTask`      the tier a task's signals call for (paths, hot paths, kind, earlier attempts), with a reason
 *  - `requestTier`    a parent asking for a higher tier must write a reason; Frontier only through its three ways in
 *  - `escalate`       a failure moves ONE tier up; Strong → Frontier only after Strong failed twice
 *  - `admitFrontier`  the per-session cap (default 3 calls) and the organisation's period budget park the task
 */
import {
  compareTiers,
  nextStrongerTier,
  type FrontierBudget,
  type FrontierEntry,
  type Tier,
} from '@cuckcode/model-routing';
import type { DifficultyEstimate, TaskDifficulty, TierRequest } from '@cuckcode/model-routing';

/** What kind of work a task is (the rows of the design's tier table). */
export type TaskKind =
  | 'summary'
  | 'extract'
  | 'classify'
  | 'explore'
  | 'mechanical'
  | 'supervise'
  | 'review-routine'
  | 'feature'
  | 'tests'
  | 'verify'
  | 'research'
  | 'review-risky'
  | 'plan'
  | 'plan-critic'
  | 'merge-conflict'
  | 'large-plan';

export interface TaskSignals {
  readonly kind: TaskKind;
  /** Root-relative paths the task touches (the plan, the repo map). */
  readonly paths: readonly string[];
  /** Globs of schema, security and concurrency paths (tripwires and invariants mark them). */
  readonly hotPaths: readonly string[];
  /** Failures so far on this task, per tier (a verifier failure or a supervisor "stuck"). */
  readonly failures: Partial<Readonly<Record<Tier, number>>>;
  /** A person picked a tier for this task. */
  readonly personPick: Tier | null;
}

const FAST_KINDS: ReadonlySet<TaskKind> = new Set([
  'summary',
  'extract',
  'classify',
  'explore',
  'mechanical',
  'supervise',
  'review-routine',
]);
const STRONG_KINDS: ReadonlySet<TaskKind> = new Set(['plan', 'plan-critic', 'merge-conflict']);
/** More top-level folders than this is "a change across modules" (Strong). */
export const CROSS_MODULE_FOLDERS = 3;

const DIFFICULTY_OF: Readonly<Record<Tier, TaskDifficulty>> = {
  fast: 'trivial',
  standard: 'routine',
  strong: 'hard',
  frontier: 'frontier',
};

/** A glob over root-relative paths: `**` any folders, `*` within one segment. */
export function globMatches(glob: string, path: string): boolean {
  let pattern = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index] ?? '';
    if (char === '*' && glob[index + 1] === '*') {
      pattern += '.*';
      index += 1;
      if (glob[index + 1] === '/') index += 1;
    } else if (char === '*') pattern += '[^/]*';
    else if (char === '?') pattern += '[^/]';
    else pattern += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${pattern}$`).test(path);
}

function moduleOf(path: string): string {
  const parts = path.split('/').filter((part) => part !== '');
  return parts.slice(0, Math.min(2, parts.length - 1)).join('/') || (parts[0] ?? '');
}

const estimate = (tier: Tier, source: DifficultyEstimate['source'], reason: string): DifficultyEstimate => ({
  difficulty: DIFFICULTY_OF[tier],
  source,
  reason,
  tier,
});

/** The tier the signals call for, and why (what a crew card shows). */
export function routeTask(signals: TaskSignals): DifficultyEstimate {
  if (signals.personPick !== null)
    return estimate(signals.personPick, 'person', `${signals.personPick}: picked by a person`);
  if (signals.kind === 'large-plan') return estimate('frontier', 'rule', 'frontier: a plan across several lanes');
  const strongFails = signals.failures.strong ?? 0;
  if (strongFails >= 2) return estimate('frontier', 'rule', 'frontier: strong failed on it twice');
  const hot = signals.paths.find((path) => signals.hotPaths.some((glob) => globMatches(glob, path)));
  if (hot !== undefined) return estimate('strong', 'rule', `strong: touches ${hot} (schema, security or concurrency)`);
  const modules = new Set(signals.paths.map(moduleOf));
  if (modules.size > CROSS_MODULE_FOLDERS)
    return estimate('strong', 'rule', `strong: a change across ${String(modules.size)} modules`);
  if (STRONG_KINDS.has(signals.kind)) return estimate('strong', 'rule', `strong: ${signals.kind}`);
  if ((signals.failures.standard ?? 0) >= 1) return estimate('strong', 'rule', 'strong: standard failed on it once');
  if (FAST_KINDS.has(signals.kind) && (signals.failures.fast ?? 0) === 0)
    return estimate('fast', 'rule', `fast: ${signals.kind}`);
  if ((signals.failures.fast ?? 0) >= 1) return estimate('standard', 'rule', 'standard: fast failed on it');
  const files = signals.paths.length;
  return estimate(
    'standard',
    'rule',
    `standard: ${signals.kind}${files > 0 ? ` in ${String(files)} file${files === 1 ? '' : 's'}` : ''}`,
  );
}

export type TierRequestDecision =
  | {
      readonly ok: true;
      readonly tier: Tier;
      readonly recorded: { readonly asked: Tier; readonly reason: string | null };
    }
  | { readonly ok: false; readonly reason: string };

/**
 * A parent's request for a tier other than the router's. Lower is always fine; higher needs a written reason, and
 * Frontier needs one of its three ways in on top. The request and the reason are what the caller records.
 */
export function requestTier(
  routed: DifficultyEstimate,
  request: TierRequest | null,
  frontierEntry: FrontierEntry | null,
): TierRequestDecision {
  if (request === null) return { ok: true, tier: routed.tier, recorded: { asked: routed.tier, reason: null } };
  const reason = request.reason?.trim() ?? '';
  if (compareTiers(request.tier, routed.tier) <= 0)
    return { ok: true, tier: request.tier, recorded: { asked: request.tier, reason: reason === '' ? null : reason } };
  if (reason === '')
    return {
      ok: false,
      reason:
        `asking for ${request.tier} above the router's ${routed.tier} needs a reason: pass \`reason\` (one sentence: ` +
        `why this model) and call again`,
    };
  if (request.tier === 'frontier' && frontierEntry === null)
    return { ok: false, reason: 'frontier has three ways in: a person, strong failed twice, or a large plan' };
  return { ok: true, tier: request.tier, recorded: { asked: request.tier, reason } };
}

/** Where a task is on its way up, and what it took. */
export interface EscalationState {
  readonly tier: Tier;
  readonly failures: Partial<Readonly<Record<Tier, number>>>;
}

export type EscalationDecision =
  | { readonly kind: 'retry'; readonly tier: Tier; readonly state: EscalationState }
  | { readonly kind: 'escalate'; readonly from: Tier; readonly tier: Tier; readonly state: EscalationState }
  | { readonly kind: 'park'; readonly reason: string; readonly state: EscalationState };

/**
 * A verifier failure or a supervisor "stuck" on the task: one tier up (Fast → Standard → Strong), never two. Strong
 * stays Strong after its first failure; its second opens Frontier (the `strong-failed-twice` way in). Above the cap,
 * or past Frontier, the task parks for a person.
 */
export function escalate(state: EscalationState, cap: Tier = 'frontier'): EscalationDecision {
  const count = (state.failures[state.tier] ?? 0) + 1;
  const failures = { ...state.failures, [state.tier]: count };
  const next: EscalationState = { tier: state.tier, failures };
  if (state.tier === 'strong' && count < 2) return { kind: 'retry', tier: 'strong', state: next };
  const up = nextStrongerTier(state.tier, {
    ...(state.tier === 'strong' ? { frontierEntry: 'strong-failed-twice' as const } : {}),
    cap,
  });
  if (up === null) return { kind: 'park', reason: `no tier above ${state.tier} is open to this task`, state: next };
  return { kind: 'escalate', from: state.tier, tier: up, state: { tier: up, failures } };
}

/** Frontier use so far: this session's calls, and the organisation's spend and calls in the budget's period. */
export interface FrontierUse {
  readonly sessionCalls: number;
  readonly periodCostUsd: number;
  readonly periodCalls: number;
}

/** The default per-session cap on Frontier calls (§ Choosing the model › A Frontier budget). */
export const FRONTIER_SESSION_CAP = 3;

export type FrontierAdmission = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Whether one more Frontier call may run, or the task parks for a person (it never drops silently to Strong). */
export function admitFrontier(
  entry: FrontierEntry,
  use: FrontierUse,
  budget: FrontierBudget,
  sessionCap: number = FRONTIER_SESSION_CAP,
): FrontierAdmission {
  if (!budget.entries.includes(entry)) return { ok: false, reason: `frontier's ${entry} way in is closed here` };
  if (use.sessionCalls >= sessionCap)
    return {
      ok: false,
      reason:
        `the per-session Frontier cap is a fixed per-session limit of ${String(sessionCap)} frontier calls, and ` +
        `this session has used ${String(use.sessionCalls)} of them; use a cheaper tier (strong, standard or fast) instead, or ` +
        `ask the person before trying frontier again`,
    };
  if (budget.maxCalls !== null && use.periodCalls >= budget.maxCalls)
    return { ok: false, reason: `the organisation's frontier calls for this ${budget.period} are used up` };
  if (budget.maxCostUsd !== null && use.periodCostUsd >= budget.maxCostUsd)
    return { ok: false, reason: `the organisation's frontier budget for this ${budget.period} is spent` };
  return { ok: true };
}
