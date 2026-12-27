/**
 * Which tier a subagent runs on, and the one line its crew card gives for it (A2.33 over A2.32's router). The ROUTER
 * decides from the task's signals (`routeTask`: its kind from the subagent's role, the paths its lane claims, failures
 * so far); a parent asking for another tier goes through `requestTier` (lower is always fine, higher needs its written
 * reason, Frontier one of its three ways in). The decision is the routing record: the tier each model call asks for
 * and the reason the card shows come from the same place, so the card never says why a model it did not use was
 * picked.
 */
import type { DifficultyEstimate, FrontierEntry, Tier, TierRequest } from '@cuckcode/model-routing';
import { requestTier, routeTask, type TaskKind, type TaskSignals } from '../loop/tiers.ts';
import type { SubagentRole, SubagentSpec } from '../types.ts';

/** The kind of work each role does (the rows of the design's tier table). */
export const ROLE_KIND: Readonly<Record<SubagentRole, TaskKind>> = {
  explorer: 'explore',
  coder: 'feature',
  verifier: 'verify',
  researcher: 'research',
  designer: 'feature',
  reviewer: 'review-routine',
};

/** What the router knows about a subagent's task beyond its spec (the plan's paths, the tripwires' hot paths). */
export interface SubagentSignals {
  readonly paths?: readonly string[];
  readonly hotPaths?: readonly string[];
  readonly failures?: TaskSignals['failures'];
  readonly personPick?: Tier | null;
  /** How Frontier was opened to this task, when it was. */
  readonly frontierEntry?: FrontierEntry | null;
}

export interface SubagentRouting {
  /** The router's own estimate (before the parent's request). */
  readonly routed: DifficultyEstimate;
  /** The tier its model calls ask for. */
  readonly tier: Tier;
  /** What its model calls send (`ModelRequest.tier`): the tier, with the reason recorded beside it. */
  readonly request: TierRequest;
  /** The crew card's line: why this tier. */
  readonly reason: string;
}

/** The routing record for one subagent. */
export function routeSubagent(spec: SubagentSpec, signals: SubagentSignals = {}): SubagentRouting {
  const routed = routeTask({
    kind: ROLE_KIND[spec.role],
    paths: signals.paths ?? [],
    hotPaths: signals.hotPaths ?? [],
    failures: signals.failures ?? {},
    personPick: signals.personPick ?? null,
  });
  const decision = requestTier(routed, spec.tier, signals.frontierEntry ?? null);
  if (!decision.ok) {
    // A request the router refused: it runs at the router's tier, and the card says both.
    const reason = `${routed.reason} (${decision.reason})`;
    return { routed, tier: routed.tier, request: { tier: routed.tier, reason }, reason };
  }
  const asked = decision.recorded.reason;
  const reason = decision.tier === routed.tier || asked === null ? routed.reason : `${decision.tier}: ${asked}`;
  return { routed, tier: decision.tier, request: { tier: decision.tier, reason }, reason };
}

/** The crew's `explainModel`: the card's line from the routing record. */
export function explainSubagentModel(spec: SubagentSpec, signals?: SubagentSignals): string {
  return routeSubagent(spec, signals).reason;
}
