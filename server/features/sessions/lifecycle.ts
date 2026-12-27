/**
 * Archive, the Trash and Restore (design notes 2026-12-02 § C; migration 0034; src/api/contract/code.ts ›
 * `CodeSession.archivedAt`, `deleteCodeSession`, `restoreCodeSession`, `listCodeShelf`). Re-typed onto main from
 * cc/chat-lifecycle 8c411f3e1.
 *
 *  - ARCHIVE replaced Close: the session takes no more replies, its scratch folder goes (as Close did: ./service.ts ›
 *    `closeSession`), it is unpinned and leaves the lists, and it keeps every row. Its status is `closed` (the word
 *    older clients and the hub read). Unarchive makes it `idle` again; its folder is made again on its next turn.
 *  - DELETE moves it to the TRASH: closed the same way, then hidden from every reader at once (./store.ts ›
 *    `getSession` finds no session in the Trash), its pending approvals cancelled and its attention items dismissed.
 *    It is purged `CODE_TRASH_DAYS` later (./purge.ts) unless it is restored first; Restore brings it back as it was
 *    (archived again if it was archived). What the memory learned from it stays (owner).
 *  - Both are refused while it answers and while it is open in its terminal; Delete also while a Chat-tab chat uses it
 *    (delete that chat instead: its delete moves the session to the Trash, ../chat/routes.ts).
 *  - The Archived list and the Trash (`listCodeShelf`): the person's put-away sessions across projects and their
 *    projectless chats, newest first.
 */
import { sql, type Kysely } from 'kysely';
import {
  CODE_TRASH_DAYS,
  type CodeSession,
  type CodeShelf,
  type CodeShelfEntry,
  type ListCodeShelfResult,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { chatDb } from '../chat/repo.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { visibleProjects } from '../code/projects-service.ts';
import { hintChatStrip } from './chat-strip-hints.ts';
import { savedEffortOf } from './choice.ts';
import { pinnedAtOf } from './pin-order.ts';
import { asProjectless } from './projectless.ts';
import { findChatsContainer } from './projectless-runtime.ts';
import { closeSession, ownerOf, sessionAnswering, sessionFor } from './service.ts';
import { maySeeSessionsOf } from './session-access.ts';
import { asOwner, sessionOf, sessionsDb, type SessionsDb } from './store.ts';
import { IN_TERMINAL_MESSAGE, isInTerminal } from './terminal/registry.ts';
import { codeSessionOf } from './view.ts';

/** How long a session stays in the Trash. */
export const TRASH_MS = CODE_TRASH_DAYS * 24 * 60 * 60_000;
/** At most this many sessions on one list. */
const SHELF_LIMIT = 200;

const isoOrNull = (value: Date | null): string | null => (value === null ? null : value.toISOString());

/** The session row's archive and clear fields as the contract says them. */
export const shelfFieldsOf = (row: {
  readonly archived_at: Date | null;
  readonly cleared_at: Date | null;
}): Pick<CodeSession, 'archivedAt' | 'clearedAt'> => ({
  archivedAt: isoOrNull(row.archived_at),
  clearedAt: isoOrNull(row.cleared_at),
});

/** The session's archive and clear fields (the store's session does not carry them). */
export async function sessionShelfOf(
  db: Kysely<CoreTables>,
  sessionId: string,
): Promise<Pick<CodeSession, 'archivedAt' | 'clearedAt'>> {
  const row = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select(['archived_at', 'cleared_at'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  return row === undefined ? { archivedAt: null, clearedAt: null } : shelfFieldsOf(row);
}

const known = new WeakMap<object, Map<string, boolean>>();

/** Whether this app's database has `table.column` (a module composed out has neither). Cached per handle. */
export async function hasColumn<T>(db: Kysely<T>, table: string, column: string): Promise<boolean> {
  const cache = known.get(db) ?? new Map<string, boolean>();
  known.set(db, cache);
  const key = `${table}.${column}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const rows = await sql<{ name: string }>`select name from pragma_table_info(${table})`.execute(db);
  const has = rows.rows.some((row) => row.name === column);
  cache.set(key, has);
  return has;
}

/** Refuses what would change a session under a running reply or its open terminal. */
function refuseBusy(services: AppServices, sessionId: string): void {
  if (sessionAnswering(services, sessionId)) throw validation('This session is answering: stop it first.');
  if (isInTerminal(services, sessionId)) throw conflict(IN_TERMINAL_MESSAGE);
}

/** Archives the session (see the header); archiving an archived one changes nothing. */
export async function archiveSession(services: AppServices, principal: Principal, sessionId: string): Promise<void> {
  const session = await sessionFor(services, principal, sessionId);
  refuseBusy(services, sessionId);
  if (session.status !== 'closed') await closeSession(services, principal, sessionId);
  await asOwner(services, ownerOf(principal), (db) =>
    db
      .updateTable('agent_sessions')
      .set({ archived_at: services.now(), pinned_at: null })
      .where('id', '=', sessionId)
      .where('archived_at', 'is', null)
      .execute(),
  );
}

/** Unarchives the session: it takes replies again. */
export async function unarchiveSession(services: AppServices, principal: Principal, sessionId: string): Promise<void> {
  await sessionFor(services, principal, sessionId);
  await asOwner(services, ownerOf(principal), (db) =>
    db
      .updateTable('agent_sessions')
      .set({ archived_at: null, status: 'idle', updated_at: services.now() })
      .where('id', '=', sessionId)
      .where('status', '=', 'closed')
      .execute(),
  );
  hintChatStrip(services, ownerOf(principal).userId);
}

/**
 * The Trash's rows for a session, in the caller's transaction: hidden at once (closed, unpinned, its purge time set),
 * its pending approvals cancelled and its open attention items dismissed. Answers whether it moved (false: already in
 * the Trash, or not found). Closing it (its folders, its workers) is the caller's (`trashSession`).
 */
export async function trashSessionRows(
  db: Kysely<CoreTables>,
  sessionId: string,
  now: Date,
  /** When it is purged (default: `TRASH_MS` on; a temporary chat's: now). */
  purgeAfter = new Date(now.getTime() + TRASH_MS),
): Promise<boolean> {
  const moved = await sessionsDb(db)
    .updateTable('agent_sessions')
    .set({ status: 'closed', deleted_at: now, purge_after: purgeAfter, pinned_at: null })
    .where('id', '=', sessionId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst();
  if (Number(moved.numUpdatedRows) === 0) return false;
  // Nothing waits on a chat nobody can open (each only where its module is composed in).
  if (await hasColumn(db, 'approval_requests', 'conversation_id'))
    await sql`update approval_requests set status = 'cancelled'
      where conversation_id = ${sessionId} and status = 'pending'`.execute(db);
  if (await hasColumn(db, 'attention_items', 'source'))
    await sql`update attention_items set status = 'dismissed', resolved_at = ${now.toISOString()}
      where status = 'open' and json_extract(source, '$.sessionId') = ${sessionId}`.execute(db);
  return true;
}

/** Delete (`deleteCodeSession`): moves the session to the Trash (see the header). */
export async function trashSession(services: AppServices, principal: Principal, sessionId: string): Promise<null> {
  const session = await sessionFor(services, principal, sessionId);
  refuseBusy(services, sessionId);
  const owner = ownerOf(principal);
  // A Chat-tab chat's agent session: deleting that chat is what puts it away (it names no session to restore into).
  if (moduleRuns(services, 'chat')) {
    const chat = await asOwner(services, owner, (db) =>
      chatDb(db)
        .selectFrom('chat_conversations')
        .select('title')
        .where('agent_session_id', '=', sessionId)
        .executeTakeFirst(),
    );
    if (chat !== undefined)
      throw validation(`This session is the agent of the chat "${chat.title}": delete that chat instead.`);
  }
  if (session.status !== 'closed') await closeSession(services, principal, sessionId);
  await asOwner(services, owner, (db) => trashSessionRows(db, sessionId, services.now()));
  hintChatStrip(services, owner.userId);
  return null;
}

/** The person's session in the Trash (not yet due), else not found. */
async function trashedOf(services: AppServices, principal: Principal, sessionId: string) {
  const owner = ownerOf(principal);
  const row = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_sessions')
      .select(['id', 'project_id', 'purge_after'])
      .where('id', '=', sessionId)
      .where('user_id', '=', owner.userId)
      .where('deleted_at', 'is not', null)
      .executeTakeFirst(),
  );
  if (row === undefined || !(await maySeeSessionsOf(services, principal, row.project_id)))
    throw notFound('The session in the Trash');
  return row;
}

/** Restore (`restoreCodeSession`): back as it was before (archived again when it was, else open). */
export async function restoreSession(services: AppServices, principal: Principal, sessionId: string): Promise<void> {
  const row = await trashedOf(services, principal, sessionId);
  const now = services.now();
  if (row.purge_after !== null && row.purge_after <= now) throw notFound('The session in the Trash');
  await asOwner(services, ownerOf(principal), (db) =>
    db
      .updateTable('agent_sessions')
      .set({
        deleted_at: null,
        purge_after: null,
        status: sql<'closed' | 'idle'>`case when archived_at is null then 'idle' else 'closed' end`,
        updated_at: now,
      })
      .where('id', '=', sessionId)
      .execute(),
  );
  hintChatStrip(services, ownerOf(principal).userId);
}

/** "Delete forever" (`purgeCodeSession`): its time in the Trash is over now; answers 1 (0: it was already due). */
export async function purgeNow(services: AppServices, principal: Principal, sessionId: string): Promise<number> {
  await trashedOf(services, principal, sessionId);
  const now = services.now();
  const moved = await asOwner(services, ownerOf(principal), (db) =>
    db
      .updateTable('agent_sessions')
      .set({ purge_after: now })
      .where('id', '=', sessionId)
      .where('purge_after', '>', now)
      .executeTakeFirst(),
  );
  return Number(moved.numUpdatedRows);
}

/** "Empty trash" (`emptyCodeTrash`): every session in the person's Trash is due now; answers how many. */
export async function emptyTrash(services: AppServices, principal: Principal): Promise<number> {
  const owner = ownerOf(principal);
  const now = services.now();
  const moved = await asOwner(services, owner, (db) =>
    db
      .updateTable('agent_sessions')
      .set({ purge_after: now })
      .where('user_id', '=', owner.userId)
      .where('deleted_at', 'is not', null)
      .where('purge_after', '>', now)
      .executeTakeFirst(),
  );
  return Number(moved.numUpdatedRows);
}

/** The rows of one list, newest put away first. */
function shelfRows(db: SessionsDb, userId: string, shelf: CodeShelf, now: Date) {
  const base = db
    .selectFrom('agent_sessions')
    .selectAll()
    .where('user_id', '=', userId)
    .where('parent_id', 'is', null)
    .where('status', '=', 'closed');
  const listed =
    shelf === 'trash'
      ? base.where('deleted_at', 'is not', null).where('purge_after', '>', now).orderBy('deleted_at', 'desc')
      : base.where('deleted_at', 'is', null).where('archived_at', 'is not', null).orderBy('archived_at', 'desc');
  return listed.orderBy('id', 'desc').limit(SHELF_LIMIT).execute();
}

/** `listCodeShelf`: the Archived list or the Trash (see the header). */
export async function listShelf(
  services: AppServices,
  principal: Principal,
  shelf: CodeShelf,
): Promise<ListCodeShelfResult> {
  const owner = ownerOf(principal);
  const rows = await asOwner(services, owner, (db) => shelfRows(db, owner.userId, shelf, services.now()));
  if (rows.length === 0) return { shelf, entries: [] };
  const projectIds = [...new Set(rows.map((row) => row.project_id))];
  const projects = await visibleProjects(projectsDb(services.db), principal).where('p.id', 'in', projectIds).execute();
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const chats = await findChatsContainer(services, principal);
  const counts = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turns')
      .select((eb) => ['session_id', eb.fn.countAll<number | bigint>().as('turns')])
      .where(
        'session_id',
        'in',
        rows.map((row) => row.id),
      )
      .where('status', '<>', 'running')
      .where('rewound_at', 'is', null)
      .groupBy('session_id')
      .execute(),
  );
  const turnsOf = new Map(counts.map((row) => [row.session_id, Number(row.turns)]));
  const entries: CodeShelfEntry[] = [];
  for (const row of rows) {
    const projectless = row.project_id === chats;
    const name = names.get(row.project_id);
    // A session in a project the person can no longer see is left out.
    if (!projectless && name === undefined) continue;
    const view: CodeSession = {
      ...codeSessionOf(sessionOf(row), (turnsOf.get(row.id) ?? 0) * 2, row.tool_host, null, {
        focusPath: row.focus_path,
        areaId: row.area_id,
      }),
      modelId: row.model_id,
      effort: savedEffortOf(row),
      pinnedAt: pinnedAtOf(row),
      ...shelfFieldsOf(row),
    };
    entries.push({
      session: projectless ? asProjectless(view) : view,
      projectName: projectless ? null : (name ?? null),
      purgeAt: shelf === 'trash' ? isoOrNull(row.purge_after) : null,
    });
  }
  return { shelf, entries };
}
