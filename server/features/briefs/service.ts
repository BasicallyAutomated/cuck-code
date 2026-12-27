/**
 * The morning brief (A2b.14): who is due, making each person's brief once per local day with a notification that
 * opens it, and the person's own reads and settings. The tick is the job's; everything is idempotent on
 * (person, day), so any number of processes and any restart make exactly one.
 */
import { randomUUID } from 'node:crypto';
import type { BriefPreferences, BriefView, MorningBrief } from '../../../src/api/contract/attention-inbox.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { Kysely } from 'kysely';
import { isTimeZone } from '../fleet/schedule.ts';
import type { SessionTables } from '../sessions/store.ts';
import { briefLine, composeBrief } from './build.ts';
import { briefsDb, type BriefContent } from './repo.ts';
import { BRIEF_RULES, DEFAULT_PREFERENCES, FIRST_WINDOW_MS, isMorning, localMoment, type BriefRules } from './rules.ts';

export const BRIEF_SUBJECT_KIND = 'brief';

export interface RunOutcome {
  readonly considered: number;
  readonly made: number;
}

/** Everyone with a coding session in the last 30 days: the people a brief is for (system scope: the people list). */
async function candidates(services: AppServices): Promise<readonly string[]> {
  const handle = services.db.$extendTables<SessionTables>();
  const since = new Date(services.now().getTime() - 30 * 86_400_000);
  const rows = await handle
    .selectFrom('agent_sessions')
    .select('user_id')
    .distinct()
    .where('updated_at', '>=', since)
    .execute();
  return rows.map((row) => row.user_id);
}

/** Makes the brief of every person whose morning has come and who has none for today. */
export async function runDue(services: AppServices, rules: BriefRules = BRIEF_RULES): Promise<RunOutcome> {
  const now = services.now();
  let made = 0;
  const people = await candidates(services);
  for (const userId of people) {
    const created = await makeBriefFor(services, userId, now, rules);
    if (created) made += 1;
  }
  return { considered: people.length, made };
}

/** One person's brief if it is due and not made: true when it was made (and the person was told). */
export async function makeBriefFor(
  services: AppServices,
  userId: string,
  now: Date,
  rules: BriefRules = BRIEF_RULES,
): Promise<boolean> {
  const db = services.db;
  const handle = briefsDb(db);
  const stored = await handle
    .selectFrom('brief_preferences')
    .selectAll()
    .where('user_id', '=', userId)
    .executeTakeFirst();
  const preferences: BriefPreferences = stored
    ? { enabled: stored.enabled, hour: stored.hour, timeZone: stored.time_zone }
    : DEFAULT_PREFERENCES;
  if (!preferences.enabled || !isMorning(now, preferences.timeZone, preferences.hour)) return false;
  const day = localMoment(now, preferences.timeZone).day;
  const key = rules.oncePerDay ? day : `${day}#${String(now.getTime())}`;
  const already = await handle
    .selectFrom('morning_briefs')
    .select('id')
    .where('user_id', '=', userId)
    .where('day', '=', key)
    .executeTakeFirst();
  if (already !== undefined) return false;
  const previous = await handle
    .selectFrom('morning_briefs')
    .select('window_to')
    .where('user_id', '=', userId)
    .orderBy('window_to', 'desc')
    .executeTakeFirst();
  const from = previous?.window_to ?? new Date(now.getTime() - FIRST_WINDOW_MS);
  const content = await composeBrief(db, userId, { from, to: now }, rules);
  return db.transaction().execute(async (trx) => {
    const id = randomUUID();
    const inserted = await briefsDb(trx)
      .insertInto('morning_briefs')
      .values({
        id,
        user_id: userId,
        day: key,
        time_zone: preferences.timeZone,
        generated_at: now,
        window_from: from,
        window_to: now,
        content: JSON.stringify(content),
        notified_at: now,
      })
      .onConflict((conflict) => conflict.columns(['user_id', 'day']).doNothing())
      .returning('id')
      .executeTakeFirst();
    // Another process made it first: it told the person; this one does nothing.
    if (inserted === undefined) return false;
    await services.hooks.notify(trx, {
      userId,
      orgId: null,
      kind: 'system',
      title: 'Your morning brief',
      body: briefLine(content),
      subject: { kind: BRIEF_SUBJECT_KIND, id },
    });
    return true;
  });
}

function toBrief(row: {
  id: string;
  day: string;
  time_zone: string;
  generated_at: Date;
  window_from: Date;
  window_to: Date;
  content: BriefContent;
}): MorningBrief {
  return {
    id: row.id,
    day: row.day.slice(0, 10),
    timeZone: row.time_zone,
    generatedAt: row.generated_at.toISOString(),
    from: row.window_from.toISOString(),
    to: row.window_to.toISOString(),
    ...row.content,
  };
}

/** The latest brief and the settings, in the person's own tenant scope. */
export async function getView(db: Kysely<CoreTables>): Promise<BriefView> {
  const handle = briefsDb(db);
  const row = await handle.selectFrom('morning_briefs').selectAll().orderBy('generated_at', 'desc').executeTakeFirst();
  const stored = await handle.selectFrom('brief_preferences').selectAll().executeTakeFirst();
  return {
    brief: row === undefined ? null : toBrief(row),
    preferences: stored
      ? { enabled: stored.enabled, hour: stored.hour, timeZone: stored.time_zone }
      : DEFAULT_PREFERENCES,
  };
}

export async function savePreferences(
  db: Kysely<CoreTables>,
  services: AppServices,
  userId: string,
  preferences: BriefPreferences,
): Promise<BriefPreferences> {
  if (!isTimeZone(preferences.timeZone)) throw validation('That is not a time zone.');
  await briefsDb(db)
    .insertInto('brief_preferences')
    .values({
      user_id: userId,
      enabled: preferences.enabled,
      hour: preferences.hour,
      time_zone: preferences.timeZone,
      updated_at: services.now(),
    })
    .onConflict((conflict) =>
      conflict.column('user_id').doUpdateSet({
        enabled: preferences.enabled,
        hour: preferences.hour,
        time_zone: preferences.timeZone,
        updated_at: services.now(),
      }),
    )
    .execute();
  return preferences;
}
