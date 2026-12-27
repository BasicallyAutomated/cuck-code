/**
 * Outside engines' costs on the ledger: one row per cost an engine reports (Claude Code: one per model message as it
 * lands, then one settle per result; spend tripwire research 2026-12-02), marked `reported_by` that engine (the
 * server never measured it) and `billed` false on a subscription (the equivalent cost, not billed). A cost the engine
 * did not report is null with the gap named, never a zero. Rows hold ids and counts: no prompt, no answer, no key.
 */
import { randomUUID } from 'node:crypto';
import type { ColumnType, Kysely } from 'kysely';
import type { LedgerContext } from '@cuckcode/agent-runtime';
import type { CoreTables } from '../../core/db/database.ts';
import { enqueueLedgerSpend, inLedgerTransaction, vendorOf } from '../ledger/hub-spend.ts';
import { contextColumns, ledgerDb, notifyLedgerInserted, type LedgerTables } from '../ledger/repo.ts';
import type { ReportedCost, ReportedCostSink } from './relay.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type EngineLedgerTables = {
  ai_ledger: LedgerTables['ai_ledger'] & {
    reported_by: 'claude-code' | 'opencode' | 'codex' | null;
    billed: boolean;
    /** ./migrations/0007: a step of a reply booked as it landed, or the result's settle; null: a whole call. */
    booking: ColumnType<'step' | 'settle' | null, 'step' | 'settle' | null | undefined, 'step' | 'settle' | null>;
  };
};

export interface EngineLedgerScope {
  readonly orgId: string;
  readonly userId: string;
  readonly projectId: string;
  readonly accountLabel: string | null;
  readonly context: LedgerContext;
  readonly now: () => Date;
}

/** The cost gap a row names when the engine reported no cost. */
export const NOT_REPORTED = 'engine-reported-none';

/** One row to write: a whole result (`booking` null, as before), a step as it landed, or a result's settle. */
interface Booking {
  readonly engine: ReportedCost['engine'];
  readonly accountId: string | null;
  readonly modelId: string | null;
  readonly booking: 'step' | 'settle' | null;
  readonly costUsd: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly latencyMs: number | null;
  readonly billed: boolean;
  /** The hub's spend row (ledger P.8), or null: a step sends none, so the hub keeps one row per reply. */
  readonly hub: { readonly costUsd: number | null; readonly inputTokens: number; readonly outputTokens: number } | null;
}

export function ledgerCosts(db: Kysely<CoreTables>, scope: EngineLedgerScope): ReportedCostSink {
  const book = async (row: Booking): Promise<void> => {
    const id = randomUUID();
    const at = scope.now();
    const columns = contextColumns(scope.context);
    // The row's input is every token the engine read: the fresh part (`input_tokens`, a handful with the cache warm)
    // plus what it read from and wrote to the cache, which are kept as its parts.
    const inputTokens = row.inputTokens + row.cacheReadTokens + row.cacheWriteTokens;
    const feature = `engine.${row.engine}`;
    const costGap = row.costUsd === null ? NOT_REPORTED : null;
    // The row and, for a paired hub, its spend row (ledger P.8) in one transaction.
    await inLedgerTransaction(db, async (trx) => {
      await ledgerDb(trx)
        .$extendTables<EngineLedgerTables>()
        .insertInto('ai_ledger')
        .values({
          id,
          org_id: scope.orgId,
          user_id: scope.userId,
          project_id: scope.projectId,
          account_id: row.accountId,
          account_label: scope.accountLabel,
          model_id: row.modelId,
          role: 'coder',
          tier: null,
          feature,
          outcome: 'ok',
          input_tokens: inputTokens,
          output_tokens: row.outputTokens,
          cache_read_tokens: row.cacheReadTokens,
          cache_write_tokens: row.cacheWriteTokens,
          latency_ms: row.latencyMs,
          error_code: null,
          cost_usd: row.costUsd === null ? null : String(row.costUsd),
          cost_gap: costGap,
          pool_level: null,
          pool_owner_id: null,
          pool_position: null,
          hops: '[]',
          created_at: at,
          reported_by: row.engine,
          billed: row.billed,
          booking: row.booking,
          ...columns,
        })
        .execute();
      if (row.hub !== null)
        await enqueueLedgerSpend(trx, {
          ledgerRowId: id,
          orgId: scope.orgId,
          userId: scope.userId,
          outcome: 'ok',
          vendor: vendorOf(row.modelId) ?? (row.engine === 'claude-code' ? 'anthropic' : null),
          modelId: row.modelId,
          inputTokens: row.hub.inputTokens,
          outputTokens: row.hub.outputTokens,
          costUsd: row.hub.costUsd,
          basis: 'engine-reported',
          billed: row.billed,
          feature,
          projectId: scope.projectId,
          sessionId: columns.session_id,
          taskId: columns.task_id,
          at,
        });
    });
    // The spend limits' running totals and the spend tripwire hear each row as it lands (a step mid-reply too); a
    // subscription's as its equivalent.
    notifyLedgerInserted({
      id,
      orgId: scope.orgId,
      userId: scope.userId,
      projectId: scope.projectId,
      role: 'coder',
      feature,
      outcome: 'ok',
      accountId: row.accountId,
      accountLabel: scope.accountLabel,
      modelId: row.modelId,
      tier: null,
      reason: null,
      hops: [],
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      costUsd: row.billed ? row.costUsd : null,
      equivalentUsd: row.billed ? null : row.costUsd,
      costGap,
      at,
      createdAt: at,
      context: scope.context,
      reportedBy: row.engine,
      billed: row.billed,
    });
  };
  return {
    step: (step) => book({ ...step, booking: 'step', latencyMs: null, hub: null }),
    async record(cost: ReportedCost): Promise<void> {
      const cacheRead = cost.cacheReadTokens ?? 0;
      const cacheWrite = cost.cacheWriteTokens ?? 0;
      const whole = {
        costUsd: cost.costUsd,
        inputTokens: cost.inputTokens + cacheRead + cacheWrite,
        outputTokens: cost.outputTokens,
      };
      const common = {
        engine: cost.engine,
        accountId: cost.accountId,
        modelId: cost.modelId,
        billed: cost.billed,
        latencyMs: cost.latencyMs ?? null,
      };
      // Booked per step: the result writes only the rest (it may be negative: the steps' catalogue price can read above
      // what the engine states) with no tokens (the steps hold them), and the hub gets the reply's whole figure once.
      if (cost.bookedUsd !== undefined) {
        await book({
          ...common,
          booking: 'settle',
          costUsd: cost.costUsd === null ? null : cost.costUsd - cost.bookedUsd,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          hub: whole,
        });
        return;
      }
      await book({
        ...common,
        booking: null,
        costUsd: cost.costUsd,
        inputTokens: cost.inputTokens,
        outputTokens: cost.outputTokens,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        hub: whole,
      });
    },
  };
}
