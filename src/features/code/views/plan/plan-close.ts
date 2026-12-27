/**
 * Closing a plan, the person's half (2026-11-29: the person moves on to another feature in the same chat):
 * which plan is still open, which of its steps are open, and what the approval bar says while a plan holds the work
 * (waiting for approval, stopped for re-approval, or a change it refused). Pure over the served plan.
 */
import type { CodePlan, CodePlanDocumentStep } from '../../../../api/contract/index.ts';

/** A plan that ended (finished, or closed by the person) holds nothing and offers no Close. */
export const planEnded = (plan: Pick<CodePlan, 'status'>): boolean =>
  plan.status === 'done' || plan.status === 'closed';

/** The steps not done or skipped, in plan order: what a close leaves open. */
export function openSteps(plan: Pick<CodePlan, 'document' | 'progress'>): readonly CodePlanDocumentStep[] {
  return plan.document.steps.filter((step) => {
    const mark = plan.progress[step.id];
    return mark !== 'done' && mark !== 'skipped';
  });
}

/**
 * What the approval bar shows:
 *  - `waiting`: a clean plan waits for approval; `cameBack` when it is back after it stopped the work (then it also
 *    offers to set the plan aside);
 *  - `stopped`: the work went beyond the approved plan and waits for the changed plan (`reason`, the deviation's);
 *  - `refused`: the approved plan refused a change (the newest entry on it), until the person keeps the plan
 *    (`dismissed`: that entry's time).
 */
export type PlanBar =
  | { readonly kind: 'waiting'; readonly plan: CodePlan; readonly cameBack: boolean }
  | { readonly kind: 'stopped'; readonly plan: CodePlan; readonly reason: string | null }
  | { readonly kind: 'refused'; readonly plan: CodePlan; readonly reason: string; readonly at: string };

export function planBarOf(plan: CodePlan | null, dismissed: string | null = null): PlanBar | null {
  if (plan === null) return null;
  if (plan.status === 'critiqued' && plan.problems.length === 0)
    return { kind: 'waiting', plan, cameBack: plan.deviations.some((entry) => entry.beyondScope) };
  if (plan.status === 'needs_reapproval')
    return { kind: 'stopped', plan, reason: plan.deviations.findLast((entry) => entry.beyondScope)?.reason ?? null };
  const last = plan.deviations.at(-1);
  if (plan.status === 'approved' && last?.refused === true && last.at !== dismissed)
    return { kind: 'refused', plan, reason: last.reason, at: last.at };
  return null;
}
