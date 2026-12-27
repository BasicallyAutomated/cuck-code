/** The ledger's table and its one writer. The ledger only grows: the app role holds select and insert, nothing else. */
import type { LedgerContext, LedgerContextKind } from '@cuckcode/agent-runtime';
import type { BillingReason, HopRecord, Role, Tier } from '@cuckcode/model-routing';
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { enqueueLedgerSpend, inLedgerTransaction, vendorOf } from './hub-spend.ts';
import { withReplyTag } from './reply-scope.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type LedgerTables = {
  ai_ledger: {
    id: string;
    org_id: string;
    user_id: string;
    project_id: string | null;
    account_id: string | null;
    account_label: string | null;
    model_id: string | null;
    role: string | null;
    tier: Tier | null;
    feature: string | null;
    outcome: 'ok' | 'failed' | 'parked';
    input_tokens: Generated<number>;
    output_tokens: Generated<number>;
    cost_usd: string | null;
    cost_gap: string | null;
    pool_level: 'project' | 'organization' | 'person' | 'server' | null;
    pool_owner_id: string | null;
    pool_position: number | null;
    borrowed: Generated<boolean>;
    hops: unknown;
    created_at: Date;
    context: unknown;
    context_kind: LedgerContextKind | null;
    session_id: string | null;
    task_id: string | null;
    /** Migration 0004: the call's latency, its error code, and the cached parts of `input_tokens`. */
    latency_ms: number | null;
    error_code: string | null;
    cache_read_tokens: Generated<number>;
    cache_write_tokens: Generated<number>;
  };
};

export type LedgerDb = Kysely<CoreTables & LedgerTables>;
export const ledgerDb = (db: Kysely<CoreTables>): LedgerDb => db.$extendTables<LedgerTables>();

/** The ledger as the reads see it (the list, the export, the spend report): with the outside engines' columns (server/features/engines/migrations). */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type SpendLedgerTables = {
  ai_ledger: LedgerTables['ai_ledger'] & {
    reported_by: 'claude-code' | 'opencode' | 'codex' | null;
    billed: boolean;
  };
};

export const spendLedgerDb = (db: Kysely<CoreTables>): Kysely<CoreTables & SpendLedgerTables> =>
  db.$extendTables<SpendLedgerTables>();

export interface LedgerInsert {
  readonly id: string;
  readonly orgId: string;
  readonly userId: string;
  readonly projectId: string | null;
  readonly role: Role;
  readonly feature: string | null;
  readonly outcome: 'ok' | 'failed' | 'parked';
  readonly accountId: string | null;
  readonly accountLabel: string | null;
  readonly modelId: string | null;
  readonly tier: Tier | null;
  /** Why this account was chosen; null when no account was (a parked or failed call). */
  readonly reason: BillingReason | null;
  readonly hops: readonly HopRecord[];
  /** Every input token the model read: fresh, cache read and cache write (the two below are parts of it). */
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  /** From the call's start to its last event; absent (null) when no vendor was called. */
  readonly latencyMs?: number | null;
  /** A short machine code on a row that did not answer (`timeout`, `no-account` …); absent (null) on an answer. */
  readonly errorCode?: string | null;
  readonly costUsd: number | null;
  readonly costGap: string | null;
  readonly at: Date;
  /** The agent context the call was for (A2.35); absent on calls that are not an agent's. */
  readonly context?: LedgerContext | null;
}

/**
 * A row just written, as the listeners of `onLedgerInserted` get it: the insert, when it was written, and its cost
 * split as the Spending tab splits it (billed `costUsd`, or a subscription's `equivalentUsd`; null: no price).
 */
export interface LedgerInserted extends LedgerInsert {
  readonly orgId: string;
  readonly createdAt: Date;
  /** Billed cost; null when the call has no price OR is not billed (a subscription's cost is `equivalentUsd`). */
  readonly costUsd: number | null;
  /** A subscription's (not billed) cost; null when billed or unpriced. Both null: the call has no price. */
  readonly equivalentUsd: number | null;
  /** An outside engine that reported the cost itself; null when this server measured it. */
  readonly reportedBy: 'claude-code' | 'opencode' | 'codex' | null;
  readonly billed: boolean;
}

export type LedgerInsertListener = (row: LedgerInserted) => void;

const listeners = new Set<LedgerInsertListener>();

/**
 * Hears every ledger row once it is written (the spend limits' running totals, server/features/spend-limits). A
 * row written inside a caller's transaction is announced when the write returns, before that transaction commits.
 * Returns the unsubscribe. A listener that throws is skipped: a ledger write never fails for one.
 */
export function onLedgerInserted(listener: LedgerInsertListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Announces a written row to every `onLedgerInserted` listener (the two writers: here and the engines' sink). */
export function notifyLedgerInserted(row: LedgerInserted): void {
  for (const listener of [...listeners]) {
    try {
      listener(row);
    } catch {
      // A listener's own failure is its own (it keeps its state); the ledger row is written either way.
    }
  }
}

/** The session a context rolls up to (a subagent's and a reviewer check's is their session's), and its task. */
export function contextColumns(context: LedgerContext | null | undefined): {
  readonly context: string | null;
  readonly context_kind: LedgerContextKind | null;
  readonly session_id: string | null;
  readonly task_id: string | null;
} {
  if (context === null || context === undefined)
    return { context: null, context_kind: null, session_id: null, task_id: null };
  return {
    // The reply the call was made for, when it runs inside one (./reply-scope.ts): its message's calls are then exact.
    context: JSON.stringify(withReplyTag(context)),
    context_kind: context.kind,
    session_id: 'sessionId' in context ? context.sessionId : null,
    task_id: context.kind === 'task' ? context.taskId : null,
  };
}

/**
 * Writes one ledger row and, in the same transaction, its spend row for a paired hub when the row is priced and the
 * organisation is mapped (./hub-spend.ts, ledger P.8).
 */
export async function insertLedgerRow(db: Kysely<CoreTables>, row: LedgerInsert): Promise<void> {
  await inLedgerTransaction(db, async (trx) => {
    await writeLedgerRow(trx, row);
    const columns = contextColumns(row.context);
    await enqueueLedgerSpend(trx, {
      ledgerRowId: row.id,
      orgId: row.orgId,
      userId: row.userId,
      outcome: row.outcome,
      vendor: vendorOf(row.modelId),
      modelId: row.modelId,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      costUsd: row.costUsd,
      basis: 'price-table',
      feature: row.feature,
      projectId: row.projectId,
      sessionId: columns.session_id,
      taskId: columns.task_id,
      at: row.at,
    });
  });
  notifyLedgerInserted({ ...row, createdAt: row.at, equivalentUsd: null, reportedBy: null, billed: true });
}

async function writeLedgerRow(db: Kysely<CoreTables>, row: LedgerInsert): Promise<void> {
  await ledgerDb(db)
    .insertInto('ai_ledger')
    .values({
      id: row.id,
      org_id: row.orgId,
      user_id: row.userId,
      project_id: row.projectId,
      account_id: row.accountId,
      account_label: row.accountLabel,
      model_id: row.modelId,
      role: row.role,
      tier: row.tier,
      feature: row.feature,
      outcome: row.outcome,
      input_tokens: row.inputTokens,
      output_tokens: row.outputTokens,
      cost_usd: row.costUsd === null ? null : String(row.costUsd),
      cost_gap: row.costGap,
      pool_level: row.reason === null ? null : poolLevelOf(row.reason.poolLevel),
      pool_owner_id: row.reason?.poolOwnerId ?? null,
      pool_position: row.reason?.poolPosition ?? null,
      borrowed: row.reason?.borrowed ?? false,
      hops: JSON.stringify(row.hops),
      created_at: row.at,
      latency_ms: row.latencyMs ?? null,
      error_code: row.errorCode ?? null,
      cache_read_tokens: row.cacheReadTokens ?? 0,
      cache_write_tokens: row.cacheWriteTokens ?? 0,
      ...contextColumns(row.context),
    })
    .execute();
}

function poolLevelOf(level: string): 'project' | 'organization' | 'person' | 'server' | null {
  return level === 'project' || level === 'organization' || level === 'person' || level === 'server' ? level : null;
}
