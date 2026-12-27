/**
 * The ledger's reads: rows (an admin of this app sees every row; a manager their CURRENT organisation's, never another's,
 * accounts phase 3b; anyone else their own) and the per-account report with
 * the mis-billed flag. A row is MIS-BILLED when its account is not in the pool that applies to its work now (or, when
 * the row says it borrowed, in the pool that pool names). The check is the pure `isMisbilled` of
 * @cuckcode/model-routing, so the report and the verifier share one rule.
 */
import { isMisbilled, type Pool } from '@cuckcode/model-routing';
import {
  LEDGER_EXPORT_MAX_ROWS,
  LEDGER_EXPORT_MIME,
  ledgerCsv,
  systemOf,
  type LedgerExportQuery,
} from '../../../src/api/contract/index.ts';
import type {
  AccountReport,
  AccountReportRow,
  LedgerHop,
  LedgerPage,
  LedgerQuery,
  LedgerRow,
} from '../../../src/api/contract/index.ts';
import { validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { sql, type Selectable, type SqlBool } from 'kysely';
import { envPayerOf } from '../accounts/env-accounts.ts';
import { applicablePools, type AccountsEnv, type Actor } from '../accounts/service.ts';
import { spendLedgerDb, type SpendLedgerTables } from './repo.ts';
import { systemCaseSql } from './systems-sql.ts';

/** A row as read: the ledger's columns plus the outside engines' (`reported_by`, `billed`; server/features/engines). */
type Row = Selectable<SpendLedgerTables['ai_ledger']>;

const MAX_LIMIT = 100;

function poolsFor(
  cache: Map<string, Promise<Pool[]>>,
  env: AccountsEnv,
  actor: Actor,
  projectId: string | null,
): Promise<Pool[]> {
  const key = projectId ?? '';
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const loaded = applicablePools(env, actor, projectId);
  cache.set(key, loaded);
  return loaded;
}

async function flag(env: AccountsEnv, actor: Actor, rows: readonly Row[]): Promise<LedgerRow[]> {
  const cache = new Map<string, Promise<Pool[]>>();
  const out: LedgerRow[] = [];
  for (const row of rows) {
    // An environment account's row names it only in its hops (no `ai_accounts` row to reference): read from there.
    const accountId = row.account_id ?? envPayerOf(row);
    // A manager cannot see another person's own pool, so a row billed through it cannot be judged here: not flagged.
    const misbilled =
      accountId === null || row.outcome !== 'ok' || (row.pool_level === 'person' && row.user_id !== actor.userId)
        ? false
        : (env.decide?.isMisbilled ?? isMisbilled)(
            { accountId, borrowed: row.borrowed },
            await poolsFor(cache, env, { ...actor, userId: row.user_id }, row.project_id),
          );
    out.push({
      id: row.id,
      at: row.created_at.toISOString(),
      userId: row.user_id,
      projectId: row.project_id,
      accountId,
      accountLabel: row.account_label,
      modelId: row.model_id,
      role: row.role as LedgerRow['role'],
      tier: row.tier,
      feature: row.feature,
      outcome: row.outcome,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
      costGap: row.cost_gap,
      poolLevel: row.pool_level,
      poolPosition: row.pool_position,
      borrowed: row.borrowed,
      hops: row.hops as readonly LedgerHop[],
      misbilled,
      sessionId: row.session_id,
      taskId: row.task_id,
      contextKind: row.context_kind,
      reportedBy: row.reported_by,
      billed: row.billed,
      system: systemOf(row.role, row.feature, row.reported_by),
      cacheReadTokens: row.cache_read_tokens,
      cacheWriteTokens: row.cache_write_tokens,
    });
  }
  return out;
}

/** A page cursor: the last row's time and id (an older cursor carries the time alone). */
function cursorOf(cursor: string): { readonly at: Date; readonly id: string | null } {
  const [time = '', id, extra] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const at = new Date(time);
  if (Number.isNaN(at.getTime()) || extra !== undefined || (id !== undefined && !isUuid(id)))
    throw validation('That page cursor is not valid.');
  return { at, id: id ?? null };
}

type Filters = Omit<LedgerQuery, 'limit' | 'before' | 'misbilledOnly'>;

/**
 * The rows `actor` may read (2026-12-04): an admin of this app every row, a manager their current organisation's,
 * anyone else their own.
 */
function readableRows(env: AccountsEnv, actor: Actor) {
  const q = spendLedgerDb(env.db).selectFrom('ai_ledger').selectAll();
  if (actor.admin === true) return q;
  return actor.manager ? q.where('org_id', '=', actor.orgId) : q.where('user_id', '=', actor.userId);
}

/** The rows `actor` may read (`readableRows`), with the Spending tab's filters. */
function filteredRows(env: AccountsEnv, actor: Actor, query: Filters) {
  let q = readableRows(env, actor);
  if (query.accountId !== undefined) q = q.where('account_id', '=', query.accountId);
  if (query.projectId !== undefined) q = q.where('project_id', '=', query.projectId);
  if (query.sessionId !== undefined) q = q.where('session_id', '=', query.sessionId);
  if (query.role !== undefined) q = q.where('role', '=', query.role);
  if (query.feature !== undefined) q = q.where('feature', '=', query.feature);
  if (query.model !== undefined) q = q.where('model_id', '=', query.model);
  if (query.from !== undefined) q = q.where('created_at', '>=', new Date(query.from));
  if (query.to !== undefined) q = q.where('created_at', '<', new Date(query.to));
  // The same ordered rule systemOf walks, as SQL (./systems-sql.ts): a page is never short for a filter in TypeScript.
  const system = query.system;
  if (system !== undefined) q = q.where(sql<SqlBool>`${systemCaseSql()} = ${system}`);
  return q;
}

export async function listLedger(env: AccountsEnv, actor: Actor, query: LedgerQuery): Promise<LedgerPage> {
  const limit = Math.min(Math.max(Math.trunc(query.limit), 1), MAX_LIMIT);
  const before = query.before === undefined ? null : cursorOf(query.before);
  let q = filteredRows(env, actor, query);
  // Keyset on (created_at, id), both descending: rows written in the same millisecond are never skipped at a page edge.
  if (before !== null) {
    const { at, id } = before;
    q = q.where((eb) =>
      id === null
        ? eb('created_at', '<', at)
        : eb.or([eb('created_at', '<', at), eb.and([eb('created_at', '=', at), eb('id', '<', id)])]),
    );
  }
  const rows = await q
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(limit + 1)
    .execute();
  const page = rows.slice(0, limit);
  let flagged = await flag(env, actor, page);
  if (query.misbilledOnly === true) flagged = flagged.filter((row) => row.misbilled);
  const last = page[page.length - 1];
  return {
    rows: flagged,
    nextCursor:
      rows.length > limit && last !== undefined
        ? Buffer.from(`${last.created_at.toISOString()}|${last.id}`).toString('base64url')
        : null,
  };
}

/**
 * Every call matching the filters as CSV (LEDGER_CSV_HEADER), newest first. Refused past `maxRows` (the contract's
 * LEDGER_EXPORT_MAX_ROWS; a proof passes a small one) rather than cut short: a file missing calls would read as all.
 */
export async function exportLedger(
  env: AccountsEnv,
  actor: Actor,
  query: LedgerExportQuery,
  maxRows: number = LEDGER_EXPORT_MAX_ROWS,
): Promise<{ readonly bytes: Uint8Array; readonly type: string }> {
  const { format: _format, ...filters } = query;
  const rows = await filteredRows(env, actor, filters)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(maxRows + 1)
    .execute();
  if (rows.length > maxRows)
    throw validation(`More than ${String(maxRows)} calls match: narrow the period or the filters.`);
  return { bytes: new TextEncoder().encode(ledgerCsv(await flag(env, actor, rows))), type: LEDGER_EXPORT_MIME };
}

/** Per-account totals with which projects used each, and how many rows were borrowed or mis-billed. */
export async function accountReport(env: AccountsEnv, actor: Actor): Promise<AccountReport> {
  // Rows with no account id too: an environment account's name it in their hops (`flag` reads it from there).
  const rows = await readableRows(env, actor).where('outcome', '=', 'ok').execute();
  const flagged = await flag(env, actor, rows);
  const byAccount = new Map<string, { label: string; rows: LedgerRow[] }>();
  for (const row of flagged) {
    if (row.accountId === null) continue;
    const entry = byAccount.get(row.accountId) ?? { label: row.accountLabel ?? '', rows: [] };
    entry.rows.push(row);
    byAccount.set(row.accountId, entry);
  }
  const sum = (values: readonly (number | null)[]): number | null => {
    const known = values.filter((value): value is number => value !== null);
    return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
  };
  const accounts: AccountReportRow[] = [...byAccount.entries()].map(([accountId, { label, rows: list }]) => {
    const byProject = new Map<string | null, LedgerRow[]>();
    for (const row of list) byProject.set(row.projectId, [...(byProject.get(row.projectId) ?? []), row]);
    return {
      accountId,
      label,
      requests: list.length,
      costUsd: sum(list.map((row) => row.costUsd)),
      unpricedRequests: list.filter((row) => row.costUsd === null).length,
      borrowedRequests: list.filter((row) => row.borrowed).length,
      misbilledRequests: list.filter((row) => row.misbilled).length,
      byProject: [...byProject.entries()].map(([projectId, projectRows]) => ({
        projectId,
        requests: projectRows.length,
        costUsd: sum(projectRows.map((row) => row.costUsd)),
      })),
    };
  });
  accounts.sort((a, b) => a.label.localeCompare(b.label));
  return { accounts, generatedAt: env.now().toISOString() };
}
