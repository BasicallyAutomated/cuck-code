/**
 * What the hub's typed ops keep here (../migrations/0002_app_link_remote.sql): the hub job each project belongs to
 * (`projects.linkJob`, read by P.5's Code tab and P.8's spend) and the hub tasks handed off to sessions. Accounts phase
 * 4b (../migrations/0010): all of it per link: a hub's op reads and changes only its own link's rows (the first
 * link's, 'link', when a caller names none, as before).
 */
import { sql, type Kysely } from 'kysely';
import type { AppLinkLinkedJob } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { LINK_ROW_ID } from '../repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type AppLinkRemoteTables = {
  /** Per hub (0010): each hub links the project to one job of its own. */
  app_link_project_jobs: {
    link_id: string;
    project_id: string;
    launch_site_job_id: string;
    business_id: string;
    linked_by: string;
    linked_at: Date;
  };
  app_link_turns: {
    /** The hub that started the turn (0010). */
    link_id: string;
    run_key: string;
    session_id: string;
    project_id: string;
    started_at: Date;
    seq: number;
  };
  /** Per hub (0010): two hubs' task ids are two tasks. */
  app_link_handoffs: {
    link_id: string;
    hub_task_id: string;
    project_id: string;
    session_id: string;
    message_id: string;
    title: string;
    handed_by: string;
    handed_at: Date;
  };
};

const remoteDb = (db: Kysely<CoreTables>) => db.$extendTables<AppLinkRemoteTables>();
const iso = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString();

/** Links a project to a job of the link's hub (replacing any earlier one of that link; another link's stays). */
export async function linkJob(
  db: Kysely<CoreTables>,
  job: { readonly projectId: string; readonly launchSiteJobId: string; readonly businessId: string },
  by: string,
  at: Date,
  linkId: string = LINK_ROW_ID,
): Promise<AppLinkLinkedJob> {
  const values = {
    link_id: linkId,
    project_id: job.projectId,
    launch_site_job_id: job.launchSiteJobId,
    business_id: job.businessId,
    linked_by: by,
    linked_at: at,
  };
  await remoteDb(db)
    .insertInto('app_link_project_jobs')
    .values(values)
    .onConflict((oc) =>
      oc.columns(['link_id', 'project_id']).doUpdateSet({
        launch_site_job_id: job.launchSiteJobId,
        business_id: job.businessId,
        linked_by: by,
        linked_at: at,
      }),
    )
    .execute();
  return { ...job, linkedAt: at.toISOString() };
}

/** The job of the link's hub a project belongs to (P.5 and P.8 read it), or null. */
export async function linkedJobOf(
  db: Kysely<CoreTables>,
  projectId: string,
  linkId: string = LINK_ROW_ID,
): Promise<AppLinkLinkedJob | null> {
  const row = await remoteDb(db)
    .selectFrom('app_link_project_jobs')
    .selectAll()
    .where('link_id', '=', linkId)
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        projectId: row.project_id,
        launchSiteJobId: row.launch_site_job_id,
        businessId: row.business_id,
        linkedAt: iso(row.linked_at),
      };
}

/**
 * Unlinks a project from its job of the link's hub (`projects.unlinkJob`, or the person in the app); the job it had,
 * or null. Another link's job for the project stays.
 */
export async function unlinkJob(
  db: Kysely<CoreTables>,
  projectId: string,
  linkId: string = LINK_ROW_ID,
): Promise<AppLinkLinkedJob | null> {
  const had = await linkedJobOf(db, projectId, linkId);
  if (had !== null)
    await remoteDb(db)
      .deleteFrom('app_link_project_jobs')
      .where('link_id', '=', linkId)
      .where('project_id', '=', projectId)
      .execute();
  return had;
}

/** Every link a project has a job on, the first link's first, then by when it was linked. */
export async function jobLinksOf(db: Kysely<CoreTables>, projectId: string): Promise<readonly string[]> {
  const rows = await remoteDb(db)
    .selectFrom('app_link_project_jobs')
    .select(['link_id', 'linked_at'])
    .where('project_id', '=', projectId)
    .orderBy('linked_at')
    .execute();
  const ids = rows.map((row) => row.link_id);
  return [...ids.filter((id) => id === LINK_ROW_ID), ...ids.filter((id) => id !== LINK_ROW_ID)];
}

/**
 * The hub job a project belongs to, read by the producers outside the link (P.8's spend, P.15's insights), with the
 * link whose hub it is (the row goes to that hub): the first link's job, else the earliest other's. Null when it has
 * none, or when this database holds no link tables (the app-link module is not running here).
 */
export async function linkedJobIfAny(
  db: Kysely<CoreTables>,
  projectId: string,
): Promise<(AppLinkLinkedJob & { readonly linkId: string }) | null> {
  const { rows } = await sql<{ n: number }>`
    select count(*) as n from sqlite_master where type = 'table' and name = 'app_link_project_jobs'`.execute(db);
  if ((rows[0]?.n ?? 0) === 0) return null;
  const [linkId] = await jobLinksOf(db, projectId);
  if (linkId === undefined) return null;
  const job = await linkedJobOf(db, projectId, linkId);
  return job === null ? null : { ...job, linkId };
}

/** Every job of the link's hub, by project (the project set that hub is sent carries them; no other hub's). */
export async function linkedJobs(
  db: Kysely<CoreTables>,
  linkId: string = LINK_ROW_ID,
): Promise<ReadonlyMap<string, AppLinkLinkedJob>> {
  const rows = await remoteDb(db)
    .selectFrom('app_link_project_jobs')
    .selectAll()
    .where('link_id', '=', linkId)
    .execute();
  return new Map(
    rows.map((row) => [
      row.project_id,
      {
        projectId: row.project_id,
        launchSiteJobId: row.launch_site_job_id,
        businessId: row.business_id,
        linkedAt: iso(row.linked_at),
      },
    ]),
  );
}

export interface StoredHandoff {
  readonly hubTaskId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly messageId: string;
}

/** The hand-off of the link's hub task `hubTaskId`, or null (another hub's same task id is another task). */
export async function handoffOf(
  db: Kysely<CoreTables>,
  hubTaskId: string,
  linkId: string = LINK_ROW_ID,
): Promise<StoredHandoff | null> {
  const row = await remoteDb(db)
    .selectFrom('app_link_handoffs')
    .selectAll()
    .where('link_id', '=', linkId)
    .where('hub_task_id', '=', hubTaskId)
    .executeTakeFirst();
  return row === undefined
    ? null
    : { hubTaskId: row.hub_task_id, projectId: row.project_id, sessionId: row.session_id, messageId: row.message_id };
}

export async function recordHandoff(
  db: Kysely<CoreTables>,
  handoff: StoredHandoff & { readonly title: string },
  by: string,
  at: Date,
  linkId: string = LINK_ROW_ID,
): Promise<void> {
  await remoteDb(db)
    .insertInto('app_link_handoffs')
    .values({
      link_id: linkId,
      hub_task_id: handoff.hubTaskId,
      project_id: handoff.projectId,
      session_id: handoff.sessionId,
      message_id: handoff.messageId,
      title: handoff.title.slice(0, 300),
      handed_by: by,
      handed_at: at,
    })
    .onConflict((oc) => oc.columns(['link_id', 'hub_task_id']).doNothing())
    .execute();
}

/** A turn started through the link `linkId` (its reply id), after the ones before it in its session. */
export async function recordTurn(
  db: Kysely<CoreTables>,
  turn: { readonly runKey: string; readonly sessionId: string; readonly projectId: string },
  at: Date,
  linkId: string = LINK_ROW_ID,
): Promise<void> {
  const handle = remoteDb(db);
  const last = await handle
    .selectFrom('app_link_turns')
    .select((eb) => eb.fn.max('seq').as('seq'))
    .where('session_id', '=', turn.sessionId)
    .executeTakeFirst();
  await handle
    .insertInto('app_link_turns')
    .values({
      link_id: linkId,
      run_key: turn.runKey,
      session_id: turn.sessionId,
      project_id: turn.projectId,
      started_at: at,
      seq: (last?.seq ?? 0) + 1,
    })
    .onConflict((oc) => oc.column('run_key').doNothing())
    .execute();
}

/**
 * The link whose hub last started a turn of the session (its hub tools and reports are that hub's), or null when none
 * did (a session of this app's own: the primary link's).
 */
export async function linkOfSession(db: Kysely<CoreTables>, sessionId: string): Promise<string | null> {
  const row = await remoteDb(db)
    .selectFrom('app_link_turns')
    .select('link_id')
    .where('session_id', '=', sessionId)
    .orderBy('seq', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row?.link_id ?? null;
}

/** The session's turns started through the links, oldest first (their reply ids). */
export async function linkTurnsOf(db: Kysely<CoreTables>, sessionId: string): Promise<string[]> {
  const rows = await remoteDb(db)
    .selectFrom('app_link_turns')
    .select('run_key')
    .where('session_id', '=', sessionId)
    .orderBy('seq')
    .execute();
  return rows.map((row) => row.run_key);
}
