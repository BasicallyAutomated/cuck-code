/**
 * What handed-off work keeps (./migrations/0004_app_link_work.sql; P.6, P.7): one row per piece of work, the state it
 * is in, and its report once the outcome is decided. ./work.ts drives it; nothing else writes these rows.
 */
import type { Kysely } from 'kysely';
import type { AppLinkWorkOutcome } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { LINK_ROW_ID } from './repo.ts';

export type WorkState = 'working' | 'verifying' | 'reporting' | 'reported';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type AppLinkWorkTables = {
  /** Per hub (0010): its own work ids and report numbers. */
  app_link_work: {
    link_id: string;
    work_id: string;
    hub_task_id: string;
    project_id: string;
    session_id: string;
    title: string;
    goal: string;
    state: WorkState;
    turn_id: string;
    attempts: number;
    max_attempts: number;
    outcome: AppLinkWorkOutcome | null;
    summary: string | null;
    seq: number | null;
    decided_at: Date | string | null;
    report_tries: number;
    next_report_at: Date | string | null;
    last_report_error: string | null;
    moved: number | null;
    moved_reason: string | null;
    reported_at: Date | string | null;
    created_at: Date;
    updated_at: Date;
  };
};

/** A piece of work: the hub link it came on and that hub's work id (accounts phase 4b). */
export interface WorkRef {
  readonly linkId: string;
  readonly workId: string;
}

/** The work's ref: its link (none named: the first link's, as before 4b) and its id. */
export const refOfWork = (work: Pick<StoredWork, 'linkId' | 'workId'>): WorkRef => ({
  linkId: work.linkId ?? LINK_ROW_ID,
  workId: work.workId,
});

/**
 * A stored piece of work. Every row read here names its link; a work made in code before accounts phase 4b (a caller
 * that names none) is the first link's (`refOfWork`).
 */
export interface StoredWork extends Omit<WorkRef, 'linkId'> {
  readonly linkId?: string;
  readonly hubTaskId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly title: string;
  readonly goal: string;
  readonly state: WorkState;
  readonly turnId: string;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly outcome: AppLinkWorkOutcome | null;
  readonly summary: string | null;
  readonly seq: number | null;
  readonly decidedAt: string | null;
  readonly reportTries: number;
  readonly nextReportAt: string | null;
  readonly moved: boolean | null;
  readonly movedReason: string | null;
}

const workDb = (db: Kysely<CoreTables>) => db.$extendTables<AppLinkWorkTables>();
const iso = (value: Date | string | null): string | null =>
  value === null ? null : (value instanceof Date ? value : new Date(value)).toISOString();

type Row = AppLinkWorkTables['app_link_work'];

function fromRow(row: Row): StoredWork {
  return {
    linkId: row.link_id,
    workId: row.work_id,
    hubTaskId: row.hub_task_id,
    projectId: row.project_id,
    sessionId: row.session_id,
    title: row.title,
    goal: row.goal,
    state: row.state,
    turnId: row.turn_id,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    outcome: row.outcome,
    summary: row.summary,
    seq: row.seq,
    decidedAt: iso(row.decided_at),
    reportTries: row.report_tries,
    nextReportAt: iso(row.next_report_at),
    moved: row.moved === null ? null : row.moved === 1,
    movedReason: row.moved_reason,
  };
}

/** Keeps a new piece of work (`working`, its first turn); a work id already kept is left as it is. */
export async function keepWork(
  db: Kysely<CoreTables>,
  work: {
    /** The link whose hub handed it off (its report goes there). */
    readonly linkId: string;
    readonly workId: string;
    readonly hubTaskId: string;
    readonly projectId: string;
    readonly sessionId: string;
    readonly title: string;
    readonly goal: string;
    readonly turnId: string;
    readonly maxAttempts: number;
  },
  at: Date,
): Promise<StoredWork> {
  await workDb(db)
    .insertInto('app_link_work')
    .values({
      link_id: work.linkId,
      work_id: work.workId,
      hub_task_id: work.hubTaskId,
      project_id: work.projectId,
      session_id: work.sessionId,
      title: work.title.slice(0, 300),
      goal: work.goal,
      state: 'working',
      turn_id: work.turnId,
      attempts: 1,
      max_attempts: work.maxAttempts,
      outcome: null,
      summary: null,
      seq: null,
      decided_at: null,
      report_tries: 0,
      next_report_at: null,
      last_report_error: null,
      moved: null,
      moved_reason: null,
      reported_at: null,
      created_at: at,
      updated_at: at,
    })
    .onConflict((oc) => oc.columns(['link_id', 'work_id']).doNothing())
    .execute();
  const kept = await workOf(db, work.workId, work.linkId);
  if (kept === null) throw new Error(`the work ${work.workId} was not kept`);
  return kept;
}

export async function workOf(
  db: Kysely<CoreTables>,
  workId: string,
  linkId: string = LINK_ROW_ID,
): Promise<StoredWork | null> {
  const row = await workDb(db)
    .selectFrom('app_link_work')
    .selectAll()
    .where('link_id', '=', linkId)
    .where('work_id', '=', workId)
    .executeTakeFirst();
  return row === undefined ? null : fromRow(row);
}

/** Every piece of work not yet acknowledged by the hub, oldest first (a relaunch picks these up). */
export async function openWork(db: Kysely<CoreTables>): Promise<StoredWork[]> {
  const rows = await workDb(db)
    .selectFrom('app_link_work')
    .selectAll()
    .where('state', '!=', 'reported')
    .orderBy('created_at')
    .execute();
  return rows.map(fromRow);
}

/** How many pieces of work are in each state (the Hub connection line). */
export async function workCounts(db: Kysely<CoreTables>): Promise<Readonly<Record<WorkState, number>>> {
  const rows = await workDb(db)
    .selectFrom('app_link_work')
    .select(['state', (eb) => eb.fn.countAll<number>().as('n')])
    .groupBy('state')
    .execute();
  const counts: Record<WorkState, number> = { working: 0, verifying: 0, reporting: 0, reported: 0 };
  for (const row of rows) counts[row.state] = row.n;
  return counts;
}

/** The verifier is running on the turn the agent just finished. */
export async function markVerifying(db: Kysely<CoreTables>, { linkId, workId }: WorkRef, at: Date): Promise<void> {
  await workDb(db)
    .updateTable('app_link_work')
    .set({ state: 'verifying', updated_at: at })
    .where('link_id', '=', linkId)
    .where('work_id', '=', workId)
    .where('state', '=', 'working')
    .execute();
}

/** The verifier sent it back: the agent's next turn runs (one more attempt). */
export async function markRetried(
  db: Kysely<CoreTables>,
  { linkId, workId }: WorkRef,
  turnId: string,
  at: Date,
): Promise<void> {
  await workDb(db)
    .updateTable('app_link_work')
    .set((eb) => ({ state: 'working', turn_id: turnId, attempts: eb('attempts', '+', 1), updated_at: at }))
    .where('link_id', '=', linkId)
    .where('work_id', '=', workId)
    .where('state', '=', 'verifying')
    .execute();
}

/**
 * The outcome is decided: the report's body is fixed now (its `seq` the link's next: each hub numbers its own reports), and it is sent until the hub
 * acknowledges it. Only a piece of work still `verifying` is decided (a second decision for the same work is a no-op).
 */
export async function decide(
  db: Kysely<CoreTables>,
  { linkId, workId }: WorkRef,
  outcome: AppLinkWorkOutcome,
  summary: string,
  at: Date,
): Promise<void> {
  await db.transaction().execute(async (tx) => {
    const handle = workDb(tx);
    const last = await handle
      .selectFrom('app_link_work')
      .select((eb) => eb.fn.max('seq').as('seq'))
      .where('link_id', '=', linkId)
      .executeTakeFirst();
    await handle
      .updateTable('app_link_work')
      .set({
        state: 'reporting',
        outcome,
        summary,
        seq: (last?.seq ?? 0) + 1,
        decided_at: at,
        next_report_at: at,
        updated_at: at,
      })
      .where('link_id', '=', linkId)
      .where('work_id', '=', workId)
      .where('state', '=', 'verifying')
      .execute();
  });
}

/** A report the hub did not acknowledge: tried again at `next`. */
export async function reportFailed(
  db: Kysely<CoreTables>,
  { linkId, workId }: WorkRef,
  error: string,
  next: Date,
  at: Date,
): Promise<void> {
  await workDb(db)
    .updateTable('app_link_work')
    .set((eb) => ({
      report_tries: eb('report_tries', '+', 1),
      last_report_error: error.slice(0, 300),
      next_report_at: next,
      updated_at: at,
    }))
    .where('link_id', '=', linkId)
    .where('work_id', '=', workId)
    .where('state', '=', 'reporting')
    .execute();
}

/** The hub acknowledged the report. */
export async function markReported(
  db: Kysely<CoreTables>,
  { linkId, workId }: WorkRef,
  answer: { readonly moved: boolean; readonly reason?: string },
  at: Date,
): Promise<void> {
  await workDb(db)
    .updateTable('app_link_work')
    .set((eb) => ({
      state: 'reported',
      moved: answer.moved ? 1 : 0,
      moved_reason: answer.reason ?? null,
      report_tries: eb('report_tries', '+', 1),
      last_report_error: null,
      next_report_at: null,
      reported_at: at,
      updated_at: at,
    }))
    .where('link_id', '=', linkId)
    .where('work_id', '=', workId)
    .where('state', '=', 'reporting')
    .execute();
}
