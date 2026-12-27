/**
 * Fleet-minute accounting (A4b.11): the fleet's job history (`fleet_job_runs`, one row per job a machine ran, from
 * its admission to its last sighting) read as machine minutes in a calendar month, and the organisation's
 * machine-hour rate that turns them into dollars. Moved here from the quotas module (L.3): the cost reports read
 * it, and they are kept when compute quotas are not (the quotas module is archived, L.11).
 *
 * The tables are the cost-reports module's (server/features/cost-reports/migrations/0001_local_fleet_minutes.sql,
 * the same columns the archived quotas module created), the fleet module writes the history
 * (server/features/fleet/run-history.ts), and only the reading is here. The rate is the one organisation's
 * `compute_quotas` row: nothing sets it since the quotas routes went (Intake: a Settings field for it).
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from './db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type FleetMinuteTables = {
  fleet_job_runs: {
    id: string;
    machine_id: string;
    job_id: string;
    org_id: string | null;
    project_id: string | null;
    session_id: string | null;
    label: string;
    memory_bytes: string | number;
    cores: string | number;
    admitted_at: Date;
    seen_at: Date;
    ended_at: Date | null;
  };
  /** Only the organisation's machine-hour rate is read here (the row's other columns were the archived quotas'). */
  compute_quotas: {
    scope_kind: 'org' | 'project';
    scope_id: string;
    machine_rate_usd_per_hour: string | null;
  };
};

export type FleetMinutesDb = Kysely<CoreTables & FleetMinuteTables>;
export const fleetMinutesDb = (db: Kysely<CoreTables>): FleetMinutesDb => db.$extendTables<FleetMinuteTables>();

/** The first instant of `at`'s calendar month (UTC), and of the next one. */
export function monthOf(at: Date): { readonly start: Date; readonly end: Date; readonly period: string } {
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  const end = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
  return { start, end, period: start.toISOString().slice(0, 7) };
}

/** The month a `YYYY-MM` names (validated by the route's schema), or the current one. */
export function periodBounds(period: string | undefined, now: Date): ReturnType<typeof monthOf> {
  if (period === undefined) return monthOf(now);
  const [year, month] = period.split('-').map(Number);
  return monthOf(new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, 1)));
}

/** Minutes of [start, end) that fall inside [from, to), one decimal place kept by the caller. */
export function overlapMinutes(start: Date, end: Date, from: Date, to: Date): number {
  const a = Math.max(start.getTime(), from.getTime());
  const b = Math.min(end.getTime(), to.getTime());
  return b > a ? (b - a) / 60_000 : 0;
}

export const roundMinutes = (minutes: number): number => Math.round(minutes * 10) / 10;

/** The organisation's machine-hour rate (null: none set): what turns machine time into dollars. */
export async function machineRateOf(db: Kysely<CoreTables>, orgId: string): Promise<number | null> {
  const row = await fleetMinutesDb(db)
    .selectFrom('compute_quotas')
    .select('machine_rate_usd_per_hour')
    .where('scope_kind', '=', 'org')
    .where('scope_id', '=', orgId)
    .executeTakeFirst();
  return row?.machine_rate_usd_per_hour == null ? null : Number(row.machine_rate_usd_per_hour);
}
