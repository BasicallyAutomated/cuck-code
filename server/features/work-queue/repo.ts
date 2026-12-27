/** The durable queue's table (./migrations/0001_work_runs.sql) and how a row reads as the runtime's QueuedRun. */
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { LedgerContext, ParkReason, QueuedRun, RunBudget, RunState, RunWork } from '@cuckcode/agent-runtime';
import type { CoreTables } from '../../core/db/database.ts';

/** What a run queues when it is done (an automation's outputs after its session's turn). */
export interface FollowUp {
  readonly work: RunWork;
  readonly ledger: LedgerContext;
  readonly dedupeKey: string;
}

/** A jsonb column: read parsed, written as its JSON text. */
type Json<T> = ColumnType<T, string, string>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type WorkQueueTables = {
  work_runs: {
    id: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    work: Json<RunWork>;
    state: RunState;
    ledger: Json<LedgerContext>;
    budget: Json<RunBudget>;
    parked: ColumnType<ParkReason | null, string | null, string | null>;
    named_account_id: string | null;
    checkpoint: string | null;
    result: string | null;
    follow_up: ColumnType<FollowUp | null, string | null, string | null>;
    priority: number;
    attempts: number;
    error: string | null;
    dedupe_key: string | null;
    holder: string | null;
    lease_expires_at: Date | null;
    enqueued_at: Date;
    updated_at: Date;
  };
};

export type WorkQueueDb = Kysely<CoreTables & WorkQueueTables>;
export type WorkRunRow = Selectable<WorkQueueTables['work_runs']>;

export const workQueueDb = (db: Kysely<CoreTables>): WorkQueueDb => db.$extendTables<WorkQueueTables>();

/** jsonb columns: what the old hosted database hands back is already parsed; a string (SQLite, a driver quirk) is parsed here. */
export function json<T>(value: T | string): T {
  return typeof value === 'string' ? (JSON.parse(value) as T) : value;
}

export function toQueuedRun(row: WorkRunRow): QueuedRun {
  return {
    id: row.id,
    projectId: row.project_id,
    work: json(row.work),
    state: row.state,
    ledger: json(row.ledger),
    budget: json(row.budget),
    parked: row.parked === null ? null : json(row.parked),
    checkpoint: row.checkpoint,
    priority: row.priority,
    attempts: row.attempts,
    error: row.error,
    enqueuedAt: row.enqueued_at.getTime(),
    updatedAt: row.updated_at.getTime(),
  };
}

/** Who a run is (who it runs as, what it bills), beside the runtime's view. */
export interface RunOwner {
  readonly userId: string;
  readonly orgId: string | null;
}

export const ownerOfRow = (row: WorkRunRow): RunOwner => ({ userId: row.user_id, orgId: row.org_id });
