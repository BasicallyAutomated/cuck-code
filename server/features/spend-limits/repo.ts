/**
 * The spend limits' tables (./migrations/0001_spend_limits.sql) and their rows as the contract's `SpendLimit`. A
 * limit's window is the account budget's UTC window (../accounts/repo.ts › windowStart/windowEnd), so a weekly limit
 * and a weekly account budget reset together.
 */
import type { Generated, Kysely } from 'kysely';
import type {
  SpendLimit,
  SpendLimitAction,
  SpendLimitScopeKind,
  SpendLimitWindow,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { windowEnd, windowStart } from '../accounts/repo.ts';

export type SpendEventKind = 'warned' | 'reached' | 'resumed' | 'parked';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type SpendLimitTables = {
  spend_limits: {
    id: string;
    org_id: string;
    scope_kind: SpendLimitScopeKind;
    scope_id: string | null;
    amount_usd: string | number | null;
    amount_tokens: string | number | null;
    limit_window: SpendLimitWindow;
    action: SpendLimitAction;
    warn_pct: Generated<number>;
    include_equivalent: Generated<boolean>;
    enabled: Generated<boolean>;
    resume_until: Date | null;
    created_by: string | null;
    created_at: Date;
    updated_at: Date;
  };
  spend_limit_events: {
    id: string;
    org_id: string;
    limit_id: string;
    kind: SpendEventKind;
    window_start: Date;
    session_id: Generated<string>;
    spent: Generated<string | number>;
    amount: Generated<string | number>;
    created_by: string | null;
    created_at: Date;
  };
};

export type SpendLimitDb = Kysely<CoreTables & SpendLimitTables>;
export const spendLimitDb = (db: Kysely<CoreTables>): SpendLimitDb => db.$extendTables<SpendLimitTables>();

export type SpendLimitRow = Awaited<ReturnType<typeof readLimits>>[number];

export async function readLimits(db: Kysely<CoreTables>, orgId: string) {
  return spendLimitDb(db)
    .selectFrom('spend_limits')
    .selectAll()
    .where('org_id', '=', orgId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

export async function readLimit(db: Kysely<CoreTables>, orgId: string, id: string): Promise<SpendLimitRow | null> {
  const row = await spendLimitDb(db)
    .selectFrom('spend_limits')
    .selectAll()
    .where('org_id', '=', orgId)
    .where('id', '=', id)
    .executeTakeFirst();
  return row ?? null;
}

const numberOrNull = (value: string | number | null): number | null => (value === null ? null : Number(value));

export function toSpendLimit(row: SpendLimitRow): SpendLimit {
  return {
    id: row.id,
    scopeKind: row.scope_kind,
    scopeId: row.scope_id,
    amountUsd: numberOrNull(row.amount_usd),
    amountTokens: numberOrNull(row.amount_tokens),
    window: row.limit_window,
    action: row.action,
    warnPct: row.warn_pct,
    includeEquivalent: row.include_equivalent,
    enabled: row.enabled,
    resumeUntil: row.resume_until?.toISOString() ?? null,
    source: 'limit',
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The UTC window `at` is in: its start and its end (the next start). */
export function windowOf(window: SpendLimitWindow, at: Date): { readonly start: Date; readonly end: Date } {
  const start = windowStart(window, at);
  return { start, end: windowEnd(window, start) };
}

/**
 * Writes an event once per (limit, kind, window, session): true when this call wrote it (the claim), false when it
 * was there already. Two servers, or two calls at once, write it once.
 */
export async function claimEvent(
  db: Kysely<CoreTables>,
  event: {
    readonly id: string;
    readonly orgId: string;
    readonly limitId: string;
    readonly kind: SpendEventKind;
    readonly windowStart: Date;
    readonly sessionId?: string;
    readonly spent: number;
    readonly amount: number;
    readonly createdBy?: string | null;
    readonly at: Date;
  },
): Promise<boolean> {
  const inserted = await spendLimitDb(db)
    .insertInto('spend_limit_events')
    .values({
      id: event.id,
      org_id: event.orgId,
      limit_id: event.limitId,
      kind: event.kind,
      window_start: event.windowStart,
      session_id: event.sessionId ?? '',
      spent: String(event.spent),
      amount: String(event.amount),
      created_by: event.createdBy ?? null,
      created_at: event.at,
    })
    .onConflict((oc) => oc.columns(['limit_id', 'kind', 'window_start', 'session_id']).doNothing())
    .returning('id')
    .executeTakeFirst();
  return inserted !== undefined;
}
