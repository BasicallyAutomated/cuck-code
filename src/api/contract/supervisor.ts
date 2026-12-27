/**
 * The supervisor's findings and actions (A2b.8) and the spend tripwire (A2b.13), DESIGN.md § The supervisor and
 * § Harness ideas 16. The light a card shows is agents.ts `SupervisorSignal` (green, amber, red); this file is what
 * lies behind it. The runtime's shapes are packages/agent-runtime/src/contract/supervisor.ts; the supervisor is lane
 * cc31's. Contract only (W3 round 2, lane cc27).
 */
import type { SupervisorSignal } from './agents.ts';
import type { Id, IsoTimestamp } from './common.ts';

export type SupervisorSignalKind =
  'queue_stuck' | 'stalled' | 'looping' | 'unanswered_prompt' | 'budget_burn' | 'drifting';

export type SupervisorTarget =
  | { readonly kind: 'session'; readonly sessionId: Id }
  | { readonly kind: 'subagent'; readonly sessionId: Id; readonly subagentId: Id }
  | { readonly kind: 'automation'; readonly automationRunId: Id }
  | { readonly kind: 'task'; readonly taskId: Id };

/** What the supervisor saw: a mechanical check, or the cheap model's judgment against the goal. */
export interface SupervisorFinding {
  readonly kind: SupervisorSignalKind;
  readonly target: SupervisorTarget;
  /** One line (server text). */
  readonly evidence: string;
  readonly source: 'mechanical' | 'judgment';
  readonly at: IsoTimestamp;
}

/** The escalation ladder, in order. */
export type SupervisorAction =
  | { readonly kind: 'nudge'; readonly message: string }
  | { readonly kind: 'restart_from_checkpoint'; readonly checkpointId: Id | null }
  | { readonly kind: 'stronger_model'; readonly fromModelId: string | null; readonly toModelId: string }
  | { readonly kind: 'pause'; readonly reason: string }
  | { readonly kind: 'reassign'; readonly toPersonId: Id | null; readonly notify: readonly Id[] };

export type SupervisorActionKind = SupervisorAction['kind'];

/** One step the supervisor took, written on the session and sent to the attention inbox. */
export interface SupervisorEvent {
  readonly id: Id;
  readonly finding: SupervisorFinding;
  readonly action: SupervisorAction;
  readonly health: SupervisorSignal;
  readonly at: IsoTimestamp;
}

/** The hub's spend jumped well above its normal rate: agents paused, admins told. */
export interface SpendTripwireEvent {
  readonly type: 'spend_tripwire.paused';
  readonly id: Id;
  readonly scope: { readonly kind: 'hub' } | { readonly kind: 'organization'; readonly orgId: Id };
  readonly rateUsdPerHour: number;
  readonly baselineUsdPerHour: number;
  readonly factor: number;
  readonly windowMs: number;
  readonly pausedRuns: number;
  readonly at: IsoTimestamp;
  // What tripped it and what it stopped (spend tripwire research 2026-12-02); absent on an event of the old hosted hub.
  /** The rule that tripped (null: the old rule, factor x the normal rate). */
  readonly rule?: { readonly windowMinutes: number; readonly maxUsd: number } | null;
  /** Billed spend in the rule's window (what counts), and the subscriptions' equivalent spend apart (never counts). */
  readonly billedUsd?: number;
  readonly equivalentUsd?: number;
  /** Who spent it, most first: ids, labels and dollars only. */
  readonly contributors?: readonly SpendTripwireContributor[];
  /** The live turns it stopped (each to send again), apart from the queued runs it parked (`pausedRuns`). */
  readonly stoppedTurns?: readonly { readonly sessionId: Id; readonly title: string }[];
}

/** One source of a trip's billed spend: a session (its title), or a feature with no session (its key). */
export interface SpendTripwireContributor {
  readonly sessionId: Id | null;
  readonly label: string;
  /** The account that paid, by its label; null when the rows name none. */
  readonly accountLabel: string | null;
  readonly usd: number;
}
