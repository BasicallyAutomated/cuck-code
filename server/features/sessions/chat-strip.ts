/**
 * The Code tab's chat strip (2026-11-29; migration 0020,
 * src/api/contract/code.ts › CodeChatStripEntry).
 *
 *  - `listCodeChatStrip` reads SESSION ROWS ONLY: never a turn, never a message (a session can hold 200 MB of turns,
 *    and the person has hundreds). Its recency is `activity_at`, which the migration's triggers keep from each turn's
 *    save, and its state is the row's status plus the live registry's (./service.ts).
 *  - The first page holds every running chat, then every chat waiting on the person (an open question, a permission to
 *    grant, an edit to review), all of them even past `limit`, then the newest of the rest; `before` pages continue
 *    the rest by (`activity`, `id`), newest first. A chat in a project the person can no longer see is left out (as
 *    ./pins.ts), and so is one whose project the current view does not list (accounts phase 3c: the view's rule of the
 *    projects list, ../code/projects-repo.ts › listedIn; an admin's personal project is not an organisation's). A
 *    projectless chat is the person's own: in every view. `total` counts by the same rule (the walk of 2026-12-04 read
 *    "All chats (4)" over 2 listed).
 *  - `markCodeSessionSeen` stamps `seen_at` with the server's clock; a session is unseen while its activity is later.
 *  - Every change the strip shows tells the person's open pages over realtime (./chat-strip-hints.ts), so the page
 *    asks again instead of polling.
 */
import { sql } from 'kysely';
import {
  orderChatStrip,
  type CodeChatStripEntry,
  type ListCodeChatStripResult,
  type MarkCodeSessionSeenResult,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { cursorOf, cursorValues, type SortKey } from '../../core/db/paging.ts';
import type { AppServices } from '../../core/module.ts';
import { listedIn, projectsDb } from '../code/projects-repo.ts';
import { visibleProjects } from '../code/projects-service.ts';
import { hintChatStrip } from './chat-strip-hints.ts';
import { findChatsContainer } from './projectless-runtime.ts';
import { ownerOf, sessionFor, waitsOnPerson } from './service.ts';
import { asOwner, type SessionTables } from './store.ts';

/** How many chats a page holds when the page does not say. */
export const CHAT_STRIP_DEFAULT_LIMIT = 20;
/** The most a page holds. */
export const CHAT_STRIP_MAX_LIMIT = 100;

/** A session's recency: its newest reply's end, else its start (a session with no reply yet). */
// An expression, so SQLite answers it as stored (ISO text), not as a Date.
const ACTIVITY = sql<Date | string>`coalesce(activity_at, created_at)`;
const KEYS: readonly SortKey[] = [
  { ref: ACTIVITY, kind: 'timestamp' },
  { ref: 'id', kind: 'uuid' },
];

/** A cursor before every chat of the rest (a first page the live chats filled): later than any real activity. */
const REST_START = cursorOf([new Date('9999-12-31T23:59:59.999Z'), 'ffffffff-ffff-ffff-ffff-ffffffffffff']);

/** The statuses whose turn is under way (a parked turn reads as running, as ./view.ts says it). */
const LIVE_STATUSES = ['running', 'waiting', 'parked'] as const;

const asDate = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));

/** The strip's state of a session: the row's status, with a running turn that waits on the person said `waiting`. */
export function stripStatusOf(status: SessionTables['agent_sessions']['status'], waitingOnPerson: boolean): string {
  if (status === 'waiting') return 'waiting';
  if (status === 'running' || status === 'parked') return waitingOnPerson ? 'waiting' : 'running';
  return 'idle';
}

/** Unseen: something happened after the person last opened it (or it has activity and was never opened). */
export function isUnseen(activity: Date, seenAt: Date | null, createdAt: Date | null = null): boolean {
  if (seenAt === null) return createdAt === null || activity.getTime() > createdAt.getTime();
  return activity.getTime() > seenAt.getTime();
}

/** `listCodeChatStrip`: one page of the person's open chats (see the file's head for the order). */
export async function listChatStrip(
  services: AppServices,
  principal: Principal,
  query: { readonly limit?: number | undefined; readonly before?: string | undefined },
): Promise<ListCodeChatStripResult> {
  const owner = ownerOf(principal);
  const limit = Math.min(Math.max(query.limit ?? CHAT_STRIP_DEFAULT_LIMIT, 1), CHAT_STRIP_MAX_LIMIT);
  const at = query.before === undefined ? null : cursorValues(query.before, KEYS);
  const { live, rest, perProject } = await asOwner(services, owner, async (db) => {
    const open = () =>
      db
        .selectFrom('agent_sessions')
        .where('user_id', '=', owner.userId)
        .where('parent_id', 'is', null)
        .where('status', '<>', 'closed');
    const columns = ['id', 'project_id', 'title', 'status', 'seen_at', 'created_at'] as const;
    // Every chat under way, on the first page only (there are a handful; they always lead the strip).
    const live =
      at === null
        ? await open()
            .select([...columns, ACTIVITY.as('activity')])
            .where('status', 'in', LIVE_STATUSES)
            .execute()
        : [];
    let after = open()
      .select([...columns, ACTIVITY.as('activity')])
      .where('status', 'not in', LIVE_STATUSES);
    if (at !== null) {
      const [activity, id] = at as [Date, string];
      after = after.where(sql<boolean>`(${ACTIVITY} < ${activity} or (${ACTIVITY} = ${activity} and id < ${id}))`);
    }
    const rest = await after
      .orderBy(ACTIVITY, 'desc')
      .orderBy('id', 'desc')
      .limit(Math.max(limit - live.length, 0) + 1)
      .execute();
    // The count follows the listing's rule below, so it is taken per project and kept for the projects the view lists.
    const perProject = await open()
      .select((eb) => ['project_id', eb.fn.countAll<number>().as('n')])
      .groupBy('project_id')
      .execute();
    return { live, rest, perProject };
  });
  // Every live chat is on the first page, even past `limit`; the rest fill what is left of it.
  const room = Math.max(limit - live.length, 0);
  const shownRest = rest.slice(0, room);
  const rows = [...live, ...shownRest];
  const last = shownRest.at(-1);
  const nextCursor =
    rest.length > room ? (last === undefined ? REST_START : cursorOf([asDate(last.activity), last.id])) : null;

  // Every project the person has an open chat in (the page's among them): the ones this view lists, with their names.
  const projectIds = perProject.map((group) => group.project_id);
  const chats = await findChatsContainer(services, principal);
  const projects =
    projectIds.length === 0
      ? []
      : await visibleProjects(projectsDb(services.db), principal, listedIn)
          .clearSelect()
          .select(['p.id', 'p.name'])
          .where('p.id', 'in', projectIds)
          .execute();
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const listed = (projectId: string): boolean => projectId === chats || names.has(projectId);
  const total = perProject.reduce((sum, group) => sum + (listed(group.project_id) ? group.n : 0), 0);
  const entries: CodeChatStripEntry[] = [];
  for (const row of rows) {
    const projectless = row.project_id === chats;
    const name = names.get(row.project_id);
    // A project the person cannot see any more (left the organisation, removed as a member), or not in this view.
    if (!projectless && name === undefined) continue;
    const activity = asDate(row.activity);
    entries.push({
      sessionId: row.id,
      projectId: row.project_id,
      projectName: projectless ? null : (name ?? null),
      projectless,
      title: row.title,
      status: stripStatusOf(row.status, waitsOnPerson(services, row.id)),
      activityAt: activity.toISOString(),
      unseen: isUnseen(activity, row.seen_at, row.seen_at === null ? asDate(row.created_at) : null),
    });
  }
  // The live ones lead (running, then waiting); the rest keep the query's order, which is the same rule.
  return { chats: orderChatStrip(entries), total, nextCursor };
}

/** `markCodeSessionSeen`: the person has seen the session as it is now (its dot clears on every device). */
export async function markSessionSeen(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<MarkCodeSessionSeenResult> {
  const session = await sessionFor(services, principal, sessionId);
  const owner = ownerOf(principal);
  const at = services.now();
  await asOwner(services, owner, (db) =>
    db
      .updateTable('agent_sessions')
      .set({ seen_at: at })
      .where('id', '=', session.id)
      .where('user_id', '=', owner.userId)
      .execute(),
  );
  hintChatStrip(services, owner.userId);
  return { sessionId: session.id, seenAt: at.toISOString() };
}
