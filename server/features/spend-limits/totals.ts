/**
 * What each limit has counted in its current window: a running total per limit and window, so a model call's check
 * reads no SUM of its own.
 *
 *   first use        one SUM over the ledger for the limit's scope and window
 *   each new row     added in place (../ledger/repo.ts › onLedgerInserted, both writers: billing and the engines)
 *   every 30 s       read again from the ledger (`RE_READ_MS`): a row written by another process, a row written inside
 *                    a transaction that rolled back, or a row the listener heard twice is corrected by then
 *
 * The caches belong to one app (keyed by the app's sealing key, `SpendApp.key`), so two apps in one process (two test
 * servers) never read each other's limits. The insert listener cannot tell which app wrote a row, so a row is added to
 * every app's matching total; the re-read corrects the other app's within 30 s (only tests run two apps at once).
 * Several processes on one database (the hosted build) can each overshoot by up to 30 s of the others' spend: stated
 * on the Spending tab, accepted (design 2026-11-25).
 *
 * What a limit counts (src/api/contract/spend.ts › SpendLimitProgress): billed cost, subscription-equivalent cost
 * apart, input + output tokens of every call (failed and parked ones too: a failed stream still used tokens), and the
 * answered calls with no price, never as $0.
 */
import { sql, type Kysely, type RawBuilder } from 'kysely';
import { systemOf, type SpendLimitScopeKind, type SpendLimitWindow } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { onLedgerInserted, type LedgerInserted } from '../ledger/repo.ts';
import { systemCaseSql } from '../ledger/systems-sql.ts';
import { readLimits, windowOf, type SpendLimitRow } from './repo.ts';

/** How long a running total (and an organisation's list of limits) is trusted before it is read again. */
export const RE_READ_MS = 30_000;

/** One app: its database handle, its identity (the sealing key: one per app) and its clock. */
export interface SpendApp {
  readonly db: Kysely<CoreTables>;
  readonly key: object;
  readonly now: () => Date;
}

export interface WindowTotals {
  readonly billedUsd: number;
  readonly equivalentUsd: number;
  readonly tokens: number;
  readonly unpricedCalls: number;
  readonly unpricedTokens: number;
}

export interface LimitScope {
  readonly orgId: string;
  readonly scopeKind: SpendLimitScopeKind;
  readonly scopeId: string | null;
  readonly window: SpendLimitWindow;
}

interface Running {
  scope: LimitScope;
  start: number;
  end: number;
  totals: WindowTotals;
  readAt: number;
  /** Settles when the first SUM is in: a check arriving meanwhile waits for it rather than reading a zero. */
  ready: Promise<void>;
}

interface AppCache {
  readonly totals: Map<string, Running>;
  readonly limits: Map<string, { rows: readonly SpendLimitRow[]; readAt: number }>;
}

const caches = new WeakMap<object, AppCache>();
const live = new Set<WeakRef<AppCache>>();
let listening = false;

function cacheOf(app: SpendApp): AppCache {
  let cache = caches.get(app.key);
  if (cache === undefined) {
    cache = { totals: new Map(), limits: new Map() };
    caches.set(app.key, cache);
    live.add(new WeakRef(cache));
  }
  if (!listening) {
    listening = true;
    onLedgerInserted(added);
  }
  return cache;
}

/** Whether a ledger row counts toward a scope (the same columns the SUM reads). */
export function rowInScope(scope: LimitScope, row: LedgerInserted): boolean {
  if (row.orgId !== scope.orgId) return false;
  switch (scope.scopeKind) {
    case 'app':
      return true;
    case 'project':
      return row.projectId === scope.scopeId;
    case 'system':
      return systemOf(row.role, row.feature, row.reportedBy) === scope.scopeId;
    case 'model':
      return row.modelId === scope.scopeId;
    case 'account':
      return row.accountId === scope.scopeId;
  }
}

const unpriced = (row: LedgerInserted): boolean =>
  row.outcome === 'ok' && row.costUsd === null && row.equivalentUsd === null;

function added(row: LedgerInserted): void {
  const at = row.createdAt.getTime();
  for (const ref of live) {
    const cache = ref.deref();
    if (cache === undefined) {
      live.delete(ref);
      continue;
    }
    for (const running of cache.totals.values()) {
      if (at < running.start || at >= running.end || !rowInScope(running.scope, row)) continue;
      const tokens = row.inputTokens + row.outputTokens;
      const t = running.totals;
      running.totals = {
        billedUsd: t.billedUsd + (row.costUsd ?? 0),
        equivalentUsd: t.equivalentUsd + (row.equivalentUsd ?? 0),
        tokens: t.tokens + tokens,
        unpricedCalls: t.unpricedCalls + (unpriced(row) ? 1 : 0),
        unpricedTokens: t.unpricedTokens + (unpriced(row) ? tokens : 0),
      };
    }
  }
}

function scopeCondition(scope: Pick<LimitScope, 'scopeKind' | 'scopeId'>): RawBuilder<unknown> {
  switch (scope.scopeKind) {
    case 'app':
      return sql`1 = 1`;
    case 'project':
      return sql`project_id = ${scope.scopeId}`;
    case 'system':
      return sql`${systemCaseSql()} = ${scope.scopeId}`;
    case 'model':
      return sql`model_id = ${scope.scopeId}`;
    case 'account':
      return sql`account_id = ${scope.scopeId}`;
  }
}

/** One SUM over the ledger: what the scope counted in [from, to). */
export async function sumOf(
  db: Kysely<CoreTables>,
  scope: Pick<LimitScope, 'orgId' | 'scopeKind' | 'scopeId'>,
  from: Date,
  to: Date,
): Promise<WindowTotals> {
  const unpricedRow = sql`cost_usd is null and outcome = 'ok'`;
  const result = await sql<{
    billed: number | string | null;
    equivalent: number | string | null;
    tokens: number | string | null;
    unpriced_calls: number | string | null;
    unpriced_tokens: number | string | null;
  }>`
    select
      cast(sum(case when cost_usd is not null and billed = ${true} then cost_usd else 0 end) as text) as billed,
      cast(sum(case when cost_usd is not null and billed = ${false} then cost_usd else 0 end) as text) as equivalent,
      sum(input_tokens + output_tokens) as tokens,
      sum(case when ${unpricedRow} then 1 else 0 end) as unpriced_calls,
      sum(case when ${unpricedRow} then input_tokens + output_tokens else 0 end) as unpriced_tokens
      from ai_ledger
     where org_id = ${scope.orgId} and created_at >= ${from} and created_at < ${to}
       and ${scopeCondition(scope)}`.execute(db);
  const row = result.rows[0];
  return {
    billedUsd: Number(row?.billed ?? 0),
    equivalentUsd: Number(row?.equivalent ?? 0),
    tokens: Number(row?.tokens ?? 0),
    unpricedCalls: Number(row?.unpriced_calls ?? 0),
    unpricedTokens: Number(row?.unpriced_tokens ?? 0),
  };
}

/** What `limitId` (of `scope`) counted in the window `now` is in: from the running total, read again after 30 s. */
export async function totalsFor(app: SpendApp, limitId: string, scope: LimitScope): Promise<WindowTotals> {
  const cache = cacheOf(app);
  const now = app.now();
  const { start, end } = windowOf(scope.window, now);
  const running = cache.totals.get(limitId);
  if (
    running?.start === start.getTime() &&
    running.scope.scopeKind === scope.scopeKind &&
    running.scope.scopeId === scope.scopeId &&
    now.getTime() - running.readAt < RE_READ_MS
  ) {
    await running.ready;
    return running.totals;
  }
  // The entry exists (with the window it reads) before the SUM, so a row written meanwhile is not lost from it.
  const entry: Running = {
    scope,
    start: start.getTime(),
    end: end.getTime(),
    totals: { billedUsd: 0, equivalentUsd: 0, tokens: 0, unpricedCalls: 0, unpricedTokens: 0 },
    readAt: now.getTime(),
    ready: Promise.resolve(),
  };
  const read = sumOf(app.db, scope, start, end).then((totals) => {
    entry.totals = totals;
  });
  entry.ready = read.catch(() => undefined);
  cache.totals.set(limitId, entry);
  try {
    await read;
  } catch (error) {
    if (cache.totals.get(limitId) === entry) cache.totals.delete(limitId);
    throw error;
  }
  return entry.totals;
}

/** The organisation's own limits (rows of spend_limits), read again after 30 s or after a change here. */
export async function limitsOf(app: SpendApp, orgId: string): Promise<readonly SpendLimitRow[]> {
  const cache = cacheOf(app);
  const now = app.now().getTime();
  const held = cache.limits.get(orgId);
  if (held !== undefined && now - held.readAt < RE_READ_MS) return held.rows;
  const rows = await readLimits(app.db, orgId);
  cache.limits.set(orgId, { rows, readAt: now });
  return rows;
}

/** A limit was created, changed, resumed or removed: the next check reads the list and its total again. */
export function forgetLimits(app: Pick<SpendApp, 'key'>, orgId: string, limitId?: string): void {
  const cache = caches.get(app.key);
  if (cache === undefined) return;
  cache.limits.delete(orgId);
  if (limitId !== undefined) cache.totals.delete(limitId);
}
