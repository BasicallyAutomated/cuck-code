/**
 * The trust-policy engine: given the policies that apply and an action, what happens (`execute`, `ask`, `dry_run`) and
 * why. Pure and shared: the mock backend and the reference server (server/features/approvals) evaluate with this
 * exact function, so the app's "what would happen" panel and the server's enforcement cannot disagree.
 *
 * Precedence (most specific wins, docs/recipes/connect-an-approvals-backend.md › Policies):
 *  1. a user's own policy beats the organisation's for the same subject;
 *  2. the subject: `tool` › `plugin` / `automation` / `assistant` / `agent` (the requester itself) › `model` ›
 *     `default`;
 *  3. inside the chosen policy, a tool override beats its level;
 *  4. spend cap, rate cap and quiet hours only ever TIGHTEN (`autonomous` / `ask_risky` → ask); nothing loosens
 *     `dry_run`. With no policy at all the built-in default is `ask_risky`.
 *
 * The coding permission modes are one policy source: PERMISSION_MODE_LEVELS maps each onto a level, and
 * PERMISSION_ACTION_RISK each kind of coding action onto a risk.
 */
import type {
  ApprovalEffect,
  ApprovalRequester,
  ApprovalRisk,
  ApprovalScope,
  TrustLevel,
  TrustReason,
} from './approval-requests.ts';
import { isLowRisk } from './approval-requests.ts';
import type { TrustEvaluation, TrustPolicy, TrustQuietHours, TrustSubject } from './approvals.ts';
import type { PermissionAction, PermissionDecision, PermissionMode } from './agent-parts.ts';

/** The level when no policy applies. */
export const DEFAULT_TRUST_LEVEL: TrustLevel = 'ask_risky';

/** How specific each subject kind is (higher wins). */
const SUBJECT_RANK: Readonly<Record<TrustSubject['kind'], number>> = {
  default: 0,
  model: 1,
  agent: 2,
  assistant: 2,
  automation: 2,
  plugin: 2,
  tool: 3,
};

/** The action being evaluated, and what the caps need to know. */
export interface TrustAction {
  readonly requester: ApprovalRequester;
  readonly tool: string;
  readonly risk: ApprovalRisk;
  /** Its spend, if it spends (compared with a cap in the same currency only). */
  readonly spend?: { readonly amountMicros: number; readonly currency: string };
  /** How many actions this requester ran unasked in the rate cap's window (the server counts; 0 when unknown). */
  readonly recentCount?: number;
  /** When (quiet hours). */
  readonly at: Date;
}

/** Whether `policy` applies to `action` at all. */
export function policyApplies(policy: TrustPolicy, action: TrustAction): boolean {
  const { subject } = policy;
  switch (subject.kind) {
    case 'default':
      return true;
    case 'tool':
      return subject.id === action.tool;
    case 'model':
      return action.requester.model !== undefined && subject.id === action.requester.model;
    case 'agent':
    case 'assistant':
    case 'automation':
    case 'plugin':
      return subject.id === action.requester.id;
  }
}

/** The policy that governs `action` (null: none applies, the built-in default does). */
export function governingPolicy(policies: readonly TrustPolicy[], action: TrustAction): TrustPolicy | null {
  let best: TrustPolicy | null = null;
  let bestRank = -1;
  for (const policy of policies) {
    if (!policyApplies(policy, action)) continue;
    const rank = SUBJECT_RANK[policy.subject.kind] * 2 + (policy.scope === 'user' ? 1 : 0);
    if (rank > bestRank) {
      best = policy;
      bestRank = rank;
    }
  }
  return best;
}

/** Minutes since midnight of `at` in `timeZone` (an unknown zone reads as UTC). */
function minutesIn(at: Date, timeZone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at);
  } catch {
    return at.getUTCHours() * 60 + at.getUTCMinutes();
  }
  const read = (type: 'hour' | 'minute') => Number(parts.find((part) => part.type === type)?.value ?? '0');
  return read('hour') * 60 + read('minute');
}

const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/u;

/** `HH:MM` → minutes since midnight (null when malformed). */
export function parseClock(value: string): number | null {
  const match = HH_MM.exec(value);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

/** Whether `at` falls inside the quiet hours (a window may wrap midnight: 22:00–07:00). */
export function inQuietHours(quiet: TrustQuietHours, at: Date): boolean {
  const start = parseClock(quiet.start);
  const end = parseClock(quiet.end);
  if (start === null || end === null || start === end) return false;
  const now = minutesIn(at, quiet.timeZone);
  return start < end ? now >= start && now < end : now >= start || now < end;
}

const evaluation = (
  outcome: TrustEvaluation['outcome'],
  level: TrustLevel,
  policy: TrustPolicy | null,
  reason: TrustReason,
): TrustEvaluation => ({ outcome, level, policyId: policy?.id ?? null, reason });

/** What happens to `action` under `policies` (every policy the requester's user and organisation have). */
export function evaluateTrust(policies: readonly TrustPolicy[], action: TrustAction): TrustEvaluation {
  const policy = governingPolicy(policies, action);
  const override = policy?.toolOverrides.find((entry) => entry.tool === action.tool);
  const level = override?.level ?? policy?.level ?? DEFAULT_TRUST_LEVEL;
  const levelReason: TrustReason = override !== undefined ? 'tool_override' : policy === null ? 'no_policy' : 'ask_all';

  if (level === 'dry_run') return evaluation('dry_run', level, policy, override ? 'tool_override' : 'dry_run');
  if (level === 'ask_all') return evaluation('ask', level, policy, levelReason);
  if (level === 'ask_risky' && !isLowRisk(action.risk)) {
    return evaluation('ask', level, policy, override ? 'tool_override' : 'risky');
  }
  // Runs unasked unless a cap or the quiet hours tighten it.
  if (policy !== null) {
    const cap = policy.spendCap;
    if (cap !== null && action.spend !== undefined) {
      if (action.spend.currency !== cap.currency || action.spend.amountMicros > cap.amountMicros) {
        return evaluation('ask', level, policy, 'spend_cap');
      }
    }
    if (policy.rateCap !== null && (action.recentCount ?? 0) >= policy.rateCap.count) {
      return evaluation('ask', level, policy, 'rate_cap');
    }
    if (policy.quietHours !== null && inQuietHours(policy.quietHours, action.at)) {
      return evaluation('ask', level, policy, 'quiet_hours');
    }
  }
  const reason: TrustReason = override ? 'tool_override' : level === 'autonomous' ? 'autonomous' : 'risky';
  return evaluation('execute', level, policy, policy === null ? 'no_policy' : reason);
}

/**
 * The coding permission modes as trust levels (packages/tool-host: plan / ask / acceptEdits / auto / bypass): plan
 * proposes only, ask asks every time, acceptEdits runs edits (low risk) and asks for commands and repository changes,
 * auto asks only what the reviewer escalates (so, as a level, the risky ones), bypass runs everything.
 */
export const PERMISSION_MODE_LEVELS: Readonly<Record<PermissionMode, TrustLevel>> = {
  plan: 'dry_run',
  ask: 'ask_all',
  acceptEdits: 'ask_risky',
  auto: 'ask_risky',
  bypass: 'autonomous',
};

/** A coding action's risk: edits are low (undoable, checkpointed); running programs and changing history are not. */
export const PERMISSION_ACTION_RISK: Readonly<Record<PermissionAction, ApprovalRisk>> = {
  edit: 'low',
  execute: 'medium',
  vcs: 'medium',
};

/** A coding permission answer as an approval decision (and back: PermissionPrompt draws through the approval card). */
export const PERMISSION_DECISION_ACTIONS: Readonly<
  Record<PermissionDecision, { readonly effect: ApprovalEffect; readonly scope: ApprovalScope }>
> = {
  allow_once: { effect: 'approve', scope: 'once' },
  allow_session: { effect: 'approve', scope: 'session' },
  deny: { effect: 'reject', scope: 'once' },
};
