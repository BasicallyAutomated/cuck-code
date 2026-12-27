/**
 * What the wire reads from the ledger (system scope: the check runs for every organisation).
 *
 *  - The rules (spend tripwire research 2026-12-02, owner-approved): the BILLED spend in each rule's rolling window,
 *    against the rule's amount. A row `billed` false (a subscription's run carries its equivalent cost, but no money
 *    moved) never counts, nor does a call with no price (cost null, a `cost_gap`): the wire trips on money known to be
 *    spent. The equivalent spend is read apart, for the person, and never trips anything.
 *  - After a resume, nothing trips during the grace, and from then on only spend after the resume counts: the spend
 *    an admin let go on is never counted twice (the next minute's check re-tripped on the same window before).
 *  - The old rule, only when an admin saved it (`relative`): the rate over its window against `factor` x the rate in
 *    the stretch before it, above the floor.
 */
import { tripsSpend } from '@cuckcode/agent-runtime';
import { sql } from 'kysely';
import type { SpendTripwireContributor, SpendTripwireRule } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { ledgerDb } from '../ledger/repo.ts';
import type { SessionTables } from '../sessions/store.ts';
import { DEFAULT_TRIPWIRE, jsonOf, tripwireDb, type TripwireRules, type TripwireSettings } from './repo.ts';

const HOUR = 3_600_000;
const MINUTE = 60_000;

export async function settingsFor(services: AppServices, orgId: string): Promise<TripwireSettings> {
  const row = await tripwireDb(services.db)
    .selectFrom('spend_tripwire_settings')
    .selectAll()
    .where('org_id', '=', orgId)
    .executeTakeFirst();
  if (row === undefined) return DEFAULT_TRIPWIRE;
  return {
    enabled: row.enabled,
    rules: row.rules === null ? DEFAULT_TRIPWIRE.rules : jsonOf(row.rules),
    resumeGraceMinutes: row.resume_grace_minutes,
    relative: row.relative,
    factor: Number(row.factor),
    floorUsdPerHour: Number(row.floor_usd_per_hour),
    windowMs: row.window_ms,
    baselineMs: row.baseline_ms,
  };
}

export interface WindowSpend {
  readonly billedUsd: number;
  readonly equivalentUsd: number;
}

/** The priced spend in [from, to): billed apart from the subscriptions' equivalent. */
export async function spentIn(services: AppServices, orgId: string, from: Date, to: Date): Promise<WindowSpend> {
  const row = await ledgerDb(services.db)
    .selectFrom('ai_ledger')
    // The engines module's column (default true); `= true` reads the same on SQLite (1) and Postgres.
    .select([
      sql<string | null>`sum(case when billed = true then cost_usd end)`.as('billed'),
      sql<string | null>`sum(case when billed = true then null else cost_usd end)`.as('equivalent'),
    ])
    .where('org_id', '=', orgId)
    .where('created_at', '>=', from)
    .where('created_at', '<', to)
    .executeTakeFirst();
  return { billedUsd: Number(row?.billed ?? 0), equivalentUsd: Number(row?.equivalent ?? 0) };
}

/** The last resume: when it was, and until when its grace runs. */
export interface LastResume {
  readonly at: Date;
  readonly graceUntil: Date | null;
}

export async function lastResumeOf(services: AppServices, orgId: string): Promise<LastResume | null> {
  const row = await tripwireDb(services.db)
    .selectFrom('spend_tripwire_trips')
    .select(['resumed_at', 'grace_until'])
    .where('org_id', '=', orgId)
    .where('state', '=', 'resumed')
    .orderBy('resumed_at', 'desc')
    .executeTakeFirst();
  return row?.resumed_at === null || row === undefined ? null : { at: row.resumed_at, graceUntil: row.grace_until };
}

/** Where a rule's window starts now: its length back, but never before the last resume. */
export function windowStart(now: number, windowMinutes: number, resume: LastResume | null): Date {
  return new Date(Math.max(now - windowMinutes * MINUTE, resume?.at.getTime() ?? 0));
}

/** Each rule with its window's spend now (the status shows them; the check trips on the first that is reached). */
export async function ruleSpends(
  services: AppServices,
  orgId: string,
  rules: readonly SpendTripwireRule[],
  resume: LastResume | null,
): Promise<(SpendTripwireRule & WindowSpend)[]> {
  const now = services.now().getTime();
  return Promise.all(
    rules.map(async (rule) => ({
      ...rule,
      ...(await spentIn(services, orgId, windowStart(now, rule.windowMinutes, resume), new Date(now + 1))),
    })),
  );
}

/** Whether the grace after the last resume still runs. */
export const inGrace = (services: AppServices, resume: LastResume | null): boolean =>
  resume?.graceUntil !== null && resume !== null && services.now().getTime() < resume.graceUntil.getTime();

export interface Rates {
  readonly rateUsdPerHour: number;
  readonly baselineUsdPerHour: number;
}

/** The old rule's rates: billed spend in its window per hour, and in the stretch before it per hour. */
export async function ratesFor(services: AppServices, orgId: string, settings: TripwireSettings): Promise<Rates> {
  const now = services.now().getTime();
  const start = now - settings.windowMs;
  const rate =
    (await spentIn(services, orgId, new Date(start), new Date(now + 1))).billedUsd / (settings.windowMs / HOUR);
  const baseline =
    (await spentIn(services, orgId, new Date(start - settings.baselineMs), new Date(start))).billedUsd /
    (settings.baselineMs / HOUR);
  return { rateUsdPerHour: rate, baselineUsdPerHour: baseline };
}

/** Whether these rates trip the old rule (the contract's `tripsSpend`, or the mutant's floor-only rule). */
export function trips(rates: Rates, settings: TripwireSettings, rules: TripwireRules): boolean {
  if (!settings.enabled) return false;
  if (!rules.comparesThreshold) return rates.rateUsdPerHour > settings.floorUsdPerHour;
  return tripsSpend(rates.rateUsdPerHour, rates.baselineUsdPerHour, settings.factor, settings.floorUsdPerHour);
}

/** Organisations that spent anything in the last day (the ones worth checking). */
export async function spendingOrgs(services: AppServices): Promise<readonly string[]> {
  const since = new Date(services.now().getTime() - 24 * HOUR);
  const rows = await ledgerDb(services.db)
    .selectFrom('ai_ledger')
    .select('org_id')
    .distinct()
    .where('created_at', '>=', since)
    .execute();
  return rows.map((row) => row.org_id);
}

/** Who spent the billed money in [from, now]: the top five sessions (or features with no session), most first. */
export async function contributorsOf(
  services: AppServices,
  orgId: string,
  from: Date,
): Promise<SpendTripwireContributor[]> {
  const rows = await ledgerDb(services.db)
    .selectFrom('ai_ledger')
    .select(['session_id', 'feature', 'account_label', sql<string | null>`sum(cost_usd)`.as('usd')])
    .where('org_id', '=', orgId)
    .where('created_at', '>=', from)
    .where(sql<boolean>`billed = true`)
    .where('cost_usd', 'is not', null)
    .groupBy(['session_id', 'feature', 'account_label'])
    .orderBy(sql`sum(cost_usd)`, 'desc')
    .limit(5)
    .execute();
  const ids = rows.flatMap((row) => (row.session_id === null ? [] : [row.session_id]));
  const titles = new Map(
    ids.length === 0
      ? []
      : (
          await services.db
            .$extendTables<SessionTables>()
            .selectFrom('agent_sessions')
            .select(['id', 'title'])
            .where('id', 'in', ids)
            .execute()
        ).map((row) => [row.id, row.title]),
  );
  return rows
    .map((row) => ({
      sessionId: row.session_id,
      label: (row.session_id === null ? undefined : titles.get(row.session_id)) ?? row.feature ?? 'unnamed',
      accountLabel: row.account_label,
      usd: Math.round(Number(row.usd ?? 0) * 10_000) / 10_000,
    }))
    .filter((row) => row.usd > 0);
}
