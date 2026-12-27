/**
 * The supervisor (A2b.8) and the spend tripwire (A2b.13), DESIGN.md § The supervisor: "the reviewer asks 'is this
 * action safe?'. The supervisor asks 'is this agent actually making progress on its goal?'", and § Harness ideas 16
 * ("spend across the hub suddenly jumping well above its normal rate pauses all agents and notifies admins"). Contract
 * only: the supervisor is lane cc31's.
 */
import type { LedgerContext } from '../types.ts';

/**
 * What the supervisor saw (§ The supervisor › What it checks): `queue_stuck` a task assigned to the AI with no session;
 * `stalled` no events while running; `looping` the same calls or the same error again and again; `unanswered_prompt`
 * a permission prompt nobody answered; `budget_burn` spend climbing with no changes, tests or messages; `drifting` the
 * cheap model's judgment against the goal and the definition of done.
 */
export const SUPERVISOR_SIGNALS = [
  'queue_stuck',
  'stalled',
  'looping',
  'unanswered_prompt',
  'budget_burn',
  'drifting',
] as const;
export type SupervisorSignalKind = (typeof SUPERVISOR_SIGNALS)[number];

export interface SupervisorSignal {
  readonly kind: SupervisorSignalKind;
  /** What the signal is about. */
  readonly target:
    | { readonly kind: 'session'; readonly sessionId: string }
    | { readonly kind: 'subagent'; readonly sessionId: string; readonly subagentId: string }
    | { readonly kind: 'automation'; readonly automationRunId: string }
    | { readonly kind: 'task'; readonly taskId: string };
  /** One line (server text): "no events for 12 minutes", "fs.edit failed 6 times with edit_no_match". */
  readonly evidence: string;
  /** `mechanical` checks run every minute; `judgment` is the cheap model's every 10–15 minutes. */
  readonly source: 'mechanical' | 'judgment';
  readonly at: number;
}

/** What the supervisor does, in escalating order (§ The supervisor › What it does). */
export const SUPERVISOR_ACTIONS = ['nudge', 'restart_from_checkpoint', 'stronger_model', 'pause', 'reassign'] as const;
export type SupervisorActionKind = (typeof SUPERVISOR_ACTIONS)[number];

export type SupervisorAction =
  | { readonly kind: 'nudge'; readonly message: string }
  | { readonly kind: 'restart_from_checkpoint'; readonly checkpointId: string | null }
  | { readonly kind: 'stronger_model'; readonly fromModelId: string | null; readonly toModelId: string }
  | { readonly kind: 'pause'; readonly reason: string }
  | { readonly kind: 'reassign'; readonly toPersonId: string | null; readonly notify: readonly string[] };

/** The traffic light on the Plan node and the session header. */
export type SupervisorHealth = 'green' | 'amber' | 'red';

/** One supervisor step, written on the session and sent to the attention inbox. */
export interface SupervisorEvent {
  readonly id: string;
  readonly signal: SupervisorSignal;
  readonly action: SupervisorAction;
  readonly health: SupervisorHealth;
  /** The supervisor's own model call is billed under `supervisor` (DESIGN § The supervisor). */
  readonly ledger: LedgerContext | null;
  readonly at: number;
}

/** The next step up the ladder from the last one taken (null: nothing taken yet → `nudge`; `reassign` is the top). */
export function nextEscalation(last: SupervisorActionKind | null): SupervisorActionKind {
  if (last === null) return 'nudge';
  const index = SUPERVISOR_ACTIONS.indexOf(last);
  return SUPERVISOR_ACTIONS[Math.min(index + 1, SUPERVISOR_ACTIONS.length - 1)] ?? 'reassign';
}

// ── the spend tripwire (A2b.13) ─────────────────────────────────────────────────────────────────────────

/** The hub's spend jumped well above its normal rate: every agent pauses and admins are told. */
export interface SpendTripwireEvent {
  readonly type: 'spend_tripwire.paused';
  readonly id: string;
  /** `hub` pauses every agent; `organization` one organization's. */
  readonly scope: { readonly kind: 'hub' } | { readonly kind: 'organization'; readonly orgId: string };
  /** US dollars per hour over the trailing window, and the normal rate it is compared with. */
  readonly rateUsdPerHour: number;
  readonly baselineUsdPerHour: number;
  /** The multiple of the baseline that trips it (owner setting). */
  readonly factor: number;
  readonly windowMs: number;
  readonly pausedRuns: number;
  readonly at: number;
}

/** Whether a rate trips the wire: above `factor` × baseline and above an absolute floor (so a quiet hub is not tripped). */
export function tripsSpend(rate: number, baseline: number, factor: number, floorUsdPerHour: number): boolean {
  return rate > floorUsdPerHour && rate > baseline * factor;
}
