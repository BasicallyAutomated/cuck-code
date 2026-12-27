/**
 * The check planner (A2b.16): for one task, which extra checks run and why. It reads the resolved switches
 * (./presets.ts) and the task's risk (./risk.ts):
 *
 *  - `on` runs, `off` skips, `auto` runs when the task's risk reaches the kind's threshold (AUTO_THRESHOLD);
 *  - a check a risky action (push, deploy, Full access) or the task's line proof requires ALWAYS runs, whatever the
 *    switch says: the planner can add checks, it can never take a required one away (REQUIRED_BY);
 *  - mutation testing only has something to do when the task added tests; without them it is skipped and says so;
 *  - the plan carries its reasons, which the crew card shows ("why").
 *
 * Pure: the plan is a value. A host records it (server/features/check-budget) and its check ports read it.
 */
import { CHECK_KINDS, type CheckKind } from './kinds.ts';
import type { CheckPreset, CheckSwitch, ResolvedCheckBudget } from './presets.ts';
import {
  assessRisk,
  maxRisk,
  riskRank,
  type RiskLevel,
  type RiskReason,
  type RiskyAction,
  type TaskRisk,
  type TaskSignals,
} from './risk.ts';

/** The lowest risk at which an `auto` switch runs its check. */
export const AUTO_THRESHOLD = {
  reviewer: 'medium',
  verifierDepth: 'medium',
  mutation: 'medium',
  ladderReview: 'high',
  planCritic: 'medium',
  research: 'high',
  supervisor: 'medium',
} as const satisfies Readonly<Record<CheckKind, RiskLevel>>;

/** The checks each risky action requires (§ Choosing the model: "reviewer checks on risky actions … stay on Standard"). */
export const REQUIRED_BY = {
  push: ['reviewer'],
  deploy: ['reviewer', 'verifierDepth'],
  fullAccess: ['reviewer', 'supervisor'],
} as const satisfies Readonly<Record<RiskyAction, readonly CheckKind[]>>;

export type CheckDecisionCause =
  'switch_on' | 'switch_off' | 'auto_risk' | 'auto_low_risk' | 'required_action' | 'required_proof' | 'nothing_to_test';

export interface PlannedCheck {
  readonly kind: CheckKind;
  readonly run: boolean;
  /** A proof or a risky action needs it: never skipped, whatever the switch. */
  readonly required: boolean;
  readonly switch: CheckSwitch;
  readonly cause: CheckDecisionCause;
  /** The risky action or proof that requires it, when one does. */
  readonly requiredBy: string | null;
}

export interface CheckPlan {
  readonly taskId: string;
  readonly preset: CheckPreset;
  readonly risk: TaskRisk;
  readonly checks: readonly PlannedCheck[];
}

function requirement(kind: CheckKind, signals: TaskSignals): { cause: CheckDecisionCause; by: string } | null {
  for (const action of signals.riskyActions) {
    if ((REQUIRED_BY[action] as readonly CheckKind[]).includes(kind)) return { cause: 'required_action', by: action };
  }
  if (signals.proofRequires.includes(kind)) return { cause: 'required_proof', by: 'proof' };
  return null;
}

/** Plans the task's checks. `extraRisk` is a Fast classifier's answer: it can only raise the level. */
export function planChecks(
  taskId: string,
  budget: ResolvedCheckBudget,
  signals: TaskSignals,
  extraRisk: RiskReason | null = null,
): CheckPlan {
  const assessed = assessRisk(signals);
  const risk: TaskRisk =
    extraRisk === null || riskRank(extraRisk.level) <= riskRank(assessed.level)
      ? assessed
      : { level: maxRisk(assessed.level, extraRisk.level), reasons: [...assessed.reasons, extraRisk] };
  const checks = CHECK_KINDS.map((kind): PlannedCheck => {
    const value = budget.switches[kind];
    const required = requirement(kind, signals);
    if (required !== null)
      return { kind, run: true, required: true, switch: value, cause: required.cause, requiredBy: required.by };
    if (kind === 'mutation' && !signals.addsTests && value !== 'off')
      return { kind, run: false, required: false, switch: value, cause: 'nothing_to_test', requiredBy: null };
    if (value === 'on')
      return { kind, run: true, required: false, switch: value, cause: 'switch_on', requiredBy: null };
    if (value === 'off')
      return { kind, run: false, required: false, switch: value, cause: 'switch_off', requiredBy: null };
    const runs = riskRank(risk.level) >= riskRank(AUTO_THRESHOLD[kind]);
    return {
      kind,
      run: runs,
      required: false,
      switch: value,
      cause: runs ? 'auto_risk' : 'auto_low_risk',
      requiredBy: null,
    };
  });
  return { taskId, preset: budget.preset, risk, checks };
}

export const plannedRuns = (plan: CheckPlan, kind: CheckKind): boolean =>
  plan.checks.find((check) => check.kind === kind)?.run === true;

/**
 * The crew card's one line, in plain English for logs and the AI tool (the card itself renders the same parts
 * through the copy catalog): "Balanced · high risk (tripwire t-sink) · runs reviewer, verifierDepth · skips research".
 */
export function planSummary(plan: CheckPlan): string {
  const top = plan.risk.reasons.filter((reason) => reason.level === plan.risk.level).slice(0, 2);
  const why = top.map((reason) => `${reason.code.replace(/_/g, ' ')} ${reason.detail}`).join(', ');
  const runs = plan.checks
    .filter((check) => check.run)
    .map((check) => (check.required ? `${check.kind} (required by ${check.requiredBy ?? ''})` : check.kind));
  const skips = plan.checks.filter((check) => !check.run).map((check) => check.kind);
  return [
    `${plan.preset} · ${plan.risk.level} risk (${why})`,
    `runs ${runs.length === 0 ? 'none' : runs.join(', ')}`,
    `skips ${skips.length === 0 ? 'none' : skips.join(', ')}`,
  ].join(' · ');
}
