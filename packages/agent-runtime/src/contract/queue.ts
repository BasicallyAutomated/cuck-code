/**
 * The durable queue and parking (A2b.1, DESIGN.md § Long-horizon › Additions 1: "agent work is a durable queue with a
 * budget, not a live request. A deploy or crash resumes it from its last finished step. When it needs a human it
 * parks and notifies"). The contract only: the queue's implementation is lane cc28's.
 *
 * A RUN is one unit of queued agent work (a session's next turn, an automation's step, a subagent). It moves
 *   queued → running → (parked → resumed → running)* → done | failed
 * and a restart finds every `running` run whose lease expired and puts it back to `queued` from its last finished
 * step (`QueuePort.recover`); it never runs a step twice on its own (the journal's rule, A2.4).
 */
import type { LedgerContext } from '../types.ts';

export const RUN_STATES = ['queued', 'running', 'parked', 'resumed', 'failed', 'done'] as const;
export type RunState = (typeof RUN_STATES)[number];

/**
 * Why a run is waiting (§ Long-horizon, § AI spend › Strict by default): its own budget is spent, its strict account
 * pool is used up (never quietly borrowing another company's account), one account is at its vendor's limit, a person
 * has to answer (a permission prompt, a question batch, a review), or no machine can take it now.
 */
export type ParkReason =
  | { readonly kind: 'budget'; readonly spentUsd: number; readonly capUsd: number }
  | {
      readonly kind: 'strict_pool_used_up';
      readonly poolId: string;
      /** When the earliest account in the pool frees up, ms since the epoch; null when unknown. */
      readonly until: number | null;
    }
  | { readonly kind: 'account_limit'; readonly accountId: string; readonly until: number | null }
  | {
      readonly kind: 'waiting_on_person';
      /** The attention inbox item that holds the ask (./questions.ts `AttentionItem`). */
      readonly attentionId: string;
      readonly personId: string | null;
    }
  | { readonly kind: 'machine_busy'; readonly machineId: string | null; readonly position: number | null };

export type ParkReasonKind = ParkReason['kind'];

export const PARK_REASON_KINDS = [
  'budget',
  'strict_pool_used_up',
  'account_limit',
  'waiting_on_person',
  'machine_busy',
] as const satisfies readonly ParkReasonKind[];

/** What a queued run does when it runs. */
export type RunWork =
  | { readonly kind: 'turn'; readonly sessionId: string; readonly input: string }
  | { readonly kind: 'subagent'; readonly sessionId: string; readonly parentSessionId: string }
  | { readonly kind: 'automation_step'; readonly automationRunId: string; readonly stepId: string };

export interface RunBudget {
  readonly maxCostUsd: number | null;
  readonly maxWallMs: number | null;
}

export interface QueuedRun {
  readonly id: string;
  readonly projectId: string;
  readonly work: RunWork;
  readonly state: RunState;
  readonly ledger: LedgerContext;
  readonly budget: RunBudget;
  /** Set while `parked`. */
  readonly parked: ParkReason | null;
  /** The last finished step (a turn's step index, an automation step id): where a resume starts. */
  readonly checkpoint: string | null;
  /** Higher runs first; ties by `enqueuedAt`. */
  readonly priority: number;
  readonly attempts: number;
  /** Why it failed (developer-facing, never secrets); null otherwise. */
  readonly error: string | null;
  readonly enqueuedAt: number;
  readonly updatedAt: number;
}

export interface RunLease {
  readonly runId: string;
  /** Who holds it (an engine process); a lease is renewed by `heartbeat` and expires at `expiresAt`. */
  readonly holder: string;
  readonly expiresAt: number;
}

/** Durable queued agent work, one implementation per profile (server: the old hosted database; local: SQLite). */
export interface QueuePort {
  enqueue(run: {
    readonly projectId: string;
    readonly work: RunWork;
    readonly ledger: LedgerContext;
    readonly budget: RunBudget;
    readonly priority?: number;
  }): Promise<QueuedRun>;
  /** Takes the next `queued` or `resumed` run for `holder` (compare-and-swap), or null when none is ready. */
  claim(holder: string, options: { readonly leaseMs: number }): Promise<{ run: QueuedRun; lease: RunLease } | null>;
  heartbeat(lease: RunLease, options: { readonly leaseMs: number; readonly checkpoint?: string }): Promise<RunLease>;
  park(lease: RunLease, reason: ParkReason): Promise<QueuedRun>;
  /** A parked run becomes `resumed` (the answer arrived, the pool freed up) and is claimable again. */
  resume(runId: string, options: { readonly by: 'person' | 'system'; readonly note?: string }): Promise<QueuedRun>;
  complete(lease: RunLease): Promise<QueuedRun>;
  fail(lease: RunLease, error: string): Promise<QueuedRun>;
  get(runId: string): Promise<QueuedRun | null>;
  list(filter: {
    readonly projectId?: string;
    readonly states?: readonly RunState[];
    readonly limit: number;
  }): Promise<readonly QueuedRun[]>;
  /** After a restart: every `running` run whose lease expired goes back to `queued`; answers how many. */
  recover(now: number): Promise<number>;
}

/** The transitions the queue allows; anything else is refused (`QueuePort` implementations hold this table). */
export const RUN_TRANSITIONS = {
  queued: ['running', 'failed'],
  running: ['parked', 'done', 'failed', 'queued'],
  parked: ['resumed', 'failed'],
  resumed: ['running', 'failed'],
  failed: [],
  done: [],
} as const satisfies Readonly<Record<RunState, readonly RunState[]>>;

export function canMove(from: RunState, to: RunState): boolean {
  return (RUN_TRANSITIONS[from] as readonly RunState[]).includes(to);
}
