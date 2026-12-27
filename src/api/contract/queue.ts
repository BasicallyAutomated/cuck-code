/**
 * The durable queue and parking, as the app sees it (A2b.1; DESIGN.md § Long-horizon › Additions 1). A run is one unit
 * of queued agent work: a session's next turn, a subagent, an automation step. The runtime's port is
 * `QueuePort` (packages/agent-runtime/src/contract/queue.ts); the queue itself, its endpoints and the "waiting" chip
 * are lane cc28's. Contract only (W3 round 2, lane cc27): no endpoint yet.
 */
import type { Id, IsoTimestamp } from './common.ts';

export type QueuedRunState = 'queued' | 'running' | 'parked' | 'resumed' | 'failed' | 'done';

/** Why a run waits; each says what frees it, so the card can say "until 3:00 PM" or "waiting on you". */
export type ParkReason =
  | { readonly kind: 'budget'; readonly spentUsd: number; readonly capUsd: number }
  | { readonly kind: 'strict_pool_used_up'; readonly poolId: Id; readonly until: IsoTimestamp | null }
  | { readonly kind: 'account_limit'; readonly accountId: Id; readonly until: IsoTimestamp | null }
  | { readonly kind: 'waiting_on_person'; readonly attentionId: Id; readonly personId: Id | null }
  | { readonly kind: 'machine_busy'; readonly machineId: Id | null; readonly position: number | null };

export type ParkReasonKind = ParkReason['kind'];

export type QueuedRunWork =
  | { readonly kind: 'turn'; readonly sessionId: Id }
  | { readonly kind: 'subagent'; readonly sessionId: Id; readonly parentSessionId: Id }
  | { readonly kind: 'automation_step'; readonly automationRunId: Id; readonly stepId: Id };

/** One queued run as a list or a card shows it. */
export interface QueuedRun {
  readonly id: Id;
  readonly projectId: Id;
  readonly work: QueuedRunWork;
  readonly state: QueuedRunState;
  readonly parked: ParkReason | null;
  readonly priority: number;
  readonly attempts: number;
  /** The last finished step a resume starts from; null before any. */
  readonly checkpoint: string | null;
  /** Why it failed (server text, never secrets); null otherwise. */
  readonly error: string | null;
  readonly enqueuedAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}
