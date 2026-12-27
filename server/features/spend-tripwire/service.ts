/**
 * The spend tripwire (A2b.13): when an organisation's BILLED spend in a rule's rolling window reaches the rule's amount
 * ($15 in any 15 minutes, $40 in any 60, by default: ./repo.ts), its agents are paused and its admins are told. The
 * old rule (`factor` x its normal rate, above the floor) applies only where an admin saved it (./rate.ts).
 *
 *  - The trip is a row; the partial unique index on open trips is the claim, so two servers checking at once trip
 *    it once and pause once.
 *  - Pausing goes through the durable queue (cc28): each RUNNING run of the organisation is parked through its own
 *    lease (`waiting_on_person`, naming the first admin's inbox item); every queued run parks at its claim while the
 *    trip is open (./park.ts, the queue's park check wrapped); the live turns of this app's agent on a billed model
 *    are stopped and named (./hold.ts: Claude Code, OpenCode and Codex turns, and $0 local models, go on).
 *  - Each admin (a member whose role holds `org.manage`) gets an inbox item, pushed to their phone and bell.
 *  - An admin resumes the organisation: the trip closes, exactly the runs it parked are resumed, the items are done.
 */
import { randomUUID } from 'node:crypto';
import type { RunLease } from '@cuckcode/agent-runtime';
import { sql } from 'kysely';
import { orgMemberIds } from '../../core/auth/person.ts';
import type { AppServices } from '../../core/module.ts';
import { attentionDb } from '../attention/repo.ts';
import { fileItem } from '../attention/service.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import type { SessionTables } from '../sessions/store.ts';
import { workQueueDb } from '../work-queue/repo.ts';
import { workQueueOf } from '../work-queue/state.ts';
import {
  contributorsOf,
  inGrace,
  lastResumeOf,
  ratesFor,
  ruleSpends,
  settingsFor,
  spendingOrgs,
  trips,
  windowStart,
} from './rate.ts';
import { harnessTurnsToStop } from './hold.ts';
import {
  jsonOf,
  TRIPWIRE_RULES,
  tripwireDb,
  type StoppedTurn,
  type TripRow,
  type TripRule,
  type TripwireRules,
} from './repo.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;

/** What tripped the wire: a rule reached (its window's spend), or the old rule (`rule` null). */
interface Tripped {
  readonly rule: TripRule | null;
  readonly billedUsd: number;
  readonly equivalentUsd: number;
  readonly rateUsdPerHour: number;
  readonly baselineUsdPerHour: number;
  readonly windowMs: number;
  readonly from: Date;
}

/** The first rule the organisation's billed spend reached now, else the old rule when it is on and reached. */
async function whatTrips(services: AppServices, orgId: string, rules: TripwireRules): Promise<Tripped | null> {
  const settings = await settingsFor(services, orgId);
  if (!settings.enabled) return null;
  const resume = await lastResumeOf(services, orgId);
  if (inGrace(services, resume)) return null;
  const now = services.now().getTime();
  const spends = await ruleSpends(
    services,
    orgId,
    settings.rules.filter((rule) => rule.enabled),
    resume,
  );
  const hit = spends.find((rule) => rule.billedUsd >= rule.maxUsd);
  if (hit !== undefined)
    return {
      rule: { windowMinutes: hit.windowMinutes, maxUsd: hit.maxUsd },
      billedUsd: hit.billedUsd,
      equivalentUsd: hit.equivalentUsd,
      rateUsdPerHour: hit.billedUsd / (hit.windowMinutes / 60),
      baselineUsdPerHour: 0,
      windowMs: hit.windowMinutes * MINUTE,
      from: windowStart(now, hit.windowMinutes, resume),
    };
  if (!settings.relative) return null;
  const rates = await ratesFor(services, orgId, settings);
  if (!trips(rates, settings, rules)) return null;
  return {
    rule: null,
    billedUsd: (rates.rateUsdPerHour * settings.windowMs) / HOUR,
    equivalentUsd: 0,
    ...rates,
    windowMs: settings.windowMs,
    from: new Date(now - settings.windowMs),
  };
}

export async function openTrip(services: AppServices, orgId: string): Promise<TripRow | null> {
  const row = await tripwireDb(services.db)
    .selectFrom('spend_tripwire_trips')
    .selectAll()
    .where('org_id', '=', orgId)
    .where('state', '=', 'open')
    .executeTakeFirst();
  return row ?? null;
}

/** The fixed roles that manage an organisation (`org.manage`, src/api/contract/permissions.ts). */
const ORG_ADMIN_ROLES: readonly string[] = ['owner', 'admin'];

/**
 * The organisation's admins: its enabled members in the owner's or the admin's role (the roles holding `org.manage`),
 * in the order they joined (the first one's inbox item holds the parked runs). Accounts phase 2b: `org_members`.
 */
export function adminsOf(services: AppServices, orgId: string): Promise<readonly string[]> {
  return orgMemberIds(services.db, orgId, ORG_ADMIN_ROLES);
}

/** Parks the organisation's runs and stops its billed live turns of this app's agent: how many runs, which turns. */
async function pauseOrganisation(
  services: AppServices,
  orgId: string,
  attentionId: string,
): Promise<{ readonly paused: number; readonly stopped: readonly StoppedTurn[] }> {
  const queue = workQueueOf(services).queue;
  const runs = await workQueueDb(services.db)
    .selectFrom('work_runs')
    .selectAll()
    .where('org_id', '=', orgId)
    .where('state', 'in', ['running', 'queued', 'resumed'])
    .execute();
  let paused = 0;
  // A session whose turn a queued run carries counts once, as its run.
  const carried = new Set<string>();
  for (const row of runs) {
    const work = jsonOf(row.work);
    if (work.kind !== 'automation_step') carried.add(work.sessionId);
    if (row.state !== 'running') {
      paused += 1; // parks at its claim (./park.ts)
      continue;
    }
    if (row.holder === null || row.lease_expires_at === null) continue;
    const lease: RunLease = { runId: row.id, holder: row.holder, expiresAt: row.lease_expires_at.getTime() };
    try {
      await queue.park(lease, { kind: 'waiting_on_person', attentionId, personId: null });
      paused += 1;
    } catch (error) {
      services.log.warn({ err: error, runId: row.id }, 'spend-tripwire: a running run could not be parked');
    }
  }
  const live = liveTurnsOf(services);
  const stoppedIds: string[] = [];
  for (const [runKey, sessionId] of harnessTurnsToStop(services, orgId)) {
    // A session whose turn a queued run carries counts once, as its run.
    if (live.running(sessionId) === runKey && live.cancel(runKey) && !carried.has(sessionId))
      stoppedIds.push(sessionId);
  }
  const titled =
    stoppedIds.length === 0
      ? []
      : await services.db
          .$extendTables<SessionTables>()
          .selectFrom('agent_sessions')
          .select(['id', 'title'])
          .where('id', 'in', stoppedIds)
          .execute();
  const titles = new Map(titled.map((row) => [row.id, row.title]));
  return { paused, stopped: stoppedIds.map((sessionId) => ({ sessionId, title: titles.get(sessionId) ?? '' })) };
}

export interface CheckResult {
  readonly orgId: string;
  readonly tripped: boolean;
  readonly tripId: string | null;
}

/** Checks one organisation; trips (once) and pauses when its rate jumped. */
const rateTitle = (rate: number, baseline: number): string =>
  `AI spend jumped to ${rate.toFixed(2)}/h (normally ${baseline.toFixed(2)}/h): billed agents are paused`;

/** Each admin's inbox item for a trip (high urgency, pushed); answers their ids. */
async function fileTripAlerts(services: AppServices, orgId: string, tripId: string, title: string): Promise<string[]> {
  const ids: string[] = [];
  for (const userId of await adminsOf(services, orgId)) {
    const item = await fileItem(
      services.db,
      services,
      { userId, orgId },
      {
        kind: 'spend_tripwire',
        dedupeKey: `spend_tripwire:${tripId}`,
        projectId: orgId,
        source: { kind: 'run', runId: tripId },
        title,
        partId: null,
        urgency: 'high',
        push: true,
      },
    );
    ids.push(item.id);
  }
  return ids;
}

/**
 * An open trip keeps an alert the admins can find: when every item it filed is gone (deleted, not merely dismissed), a
 * fresh one is filed. The old ids stay on the trip, so runs parked on them still resume when an admin resumes.
 */
async function keepTripAlert(services: AppServices, orgId: string, trip: TripRow): Promise<void> {
  const ids = jsonOf(trip.attention_ids);
  if (ids.length > 0) {
    const left = await attentionDb(services.db)
      .selectFrom('attention_items')
      .select('id')
      .where('id', 'in', ids)
      .limit(1)
      .executeTakeFirst();
    if (left !== undefined) return;
  }
  const title =
    trip.billed_usd === null || trip.rule === null
      ? rateTitle(Number(trip.rate_usd_per_hour), Number(trip.baseline_usd_per_hour))
      : `AI spend: ${Number(trip.billed_usd).toFixed(2)} billed: billed agents are paused`;
  const fresh = await fileTripAlerts(services, orgId, trip.id, title);
  await tripwireDb(services.db)
    .updateTable('spend_tripwire_trips')
    .set({ attention_ids: JSON.stringify([...ids, ...fresh]) })
    .where('id', '=', trip.id)
    .execute();
  services.log.warn(
    { orgId, tripId: trip.id, filed: fresh.length },
    'spend-tripwire: an open trip had no alert left; filed again',
  );
}

export async function checkOrganisation(
  services: AppServices,
  orgId: string,
  rules: TripwireRules = TRIPWIRE_RULES,
): Promise<CheckResult> {
  const open = await openTrip(services, orgId);
  if (open !== null) {
    await keepTripAlert(services, orgId, open);
    return { orgId, tripped: false, tripId: null };
  }
  const tripped = await whatTrips(services, orgId, rules);
  if (tripped === null) return { orgId, tripped: false, tripId: null };
  const settings = await settingsFor(services, orgId);
  const contributors = await contributorsOf(services, orgId, tripped.from);
  const id = randomUUID();
  const trips_ = tripwireDb(services.db);
  const inserted = await trips_
    .insertInto('spend_tripwire_trips')
    .values({
      id,
      org_id: orgId,
      state: 'open',
      rate_usd_per_hour: tripped.rateUsdPerHour,
      baseline_usd_per_hour: tripped.baselineUsdPerHour,
      factor: settings.factor,
      window_ms: tripped.windowMs,
      rule: tripped.rule === null ? null : JSON.stringify(tripped.rule),
      billed_usd: tripped.billedUsd,
      equivalent_usd: tripped.equivalentUsd,
      contributors: JSON.stringify(contributors),
      paused_runs: 0,
      attention_ids: '[]',
      tripped_at: services.now(),
      resumed_at: null,
      resumed_by: null,
    })
    // The literal, not a parameter: SQLite takes an upsert onto a partial index only when its WHERE is the index's.
    .onConflict((conflict) =>
      conflict
        .column('org_id')
        .where(sql<boolean>`state = 'open'`)
        .doNothing(),
    )
    .returning('id')
    .executeTakeFirst();
  if (inserted === undefined) return { orgId, tripped: false, tripId: null };

  const title =
    tripped.rule === null
      ? rateTitle(tripped.rateUsdPerHour, tripped.baselineUsdPerHour)
      : `AI spend: ${tripped.billedUsd.toFixed(2)} billed in ${String(tripped.rule.windowMinutes)} minutes (limit ${tripped.rule.maxUsd.toFixed(2)}): billed agents are paused`;
  const attentionIds = await fileTripAlerts(services, orgId, id, title);
  const holder = attentionIds[0] ?? id;
  const { paused, stopped } = rules.pausesAgents
    ? await pauseOrganisation(services, orgId, holder)
    : { paused: 0, stopped: [] };
  await trips_
    .updateTable('spend_tripwire_trips')
    .set({ paused_runs: paused, stopped_turns: JSON.stringify(stopped), attention_ids: JSON.stringify(attentionIds) })
    .where('id', '=', id)
    .execute();
  services.log.warn(
    { orgId, tripId: id, ...tripped, paused, stopped: stopped.length },
    'spend-tripwire: tripped; the organisation is paused',
  );
  return { orgId, tripped: true, tripId: id };
}

/** Every organisation that spent in the last day (the minute tick). */
export async function checkAll(services: AppServices, rules: TripwireRules = TRIPWIRE_RULES): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const orgId of await spendingOrgs(services)) {
    try {
      results.push(await checkOrganisation(services, orgId, rules));
    } catch (error) {
      services.log.warn({ err: error, orgId }, 'spend-tripwire: could not check an organisation');
    }
  }
  return results;
}

/** An admin resumes the organisation: the trip closes, the runs it parked are resumed, its items are done. */
export async function resumeOrganisation(services: AppServices, orgId: string, userId: string): Promise<number> {
  const trip = await openTrip(services, orgId);
  if (trip === null) return 0;
  const now = services.now();
  const grace = (await settingsFor(services, orgId)).resumeGraceMinutes;
  const closed = await tripwireDb(services.db)
    .updateTable('spend_tripwire_trips')
    // The grace: no trip until then, and only spend after the resume counts from then on (./rate.ts).
    .set({
      state: 'resumed',
      resumed_at: now,
      resumed_by: userId,
      grace_until: new Date(now.getTime() + grace * MINUTE),
    })
    .where('id', '=', trip.id)
    .where('state', '=', 'open')
    .returning('id')
    .executeTakeFirst();
  if (closed === undefined) return 0;
  const holders = new Set([...jsonOf(trip.attention_ids), trip.id]);
  const parked = await workQueueDb(services.db)
    .selectFrom('work_runs')
    .selectAll()
    .where('org_id', '=', orgId)
    .where('state', '=', 'parked')
    .execute();
  const queue = workQueueOf(services).queue;
  let resumed = 0;
  for (const row of parked) {
    const reason = row.parked === null ? null : jsonOf(row.parked);
    if (reason?.kind !== 'waiting_on_person' || !holders.has(reason.attentionId)) continue;
    if ((await queue.resume(row.id)) !== null) resumed += 1;
  }
  const ids = jsonOf(trip.attention_ids);
  if (ids.length > 0) {
    await attentionDb(services.db)
      .updateTable('attention_items')
      .set({ status: 'done', resolved_at: now })
      .where('id', 'in', ids)
      .where('status', '=', 'open')
      .execute();
  }
  void workQueueOf(services).runner?.tick();
  return resumed;
}
