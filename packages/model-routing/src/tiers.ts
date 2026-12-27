/** Tier order and escalation: pure, no I/O. Escalation moves ONE step; Frontier has three ways in (§ Choosing the model). */
import { TIERS, type Tier } from './types.ts';

export const tierRank = (tier: Tier): number => TIERS.indexOf(tier);

/** Negative when `a` is weaker than `b`. */
export const compareTiers = (a: Tier, b: Tier): number => tierRank(a) - tierRank(b);

/** The three ways into Frontier: a person asks, a Strong model failed twice, or the plan is large. */
export type FrontierEntry = 'person' | 'strong-failed-twice' | 'large-plan';

export interface EscalationContext {
  /** Set when one of the three ways in applies; without it the step from Strong to Frontier is refused. */
  readonly frontierEntry?: FrontierEntry;
  /** The strongest tier this work may use (the Frontier cap parks a task above it). */
  readonly cap?: Tier;
}

/**
 * The next stronger tier, one step. Null at the top, at the cap, or when Frontier is not entered by one of its three
 * ways: the caller then fails or parks the task; it never skips a tier.
 */
export function nextStrongerTier(tier: Tier, context: EscalationContext = {}): Tier | null {
  const next = TIERS[tierRank(tier) + 1];
  if (next === undefined) return null;
  if (next === 'frontier' && context.frontierEntry === undefined) return null;
  if (context.cap !== undefined && compareTiers(next, context.cap) > 0) return null;
  return next;
}
