/**
 * The check budget's view helpers (A2b.16): costs in dollars with enough digits for cheap calls, and the parts of a
 * plan's "why" line (the crew card's). Pure.
 */
import type {
  CheckKind,
  CheckKindSpendView,
  CheckPlanView,
  CheckRiskReasonView,
} from '../../../../api/contract/index.ts';

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

export const formatCheckCost = (amount: number): string => usd.format(amount);

export type SpendLine =
  | { readonly kind: 'notMeasured' }
  | { readonly kind: 'unpriced'; readonly names: readonly string[] }
  | { readonly kind: 'cost'; readonly cost: number; readonly calls: number; readonly floor: boolean };

/** What a kind's spend says: not measured, all unpriced (named), or a cost (a floor when some calls are unpriced). */
export function spendLine(spend: CheckKindSpendView): SpendLine {
  if (!spend.measured) return { kind: 'notMeasured' };
  if (spend.costUsd === null) return { kind: 'unpriced', names: spend.unpriced };
  return { kind: 'cost', cost: spend.costUsd, calls: spend.calls, floor: spend.unpricedCalls > 0 };
}

const REASON_CODES = new Set([
  'tripwire',
  'sensitive_path',
  'many_files',
  'some_files',
  'large_change',
  'earlier_failures',
  'risky_action',
  'classifier',
  'small_change',
]);

export type ReasonCode =
  | 'tripwire'
  | 'sensitive_path'
  | 'many_files'
  | 'some_files'
  | 'large_change'
  | 'earlier_failures'
  | 'risky_action'
  | 'classifier'
  | 'small_change';

/** The reasons worth showing: those at the plan's own risk level, at most two, known codes only. */
export function topReasons(plan: CheckPlanView): (CheckRiskReasonView & { readonly code: ReasonCode })[] {
  return plan.reasons
    .filter((reason): reason is CheckRiskReasonView & { readonly code: ReasonCode } => REASON_CODES.has(reason.code))
    .filter((reason) => reason.level === plan.risk)
    .slice(0, 2);
}

export interface PlanParts {
  readonly runs: readonly { readonly kind: CheckKind; readonly requiredBy: string | null }[];
  readonly skips: readonly CheckKind[];
}

export function planParts(plan: CheckPlanView): PlanParts {
  return {
    runs: plan.checks
      .filter((check) => check.run)
      .map((check) => ({ kind: check.kind, requiredBy: check.required ? check.requiredBy : null })),
    skips: plan.checks.filter((check) => !check.run).map((check) => check.kind),
  };
}

export const REQUIRED_BY = new Set(['push', 'deploy', 'fullAccess', 'proof']);
