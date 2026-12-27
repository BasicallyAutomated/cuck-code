/**
 * Making, listing and removing schedules (A5.5) through a person's database handle (the routes' tenant transaction, or
 * the tool port's own `withTenant`): the cron is checked (`cronProblem`), the project must be one the person may change
 * (`openForCode(…, 'work')`), and a project holds at most `SCHEDULES_PER_PROJECT`.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type {
  CodeScheduleHours,
  CodeScheduleKind,
  CodeScheduleMode,
  CodeSchedules,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { cronProblem, latestCronSlot, LOOKBACK_DAYS } from './cron.ts';
import { scheduleRunView, schedulesDb, scheduleView, type ScheduleRow } from './repo.ts';

export const SCHEDULES_PER_PROJECT = 50;
const RUNS_LISTED = 50;
const DAY_MS = 86_400_000;

export interface NewSchedule {
  readonly kind: CodeScheduleKind;
  readonly prompt: string;
  readonly cron: string;
  readonly utcOffsetMinutes: number;
  readonly businessHours: CodeScheduleHours | null;
  readonly maxRuns: number | null;
  readonly mode: CodeScheduleMode;
}

/** Why `input` is refused, or null. */
export function scheduleProblem(input: NewSchedule, now: number): string | null {
  const spec = { expression: input.cron, utcOffsetMinutes: input.utcOffsetMinutes, businessHours: input.businessHours };
  const problem = cronProblem(spec);
  if (problem !== null) return problem;
  if (input.prompt.trim() === '' || input.prompt.length > 4000) return 'the prompt is 1 to 4000 characters';
  // A schedule with no slot in the next LOOKBACK_DAYS would never fire (the tick looks back only that far).
  if (latestCronSlot(spec, now + LOOKBACK_DAYS * DAY_MS) === null)
    return `the schedule fires less often than every ${String(LOOKBACK_DAYS)} days`;
  return null;
}

export async function createScheduleRow(
  services: AppServices,
  db: Kysely<CoreTables>,
  principal: Principal,
  projectId: string,
  input: NewSchedule,
): Promise<ScheduleRow> {
  const project = await openForCode(db, services, principal, projectId, 'work');
  const now = services.now();
  const problem = scheduleProblem(input, now.getTime());
  if (problem !== null) throw validation(`The schedule is refused: ${problem}.`);
  const tables = schedulesDb(db);
  const existing = await tables
    .selectFrom('code_schedules')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('project_id', '=', project.id)
    .executeTakeFirstOrThrow();
  if (Number(existing.n) >= SCHEDULES_PER_PROJECT)
    throw validation(`A project can have at most ${String(SCHEDULES_PER_PROJECT)} schedules.`);
  return tables
    .insertInto('code_schedules')
    .values({
      id: randomUUID(),
      user_id: principal.userId,
      org_id: principal.org?.id ?? null,
      project_id: project.id,
      kind: input.kind,
      prompt: input.prompt.trim(),
      cron: input.cron.trim(),
      utc_offset_minutes: input.utcOffsetMinutes,
      business_hours: input.businessHours === null ? null : JSON.stringify(input.businessHours),
      mode: input.mode,
      enabled: true,
      max_runs: input.maxRuns,
      runs: 0,
      last_slot: null,
      created_at: now,
      updated_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function listSchedules(
  services: AppServices,
  db: Kysely<CoreTables>,
  principal: Principal,
  projectId: string,
): Promise<CodeSchedules> {
  await openForCode(db, services, principal, projectId, 'read');
  const tables = schedulesDb(db);
  const [schedules, runs] = await Promise.all([
    tables
      .selectFrom('code_schedules')
      .selectAll()
      .where('project_id', '=', projectId)
      .where('user_id', '=', principal.userId)
      .orderBy('created_at')
      .orderBy('id')
      .limit(SCHEDULES_PER_PROJECT)
      .execute(),
    tables
      .selectFrom('code_schedule_runs')
      .selectAll()
      .where('project_id', '=', projectId)
      .where('user_id', '=', principal.userId)
      .orderBy('fired_at', 'desc')
      .orderBy('id', 'desc')
      .limit(RUNS_LISTED)
      .execute(),
  ]);
  return { schedules: schedules.map(scheduleView), runs: runs.map(scheduleRunView) };
}

/** Removes the person's schedule `scheduleId` (in `projectId` when given); false when there is none. */
export async function removeSchedule(
  db: Kysely<CoreTables>,
  principal: Principal,
  scheduleId: string,
  projectId?: string,
): Promise<boolean> {
  if (!isUuid(scheduleId)) return false;
  let query = schedulesDb(db)
    .deleteFrom('code_schedules')
    .where('id', '=', scheduleId)
    .where('user_id', '=', principal.userId);
  if (projectId !== undefined) query = query.where('project_id', '=', projectId);
  return (await query.executeTakeFirst()).numDeletedRows > 0n;
}

export async function removeScheduleOrThrow(db: Kysely<CoreTables>, principal: Principal, scheduleId: string) {
  if (!(await removeSchedule(db, principal, scheduleId))) throw notFound('The schedule');
}
