/**
 * Each `agent()` step names a tier or a difficulty (A4g.6; DESIGN § Choosing the model › Workflows). The runner
 * refuses a step that names neither, and refuses Frontier inside a loop or a for-each unless the step gives a
 * reason, "because one Fable call repeated 200 times is how a budget disappears". A run also stops at a cap on its
 * Frontier steps (default 3, the session's Frontier cap), which catches a loop a script unrolled by hand.
 */
import type { TaskDifficulty, Tier } from '@cuckcode/model-routing';
import { stepKey } from './needs.ts';
import type { AgentNeed, WorkflowRefusal } from './types.ts';

/** The tier a difficulty maps to (the router's own starting point, before any escalation). */
export const TIER_OF_DIFFICULTY: Readonly<Record<TaskDifficulty, Tier>> = {
  trivial: 'fast',
  routine: 'standard',
  hard: 'strong',
  frontier: 'frontier',
};

/** Frontier steps one run may take before it parks for a person (DESIGN: "each session has a cap … default 3"). */
export const DEFAULT_FRONTIER_CAP = 3;
/** A reason shorter than this is not a reason. */
const MIN_REASON = 8;

export interface TierPolicy {
  readonly frontierCap: number;
}

export type StepTier =
  | { readonly ok: true; readonly tier: Tier; readonly reason: string | null }
  | { readonly ok: false; readonly refusal: WorkflowRefusal };

/**
 * The tier an agent step runs at, or why it may not run. `frontierSoFar` is the run's Frontier steps already
 * granted (cached ones included: they were paid for).
 */
export function stepTier(need: AgentNeed, frontierSoFar: number, policy: TierPolicy): StepTier {
  const key = stepKey(need.path, need.id);
  const tier = need.tier ?? (need.difficulty === null ? null : TIER_OF_DIFFICULTY[need.difficulty]);
  if (tier === null) {
    return {
      ok: false,
      refusal: { code: 'no-tier', stepKey: key, detail: `step ${key} names no tier or difficulty` },
    };
  }
  const reason = need.reason?.trim() ?? '';
  if (tier === 'frontier') {
    if (need.path.length > 0 && reason.length < MIN_REASON) {
      return {
        ok: false,
        refusal: {
          code: 'frontier-in-loop',
          stepKey: key,
          detail: `step ${key} asks for Frontier inside loop ${need.path.map((segment) => segment.id).join(' › ')} without a reason`,
        },
      };
    }
    if (frontierSoFar >= policy.frontierCap) {
      return {
        ok: false,
        refusal: {
          code: 'frontier-budget',
          stepKey: key,
          detail: `this run already took ${String(frontierSoFar)} Frontier steps (cap ${String(policy.frontierCap)})`,
        },
      };
    }
  }
  return { ok: true, tier, reason: reason === '' ? null : reason };
}
