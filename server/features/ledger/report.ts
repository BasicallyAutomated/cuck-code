/**
 * The Spending tab's report (src/api/contract/spend.ts › getSpendReport): READ-ONLY over the ledger.
 *
 *  - SQL sums the rows per UTC slot (an hour, or a quarter hour for a zone whose offset is not whole hours) and per
 *    raw `role`, `feature`, `reported_by`, `billed` and `outcome`, plus the grouped column (project, session, model
 *    or account). TypeScript then folds the slots into the viewer's local hours or days and maps the systems
 *    (src/lib/spend-fold.ts: the same fold the mock uses), so daylight saving and `systemOf` are never re-done in SQL.
 *  - Billed cost and subscription-equivalent cost are summed apart (`billed`, server/features/engines); a call with
 *    no price is counted, never $0, and a group with no priced call answers null.
 *  - A manager (`org.manage`) reads the organisation's rows; anyone else only their own.
 *  - An environment account's call names its account only in its hops (no `ai_accounts` row): the account is read
 *    from the answering (last) hop, as the ledger list does (../accounts/env-accounts.ts › envPayerOf).
 */
import { sql, type Kysely, type RawBuilder, type SqlBool } from 'kysely';
import {
  SPEND_NONE_KEY,
  type LedgerOutcome,
  type SpendGroupBy,
  type SpendReport,
  type SpendReportQuery,
} from '../../../src/api/contract/index.ts';
import { foldSpendReport, slotMinutesFor, type SpendSlotRow } from '../../../src/lib/spend-fold.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { Actor } from '../accounts/service.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { sessionsDb } from '../sessions/store.ts';
import { spendLedgerDb } from './repo.ts';

/** The account a row was billed to: its own column, or the answering hop's (an environment account). */
const accountSql = sql<string | null>`coalesce(account_id, case when outcome = 'ok'
  and json_extract(hops, '$[#-1].trigger') is null then json_extract(hops, '$[#-1].accountId') end)`;

/** The grouped column of a dimension (null: the dimension is read from role/feature/reported_by alone). */
function dimensionSql(groupBy: SpendGroupBy): RawBuilder<string | null> | null {
  switch (groupBy) {
    case 'project':
      return sql<string | null>`project_id`;
    case 'session':
      return sql<string | null>`session_id`;
    case 'model':
      return sql<string | null>`model_id`;
    case 'account':
      return accountSql;
    case 'system':
    case 'role':
    case 'feature':
      return null;
  }
}

/** An expression's value as `node:sqlite` gives it (it has no declared type: ../../core/db/sqlite.ts). */
type Aggregate = number | bigint;

interface SlotSum {
  readonly hour: string;
  readonly quarter: Aggregate;
  readonly role: string | null;
  readonly feature: string | null;
  readonly reported_by: string | null;
  readonly billed: number | boolean;
  readonly outcome: LedgerOutcome;
  readonly dimension: string | null;
  readonly label: string | null;
  readonly calls: Aggregate;
  readonly priced: Aggregate;
  readonly cost: Aggregate;
  readonly tokens_in: Aggregate;
  readonly tokens_out: Aggregate;
  readonly cache_read: Aggregate;
  readonly cache_write: Aggregate;
  readonly unpriced_tokens: Aggregate;
}

const MINUTE_MS = 60_000;

/** A filter on a column: a value, or rows with none (`SPEND_NONE_KEY`); null when the filter is not set. */
function matching(column: RawBuilder<string | null>, value: string | undefined): RawBuilder<SqlBool> | null {
  if (value === undefined) return null;
  return value === SPEND_NONE_KEY ? sql<SqlBool>`${column} is null` : sql<SqlBool>`${column} = ${value}`;
}

export async function spendReport(db: Kysely<CoreTables>, actor: Actor, query: SpendReportQuery): Promise<SpendReport> {
  const slotMinutes = slotMinutesFor(query.from, query.to, query.tz);
  const dimension = dimensionSql(query.groupBy);
  // A quarter of the hour (0–3) only when the zone needs it; one slot per hour otherwise.
  const quarter = slotMinutes === 60 ? sql<number>`0` : sql<number>`(cast(substr(created_at, 15, 2) as integer) / 15)`;
  let q = spendLedgerDb(db)
    .selectFrom('ai_ledger')
    .select([
      sql<string>`substr(created_at, 1, 13)`.as('hour'),
      quarter.as('quarter'),
      'role',
      'feature',
      'reported_by',
      'billed',
      'outcome',
      (dimension ?? sql<string | null>`null`).as('dimension'),
      sql<string | null>`max(account_label)`.as('label'),
      sql<number>`count(*)`.as('calls'),
      sql<number>`count(cost_usd)`.as('priced'),
      sql<number>`total(cast(cost_usd as real))`.as('cost'),
      sql<number>`total(input_tokens)`.as('tokens_in'),
      sql<number>`total(output_tokens)`.as('tokens_out'),
      sql<number>`total(cache_read_tokens)`.as('cache_read'),
      sql<number>`total(cache_write_tokens)`.as('cache_write'),
      sql<number>`total(case when cost_usd is null then input_tokens + output_tokens else 0 end)`.as('unpriced_tokens'),
    ])
    .where('org_id', '=', actor.orgId)
    .where('created_at', '>=', new Date(query.from))
    .where('created_at', '<', new Date(query.to));
  if (!actor.manager) q = q.where('user_id', '=', actor.userId);
  for (const filter of [
    matching(sql`project_id`, query.project),
    matching(sql`session_id`, query.session),
    matching(sql`model_id`, query.model),
    matching(accountSql, query.account),
  ]) {
    if (filter !== null) q = q.where(filter);
  }
  // Never a constant in GROUP BY (SQLite reads an integer there as a column number): the quarter and the dimension
  // are grouped only when they are real expressions.
  const sums = (await q
    .groupBy([
      sql`substr(created_at, 1, 13)`,
      ...(slotMinutes === 60 ? [] : [quarter]),
      'role',
      'feature',
      'reported_by',
      'billed',
      'outcome',
      ...(dimension === null ? [] : [dimension]),
    ])
    .execute()) as unknown as SlotSum[];

  const rows: SpendSlotRow[] = sums.map((sum) => ({
    slotStart: Date.parse(`${sum.hour}:00:00.000Z`) + Number(sum.quarter) * 15 * MINUTE_MS,
    role: sum.role,
    feature: sum.feature,
    reportedBy: sum.reported_by,
    billed: sum.billed === true || sum.billed === 1,
    outcome: sum.outcome,
    dimension: sum.dimension,
    calls: Number(sum.calls),
    pricedCalls: Number(sum.priced),
    costUsd: Number(sum.cost),
    tokensIn: Number(sum.tokens_in),
    tokensOut: Number(sum.tokens_out),
    cacheRead: Number(sum.cache_read),
    cacheWrite: Number(sum.cache_write),
    unpricedTokens: Number(sum.unpriced_tokens),
  }));
  const labels = await labelsFor(db, actor, query.groupBy, sums);
  return foldSpendReport({
    rows,
    from: query.from,
    to: query.to,
    tz: query.tz,
    bucket: query.bucket,
    groupBy: query.groupBy,
    ...(query.system === undefined ? {} : { system: query.system }),
    labelOf: (key) => labels.get(key),
    slotMinutes,
  });
}

/** A project's or session's name, an account's label (copied onto its rows); nothing for the other groupings. */
async function labelsFor(
  db: Kysely<CoreTables>,
  actor: Actor,
  groupBy: SpendGroupBy,
  sums: readonly SlotSum[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  const ids = [...new Set(sums.map((sum) => sum.dimension).filter((id): id is string => id !== null))];
  if (ids.length === 0) return labels;
  if (groupBy === 'account') {
    for (const sum of sums) if (sum.dimension !== null && sum.label !== null) labels.set(sum.dimension, sum.label);
  } else if (groupBy === 'project') {
    const projects = await projectsDb(db)
      .selectFrom('code_projects')
      .select(['id', 'name'])
      .where('id', 'in', ids)
      .execute();
    for (const project of projects) labels.set(project.id, project.name);
  } else if (groupBy === 'session') {
    const sessions = await sessionsDb(db)
      .selectFrom('agent_sessions')
      .select(['id', 'title'])
      .where('id', 'in', ids)
      .where('org_id', '=', actor.orgId)
      .execute();
    for (const session of sessions) labels.set(session.id, session.title);
  }
  return labels;
}
