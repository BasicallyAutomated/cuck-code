/**
 * The tier report (A4b.12; DESIGN § Choosing the model for each job › Visible): per organisation and month, from the
 * ledger's rows only (read-only over server/features/ledger), each model tier's calls by role, how many succeeded
 * (`ok`), failed or parked, the success rate and the priced spend. Tiers are the model-routing package's own list
 * (`TIERS`, its export), in its order.
 *
 * A row with NO tier (written before tiers existed, or by a path that never named one) is never folded into a tier
 * and never counted as zero: it is counted on its own (`untieredCalls`) and listed by id (the newest 50).
 * Who: `org.manage`.
 */
import { TIERS, type Tier } from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type {
  ModelRole,
  PeriodQuery,
  TierReport,
  TierReportRow,
  UntieredRow,
} from '../../../src/api/contract/index.ts';
import { requirePermission, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { validation } from '../../core/errors.ts';
import { periodBounds } from '../../core/fleet-minutes.ts';
import { MANAGE_PERMISSION } from '../accounts/context.ts';
import { ledgerDb } from '../ledger/repo.ts';

export interface TierRules {
  /** Where a row with no tier goes: named on its own (`null`), or (a mutant) counted as if it were this tier. */
  readonly untieredAs: Tier | null;
}

export const TIER_RULES: TierRules = { untieredAs: null };

const LISTED = 50;

export async function tierReport(
  db: Kysely<CoreTables>,
  principal: Principal,
  query: PeriodQuery,
  now: Date,
  rules: TierRules = TIER_RULES,
): Promise<TierReport> {
  requirePermission(principal, MANAGE_PERMISSION);
  const org = principal.org;
  if (org === null) throw validation('Pick an organisation first.');
  const { start, end, period } = periodBounds(query.period, now);
  const rows = await ledgerDb(db)
    .selectFrom('ai_ledger')
    .select(['id', 'created_at', 'model_id', 'role', 'tier', 'outcome', 'cost_usd'])
    .where('org_id', '=', org.id)
    .where('created_at', '>=', start)
    .where('created_at', '<', end)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const byKey = new Map<string, { tier: Tier; role: ModelRole | null; rows: typeof rows }>();
  const untiered: typeof rows = [];
  for (const row of rows) {
    const tier = row.tier ?? rules.untieredAs;
    if (tier === null) {
      untiered.push(row);
      continue;
    }
    const role = (row.role as ModelRole | null) ?? null;
    const key = `${tier}\0${role ?? ''}`;
    const entry = byKey.get(key) ?? { tier, role, rows: [] };
    entry.rows.push(row);
    byKey.set(key, entry);
  }
  const report: TierReportRow[] = [...byKey.values()].map(({ tier, role, rows: list }) => {
    const priced = list.filter((row) => row.cost_usd !== null);
    const ok = list.filter((row) => row.outcome === 'ok').length;
    return {
      tier,
      role,
      calls: list.length,
      okCalls: ok,
      failedCalls: list.filter((row) => row.outcome === 'failed').length,
      parkedCalls: list.filter((row) => row.outcome === 'parked').length,
      successRate: list.length === 0 ? 0 : ok / list.length,
      costUsd:
        priced.length === 0 ? null : Math.round(priced.reduce((sum, row) => sum + Number(row.cost_usd), 0) * 1e6) / 1e6,
      unpricedCalls: list.length - priced.length,
    };
  });
  report.sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || (a.role ?? '').localeCompare(b.role ?? ''));
  const listed: UntieredRow[] = untiered.slice(0, LISTED).map((row) => ({
    id: row.id,
    at: row.created_at.toISOString(),
    modelId: row.model_id,
    role: (row.role as ModelRole | null) ?? null,
    outcome: row.outcome,
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
  }));
  return { period, rows: report, untieredCalls: untiered.length, untiered: listed };
}
