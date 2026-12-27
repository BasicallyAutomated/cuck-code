/**
 * Missing-tool reports (A5.14; DESIGN § Harness ideas 19), the copy of the capability-gap behaviour:
 *
 *   recordGap     one report: redacted on the way in, counted against the PERSON (a repeat is one row with a count;
 *                 two people are two rows), the next DISTINCT gap past the daily cap refused with `recorded: false`
 *   capabilityGapSink   the agent tool's host side (`createCapabilityGapsToolSet(capabilityGapSink(...))`)
 *   listGaps      what an admin reads: the organisation's gaps (members.manage; with no organisation, a server admin)
 *   runWeekly     the weekly summary over the last `summaryDays` days, one row per scope and week, delivered once to
 *                 this app's admins (every one of them, the first person included) through the notifications module
 *
 * Reports are written on the system handle (an agent session is not the admin), reads go through row-level security.
 */
import { sql, type Kysely } from 'kysely';
import type { CapabilityGapSink, GapReceipt } from '@cuckcode/agent-runtime/tools';
import type { CapabilityGap, CapabilityGapSummary, CapabilityGapsReport } from '../../../src/api/contract/index.ts';
import { serverAdminIds } from '../../core/auth/person.ts';
import { can, isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { gapsDb } from './repo.ts';
import { GAP_RULES, mondayOf, startOfUtcDay, type GapRules } from './rules.ts';

const DAY_MS = 86_400_000;
export const ADMIN_PERMISSION = 'members.manage';
const LIST_LIMIT = 100;

export interface Reporter {
  readonly userId: string;
  readonly orgId: string | null;
}

export interface GapInput {
  readonly wanted: string;
  readonly blockedBy: string;
}

/** Records one report. Never throws for a rule: a refusal is a receipt that says `recorded: false`. */
export async function recordGap(
  services: AppServices,
  who: Reporter,
  input: GapInput,
  sessionId: string | null,
  rules: GapRules = GAP_RULES,
): Promise<GapReceipt> {
  const wanted = rules.redact(input.wanted).slice(0, 400);
  const blockedBy = rules.redact(input.blockedBy).slice(0, 600);
  if (wanted === '' || blockedBy === '') return rules.refusal('unavailable');
  const fingerprint = rules.fingerprint(wanted);
  const now = services.now();
  return services.db.transaction().execute(async (trx): Promise<GapReceipt> => {
    const db = gapsDb(trx);
    // One report per person at a time: the cap's count and the insert after it are one decision.
    let known = db.selectFrom('capability_gaps').select('id').where('fingerprint', '=', fingerprint);
    if (rules.dedupByPerson) known = known.where('user_id', '=', who.userId);
    const existing = await known.executeTakeFirst();
    if (existing !== undefined) {
      await db
        .updateTable('capability_gaps')
        .set({
          report_count: sql<number>`report_count + 1`,
          last_seen_at: now,
          last_session_id: sessionId,
          blocked_by: blockedBy,
        })
        .where('id', '=', existing.id)
        .execute();
      return { recorded: true, repeat: true };
    }
    const today = await db
      .selectFrom('capability_gaps')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('user_id', '=', who.userId)
      .where('first_seen_at', '>=', startOfUtcDay(now))
      .executeTakeFirstOrThrow();
    if (Number(today.n) >= rules.dailyCap) return rules.refusal('limit');
    await db
      .insertInto('capability_gaps')
      .values({
        org_id: who.orgId,
        user_id: who.userId,
        fingerprint,
        wanted,
        blocked_by: blockedBy,
        first_seen_at: now,
        last_seen_at: now,
        last_session_id: sessionId,
      })
      .onConflict((oc) =>
        oc.columns(['user_id', 'fingerprint']).doUpdateSet({
          report_count: sql<number>`capability_gaps.report_count + 1`,
          last_seen_at: now,
        }),
      )
      .execute();
    return { recorded: true, repeat: false };
  });
}

/** The tool's host side. A failure to record is `recorded: false`, never a thrown error the model could skip. */
export function capabilityGapSink(
  services: AppServices,
  principal: Principal,
  rules: GapRules = GAP_RULES,
): CapabilityGapSink {
  return {
    async report(gap, options) {
      try {
        return await recordGap(
          services,
          { userId: principal.userId, orgId: principal.org?.id ?? null },
          gap,
          options.sessionId,
          rules,
        );
      } catch (error) {
        services.log.warn({ err: error }, 'capability-gaps: a report could not be recorded');
        return rules.refusal('unavailable');
      }
    },
  };
}

function requireReader(principal: Principal): void {
  const allowed = principal.org === null ? isServerAdmin(principal) : can(principal, ADMIN_PERMISSION);
  if (!allowed) throw forbidden('Only an admin can read missing-tool reports.');
}

const iso = (value: Date): string => value.toISOString();

function toSummary(row: {
  week_start: string | Date;
  distinct_gaps: number;
  new_gaps: number;
  people: number;
  reports: number;
  top: unknown;
}): CapabilityGapSummary {
  const week = row.week_start instanceof Date ? row.week_start.toISOString().slice(0, 10) : row.week_start;
  const top = Array.isArray(row.top) ? (row.top as CapabilityGapSummary['top']) : [];
  return {
    weekStart: week,
    distinctGaps: row.distinct_gaps,
    newGaps: row.new_gaps,
    people: row.people,
    reports: row.reports,
    top,
  };
}

/** What the admin screen shows: the gaps (most reported first) and the latest weekly summary. */
export async function listGaps(db: Kysely<CoreTables>, principal: Principal): Promise<CapabilityGapsReport> {
  requireReader(principal);
  const gdb = gapsDb(db);
  const scope = principal.org === null ? 'server' : principal.org.id;
  const rows = await gdb
    .selectFrom('capability_gaps')
    .select(['id', 'wanted', 'blocked_by', 'report_count', 'first_seen_at', 'last_seen_at', 'user_id'])
    .where((eb) => (principal.org === null ? eb('org_id', 'is', null) : eb('org_id', '=', principal.org.id)))
    .orderBy('report_count', 'desc')
    .orderBy('last_seen_at', 'desc')
    .limit(LIST_LIMIT)
    .execute();
  const people = await gdb
    .selectFrom('capability_gaps')
    .select((eb) => eb.fn.count<string>('user_id').distinct().as('n'))
    .where((eb) => (principal.org === null ? eb('org_id', 'is', null) : eb('org_id', '=', principal.org.id)))
    .executeTakeFirstOrThrow();
  const latest = await gdb
    .selectFrom('capability_gap_summaries')
    .selectAll()
    .where('scope', '=', scope)
    .orderBy('week_start', 'desc')
    .executeTakeFirst();
  const gaps: CapabilityGap[] = rows.map((row) => ({
    id: row.id,
    wanted: row.wanted,
    blockedBy: row.blocked_by,
    reports: row.report_count,
    firstSeenAt: iso(row.first_seen_at),
    lastSeenAt: iso(row.last_seen_at),
  }));
  return { gaps, people: Number(people.n), summary: latest === undefined ? null : toSummary(latest) };
}

export interface WeeklyOutcome {
  readonly weekStart: string;
  readonly summaries: number;
  readonly notified: number;
}

/**
 * The weekly summary for the week ending at the Monday before `now`: one row per scope that had gaps seen in the
 * window, its counts taken from the rows themselves, delivered once (the row insert is the claim). A rerun, or two
 * processes, changes nothing.
 */
export async function runWeekly(
  services: AppServices,
  now: Date = services.now(),
  rules: GapRules = GAP_RULES,
): Promise<WeeklyOutcome> {
  const weekStart = mondayOf(now);
  const end = new Date(`${weekStart}T00:00:00.000Z`);
  const start = new Date(end.getTime() - rules.summaryDays * DAY_MS);
  const scopes = await gapsDb(services.db)
    .selectFrom('capability_gaps')
    .select('org_id')
    .where('last_seen_at', '>=', start)
    .where('last_seen_at', '<', end)
    .groupBy('org_id')
    .execute();
  let summaries = 0;
  let notified = 0;
  for (const { org_id: orgId } of scopes) {
    await services.db.transaction().execute(async (trx) => {
      const db = gapsDb(trx);
      const inWindow = () =>
        db
          .selectFrom('capability_gaps')
          .where('last_seen_at', '>=', start)
          .where('last_seen_at', '<', end)
          .where((eb) => (orgId === null ? eb('org_id', 'is', null) : eb('org_id', '=', orgId)));
      const rows = await inWindow().select(['wanted', 'report_count', 'user_id', 'first_seen_at']).execute();
      if (rows.length === 0) return;
      const top = [...rows]
        .sort((a, b) => b.report_count - a.report_count || a.wanted.localeCompare(b.wanted))
        .slice(0, 5)
        .map((row) => ({ wanted: row.wanted, reports: row.report_count }));
      const summary = {
        scope: orgId ?? 'server',
        org_id: orgId,
        week_start: weekStart,
        distinct_gaps: rows.length,
        new_gaps: rows.filter((row) => row.first_seen_at >= start && row.first_seen_at < end).length,
        people: new Set(rows.map((row) => row.user_id)).size,
        reports: rows.reduce((sum, row) => sum + row.report_count, 0),
        top: JSON.stringify(top),
        created_at: now,
      };
      const claimed = await db
        .insertInto('capability_gap_summaries')
        .values(summary)
        .onConflict((oc) => oc.columns(['scope', 'week_start']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (claimed === undefined) return;
      // The summary goes to every admin of this app (an in-app notification; there is no mail channel).
      const admins = await serverAdminIds(trx);
      for (const userId of admins) {
        await services.hooks.notify(trx, {
          userId,
          orgId,
          kind: 'system',
          title: 'Missing tools this week',
          body: `${String(summary.distinct_gaps)} missing tools were reported by ${String(summary.people)} people (${String(summary.reports)} reports). Most wanted: ${top[0]?.wanted ?? ''}`,
        });
      }
      summaries += 1;
      notified += admins.length;
    });
  }
  return { weekStart, summaries, notified };
}
