/**
 * Parent by request (2026-11-23):
 * a parent names the model a worker runs on, and after each of the worker's rounds the PARENT decides, never the
 * routing ladder. Its four choices, after it has checked the diff and run the checks itself:
 *
 *   (a) confirm the work complete, with evidence;
 *   (b) send the same worker precise corrections (`message_subagent`: a new round, its context kept);
 *   (c) improve or fix it itself;
 *   (d) escalate: hand the task to a stronger model of its choosing through Cuck Code's escalation chart
 *       (`decideEscalation` over A2.32's `requestTier`: a tier above needs a written reason, Frontier only by one of
 *       its ways in and within its cap), recorded with its reason on the new worker's card.
 *
 * Pure decisions and the routing hook; nothing here does I/O. Inert until a parent names a model: a spec without
 * `worker` routes exactly as before (the ladder assigns and climbs it, the router picks its tier).
 */
import {
  compareTiers,
  type DifficultyEstimate,
  type FrontierBudget,
  type FrontierEntry,
  type Tier,
  type TierRequest,
} from '@cuckcode/model-routing';
import { admitFrontier, FRONTIER_SESSION_CAP, requestTier, type FrontierUse } from '../loop/tiers.ts';
import type { ModelChoice } from '../loop/request.ts';
import type { ModelUsage } from '../ports.ts';
import type { AgentSession, ClaudeCodeChoice, EscalationRecord, SubagentSpec, WorkerModel } from '../types.ts';
import type { CrewMember } from './types.ts';
import type { PriceCall } from './meter.ts';

/** How many correction rounds a parent sends one worker before it fixes the work itself or escalates (default). */
export const DEFAULT_CORRECTION_ROUNDS = 2;

/** The rounds a Strong worker must have spent before an escalation from it may open Frontier (its second way in). */
export const FRONTIER_AFTER_STRONG_ROUNDS = 2;

/** One model the catalogue offers, as a refusal lists it ("did you mean…"). */
export interface WorkerCandidate {
  readonly modelId: string;
  readonly displayName: string;
  readonly tier: Tier;
}

/**
 * What the words a parent used resolve to: a model the person's accounts and pools can reach (`exact` false when the
 * match was forgiving, "qwen 3.8" → `fireworks/qwen3p8-coder`: the card then says both), or a refusal with the
 * reachable models nearest to what was asked.
 */
export type WorkerModelMatch =
  | { readonly ok: true; readonly model: WorkerModel; readonly exact: boolean }
  | {
      readonly ok: false;
      /** `unknown`: no model by that name; `unreachable`: known, but none of the person's accounts or pools serves it. */
      readonly reason: 'unknown' | 'unreachable';
      readonly near: readonly WorkerCandidate[];
    }
  | {
      readonly ok: false;
      /** Known and served, but governance closes it here (a blocked vendor, the AI policy): `blocked` says why. */
      readonly reason: 'blocked';
      readonly blocked: string;
      readonly near: readonly WorkerCandidate[];
    };

/** The host's resolver (the catalogue plus the person's accounts and pools). */
export type ResolveWorkerModel = (
  asked: string,
  context: { readonly sessionId: string; readonly signal: AbortSignal },
) => Promise<WorkerModelMatch>;

/** The named model of a spec, or null when the ladder and the router decide. */
export const workerOf = (spec: SubagentSpec | null): WorkerModel | null => spec?.worker ?? null;

/** The Claude Code session a parent chose for a subagent (its model and effort), or null for this app's agent. */
export const claudeCodeOf = (spec: SubagentSpec | null): ClaudeCodeChoice | null => spec?.claudeCode ?? null;

/**
 * Whether the parent decides after each round: a named model, a Claude Code session it chose, or an escalation it
 * chose (by model or by tier only). The ladder then neither assigns nor climbs it.
 */
export const parentDecides = (spec: SubagentSpec | null): boolean =>
  workerOf(spec) !== null || claudeCodeOf(spec) !== null || (spec?.escalation ?? null) !== null;

/**
 * A Claude Code subagent's model line (its card): what the parent picked, or Claude Code's defaults where it picked
 * none (`harness: 'claude-code'` alone). Server text, like the router's reasons.
 */
export const claudeCodeReason = (choice: ClaudeCodeChoice): string =>
  `Claude Code (${choice.model ?? 'its default model'}, ${choice.effort ?? 'default'} effort): chosen by the parent`;

/** The card's line for a worker on the project's default worker model (`WorkerModel.projectDefault`). */
export const PROJECT_DEFAULT_REASON = 'the project’s default worker model';

/** A named worker's model line (its card and its calls' recorded reason). Server text, like the router's reasons. */
export const workerReason = (worker: WorkerModel): string =>
  worker.projectDefault === true
    ? `${worker.displayName}: ${PROJECT_DEFAULT_REASON}`
    : worker.asked === worker.displayName || worker.asked === worker.modelId
      ? `${worker.displayName}: named by the parent`
      : `${worker.displayName} (asked as "${worker.asked}"): named by the parent`;

/**
 * The tier a parent-decided worker's calls ask for, with the line its card shows: its named model's tier, else the
 * tier its escalation asked for; null for any other session.
 */
export function workerTierOf(spec: SubagentSpec | null): TierRequest | null {
  const worker = workerOf(spec);
  if (worker !== null) {
    // A model above the router's tier carries the parent's written reason (`admitNamedWorker`) in `spec.tier`.
    const why = spec?.tier?.reason?.trim() ?? '';
    return { tier: worker.tier, reason: why === '' ? workerReason(worker) : `${workerReason(worker)}: ${why}` };
  }
  const escalation = spec?.escalation ?? null;
  return escalation === null
    ? null
    : { tier: escalation.toTier, reason: `${escalation.toTier}: escalated by the parent: ${escalation.reason}` };
}

/** The runtime's `tier` hook for a parent-decided worker (`workerTierOf` of its session's spec). */
export const workerTier = (session: AgentSession): TierRequest | null => workerTierOf(session.subagent);

/** The model and effort a named worker's calls ask for; null for any other session. */
export function workerModelChoice(session: AgentSession): ModelChoice | null {
  const worker = workerOf(session.subagent);
  return worker === null ? null : { modelId: worker.modelId, effort: worker.effort };
}

/** The routing hooks a host gives the runtime, with a named worker's choice in front (the "parent decides" hook). */
export interface RoutingHooks {
  readonly tier: (session: AgentSession) => TierRequest | null;
  readonly modelChoice?: (session: AgentSession) => ModelChoice;
}

/** Puts a named worker's tier and model in front of the host's own hooks; every other session reads them unchanged. */
export function withParentDecides(hooks: RoutingHooks): Required<RoutingHooks> {
  const modelChoice = hooks.modelChoice;
  return {
    tier: (session) => workerTier(session) ?? hooks.tier(session),
    modelChoice: (session) => workerModelChoice(session) ?? modelChoice?.(session) ?? { modelId: null, effort: null },
  };
}

/** The Frontier budget an escalation draws on when the host passes none: every way in open, the session cap only. */
export const DEFAULT_ESCALATION_FRONTIER: FrontierBudget = {
  period: 'day',
  maxCostUsd: null,
  maxCalls: null,
  entries: ['person', 'strong-failed-twice', 'large-plan'],
};

export interface EscalationInput {
  /** The worker that had the task: its tier (null before its first call) and how many rounds it ran. */
  readonly from: {
    readonly subagentId: string;
    readonly modelId: string | null;
    readonly tier: Tier | null;
    readonly rounds: number;
  };
  /** The stronger model the parent named (its tier decides), or the tier it asked for. */
  readonly to: { readonly modelId: string | null; readonly tier: Tier };
  readonly reason: string;
  /** The person asked for Frontier for this task (its `person` way in). */
  readonly personFrontier: boolean;
  /** Frontier use so far and the budget it draws on (the session cap, the organisation's period budget). */
  readonly frontier: { readonly use: FrontierUse; readonly budget: FrontierBudget; readonly sessionCap?: number };
}

export type EscalationDecision =
  { readonly ok: true; readonly record: EscalationRecord } | { readonly ok: false; readonly reason: string };

/**
 * A parent's escalation, through the escalation chart (Fast → Standard → Strong → Frontier, A2.32): it always needs a
 * written reason (it is recorded on the card); it goes to a tier at or above the worker's (a same-tier model is a
 * stronger pick within the tier); a tier above follows `requestTier`'s rule; Frontier only by a person, or after a
 * Strong worker failed its rounds (`strong-failed-twice`: two rounds or more), and within its cap (`admitFrontier`).
 */
export function decideEscalation(input: EscalationInput): EscalationDecision {
  const reason = input.reason.trim();
  if (reason === '') return { ok: false, reason: 'an escalation needs a written reason' };
  const fromTier = input.from.tier;
  if (fromTier !== null && compareTiers(input.to.tier, fromTier) < 0)
    return { ok: false, reason: `an escalation goes up: ${input.to.tier} is below the worker's ${fromTier}` };
  let frontierEntry: FrontierEntry | null = null;
  if (input.to.tier === 'frontier') {
    frontierEntry = input.personFrontier
      ? 'person'
      : fromTier === 'strong' && input.from.rounds >= FRONTIER_AFTER_STRONG_ROUNDS
        ? 'strong-failed-twice'
        : null;
    if (frontierEntry === null)
      return {
        ok: false,
        reason: `frontier opens to a person, or after a strong worker spent ${String(FRONTIER_AFTER_STRONG_ROUNDS)} rounds`,
      };
    const { use, budget, sessionCap = FRONTIER_SESSION_CAP } = input.frontier;
    const admitted = admitFrontier(frontierEntry, use, budget, sessionCap);
    if (!admitted.ok) return { ok: false, reason: admitted.reason };
  }
  return {
    ok: true,
    record: {
      fromSubagentId: input.from.subagentId,
      fromModelId: input.from.modelId,
      fromTier,
      toModelId: input.to.modelId,
      toTier: input.to.tier,
      reason,
      frontierEntry,
    },
  };
}

export interface NamedWorkerInput {
  /** The tier the router gives the task (`routeTask` over its role): the chart's baseline. */
  readonly routed: DifficultyEstimate;
  /** The model the parent named. */
  readonly to: WorkerModel;
  /** The parent's written reason for it, or null. */
  readonly reason: string | null;
  /**
   * The person's own message asked for this model (or for Frontier): their pick needs no reason from the parent, and
   * it is Frontier's `person` way in.
   */
  readonly personFrontier: boolean;
  readonly frontier: { readonly use: FrontierUse; readonly budget: FrontierBudget; readonly sessionCap?: number };
}

export type NamedWorkerDecision =
  | {
      readonly ok: true;
      /** What the card records beside the model (the reason for a tier above the router's), or null. */
      readonly recorded: TierRequest | null;
    }
  | { readonly ok: false; readonly reason: string };

/** The card's reason when the person named a model above the router's tier themselves. */
export const PERSON_PICKED_REASON = 'the person asked for this model';

/**
 * A NEW worker on a named model goes through the same chart as an escalation, so naming a stronger model is never a
 * way around it: at or below the router's tier it is the parent's to pick; above it the parent writes its reason
 * (`requestTier`), unless the person named that model themselves. Frontier is never started on the parent's say-so (a
 * fresh worker has failed nothing yet, so only the person's own request opens it), and within its cap
 * (`admitFrontier`).
 */
export function admitNamedWorker(input: NamedWorkerInput): NamedWorkerDecision {
  const frontier = input.to.tier === 'frontier';
  if (frontier && !input.personFrontier)
    return {
      ok: false,
      reason:
        'frontier is not started outright: it opens when the person names that model themselves, or by an ' +
        'escalation after a strong worker failed two rounds',
    };
  const written = input.reason?.trim() ?? '';
  const reason = written === '' && input.personFrontier ? PERSON_PICKED_REASON : written;
  const decided = requestTier(input.routed, { tier: input.to.tier, reason }, frontier ? 'person' : null);
  if (!decided.ok) return { ok: false, reason: decided.reason };
  if (frontier) {
    const { use, budget, sessionCap = FRONTIER_SESSION_CAP } = input.frontier;
    const admitted = admitFrontier('person', use, budget, sessionCap);
    if (!admitted.ok) return { ok: false, reason: admitted.reason };
  }
  const above = compareTiers(input.to.tier, input.routed.tier) > 0;
  return { ok: true, recorded: above ? { tier: input.to.tier, reason } : null };
}

/** Whether a parent-decided worker runs on Frontier (its every call then counts against the session's cap). */
export const onFrontier = (spec: SubagentSpec | null): boolean => workerTierOf(spec)?.tier === 'frontier';

/** Tokens a worker's own calls used (cache reads and writes are input). */
export interface TokenCount {
  readonly input: number;
  readonly output: number;
}

export const tokensOf = (usage: ModelUsage): TokenCount => ({
  input: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
  output: usage.outputTokens,
});

/**
 * The session's worker spend against an estimate of the parent doing the work alone: the workers' own tokens priced
 * at the parent's model. An estimate, said as one: the parent alone would skip the briefs but read and write the same
 * work. Null when the session has no parent-decided worker.
 */
export interface WorkerSpend {
  /** Parent-decided workers in the session. */
  readonly workers: number;
  readonly workerCostUsd: number;
  /** Worker calls whose price was unknown: the spend is then a floor. */
  readonly unpricedCalls: number;
  /** The parent's model (its last call), or null before it made one. */
  readonly parentModelId: string | null;
  /** The same tokens on the parent's model, or null when that model has no known price or is not known yet. */
  readonly parentAloneUsd: number | null;
}

export interface WorkerSpendMember {
  /** A parent-decided worker (`parentDecides`): a named model or an escalation. */
  readonly decided: boolean;
  readonly ownCostUsd: number;
  readonly unpricedOwn: number;
  readonly usage: ModelUsage;
}

const sumUsage = (usages: readonly ModelUsage[]): ModelUsage =>
  usages.reduce(
    (sum, usage) => ({
      inputTokens: sum.inputTokens + usage.inputTokens,
      outputTokens: sum.outputTokens + usage.outputTokens,
      cacheReadTokens: sum.cacheReadTokens + usage.cacheReadTokens,
      cacheWriteTokens: sum.cacheWriteTokens + usage.cacheWriteTokens,
    }),
    { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  );

export function workerSpendOf(
  members: readonly WorkerSpendMember[],
  parentModelId: string | null,
  price: PriceCall,
): WorkerSpend | null {
  const workers = members.filter((member) => member.decided);
  if (workers.length === 0) return null;
  const usage = sumUsage(workers.map((member) => member.usage));
  return {
    workers: workers.length,
    workerCostUsd: workers.reduce((sum, member) => sum + member.ownCostUsd, 0),
    unpricedCalls: workers.reduce((sum, member) => sum + member.unpricedOwn, 0),
    parentModelId,
    parentAloneUsd: parentModelId === null ? null : price(parentModelId, usage),
  };
}

/**
 * A parent-decided worker's card fields, the one mapping both crews' cards read (the server's `SubagentNode.worker`
 * and the browser runtime's crew bar): its named model and the words it was asked by, its rounds, its escalation and
 * its tokens. Null for a subagent the ladder routes.
 */
export interface WorkerCard {
  readonly namedModelId: string | null;
  readonly displayName: string | null;
  readonly asked: string | null;
  readonly rounds: number;
  readonly escalation: EscalationRecord | null;
  readonly tokens: TokenCount;
}

export function workerCardOf(
  member: Pick<CrewMember, 'worker' | 'escalation' | 'rounds' | 'tokens'>,
): WorkerCard | null {
  if (member.worker === null && member.escalation === null) return null;
  return {
    namedModelId: member.worker?.modelId ?? null,
    displayName: member.worker?.displayName ?? null,
    asked: member.worker?.asked ?? null,
    rounds: member.rounds,
    escalation: member.escalation,
    tokens: member.tokens,
  };
}
