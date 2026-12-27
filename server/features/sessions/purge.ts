/**
 * The purge of a session in the Trash (design notes 2026-12-02 § C; ./lifecycle.ts puts it there). Re-typed onto
 * main from cc/chat-lifecycle 3ab37932f, on main's hard delete (38fb92c8b). The sessions' purge job (`PURGE_JOB`,
 * hourly, and at once after "Delete forever" or "Empty trash") takes every session whose `purge_after` has come, a
 * few per run, and for each one and its subagents' sessions:
 *
 *  1. empties its events and turns a batch per statement, giving the event loop a turn between batches (a long
 *     session has millions of events: one cascading delete would hold the one writer for seconds), lets go of the
 *     files attached to its words, then deletes its row: the rest that names it cascades (migrations), and the
 *     transcript watcher's rows lose their session (`on delete set null`); its approvals and attention items, kept
 *     by other modules with no foreign key, go too;
 *  2. deletes its files: the attachments and the projectless chat's folder kept for its Claude Code turns, and Claude
 *     Code's own transcript (`projects/<folder>/<id>.jsonl`) with what Claude Code keeps beside it, in every one of
 *     this app's Claude account folders it ran on (a terminal's chats included). A file outside those folders is the
 *     person's own and stays;
 *  3. retires the watcher's rows (./claude-transcripts.ts): every file of the session is known with no session and
 *     never `registered`, so a file that comes back (a terminal's `claude --resume`) is never read in again.
 *
 * The AI ledger, the data trail and what the memory learned stay (owner). Idempotent: a purge cut off is taken again
 * by the next run.
 */
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { sql, type Kysely } from 'kysely';
import { yieldToEventLoop } from '../../core/jobs/yield.ts';
import type { AppServices } from '../../core/module.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { accountFolders } from '../engines/sign-in.ts';
import { removeChatFolders, removeEngineFiles } from './engine-files.ts';
import { hasColumn } from './lifecycle.ts';
import { sessionsDb } from './store.ts';
import { dropTurnAttachments } from './turn-attachments.ts';

export const PURGE_JOB = 'sessions.purgeTrash';
/** How often the job looks for sessions whose time in the Trash is over. */
export const PURGE_EVERY_MS = 60 * 60_000;
/** Sessions purged per run (the next run takes the rest). */
const DUE_PER_RUN = 20;
/** Rows per statement: an event is small, a turn can be megabytes. */
const BATCH = { agent_turn_events: 2000, agent_turns: 50 } as const;
const CLAUDE_ID = /^[\w-]{1,200}$/;

interface ClaudeConversation {
  readonly accountId: string;
  readonly engineSessionId: string;
}

/** Purges every session whose time in the Trash is over (at most `DUE_PER_RUN`). Answers how many. */
export async function purgeDueSessions(services: AppServices): Promise<number> {
  const due = await sessionsDb(services.db)
    .selectFrom('agent_sessions')
    .select('id')
    .where('deleted_at', 'is not', null)
    .where('purge_after', '<=', services.now())
    .where('parent_id', 'is', null)
    .orderBy('purge_after')
    .limit(DUE_PER_RUN)
    .execute();
  let purged = 0;
  for (const row of due) {
    try {
      await purgeSession(services, row.id);
      purged += 1;
    } catch (error) {
      services.log.warn({ err: error, sessionId: row.id }, 'sessions: a session in the Trash was not purged');
    }
  }
  return purged;
}

/** The session and every session under it (its subagents', theirs…). */
async function treeOf(services: AppServices, rootId: string): Promise<readonly string[]> {
  const ids = [rootId];
  // The array grows as it is walked: each child's own children are found in turn.
  for (const id of ids) {
    const children = await sessionsDb(services.db)
      .selectFrom('agent_sessions')
      .select('id')
      .where('parent_id', '=', id)
      .execute();
    ids.push(...children.map((row) => row.id));
  }
  return ids;
}

/** Its Claude Code conversations, per account: resume ids, the ones a clear let go of, and the watcher's. */
async function claudeConversationsOf(
  db: Kysely<unknown>,
  ids: readonly string[],
): Promise<{ readonly conversations: readonly ClaudeConversation[]; readonly paths: readonly string[] }> {
  const pairs = new Map<string, ClaudeConversation>();
  const add = (accountId: string | null, engineSessionId: string): void => {
    if (accountId !== null) pairs.set(`${accountId}/${engineSessionId}`, { accountId, engineSessionId });
  };
  for (const table of ['engine_claude_sessions', 'engine_claude_retired'] as const) {
    if (!(await hasColumn(db, table, 'session_id'))) continue;
    const found = await sql<{ account_id: string; engine_session_id: string }>`
      select account_id, engine_session_id from ${sql.table(table)}
      where session_id in (${sql.join(ids)})`.execute(db);
    for (const row of found.rows) add(row.account_id, row.engine_session_id);
  }
  if (!(await hasColumn(db, 'engine_claude_transcripts', 'session_id')))
    return { conversations: [...pairs.values()], paths: [] };
  const rows = await sql<{ path: string; account_id: string | null; engine_session_id: string }>`
    select path, account_id, engine_session_id from engine_claude_transcripts
    where session_id in (${sql.join(ids)})`.execute(db);
  for (const row of rows.rows) add(row.account_id, row.engine_session_id);
  return { conversations: [...pairs.values()], paths: rows.rows.map((row) => row.path) };
}

/** Deletes one Claude Code conversation from an account's config folder; answers the transcripts removed. */
async function removeClaudeConversation(config: string, engineSessionId: string): Promise<readonly string[]> {
  if (!CLAUDE_ID.test(engineSessionId)) return [];
  const removed: string[] = [];
  const projects = join(config, 'projects');
  for (const folder of await readdir(projects).catch(() => [] as string[])) {
    const file = join(projects, folder, `${engineSessionId}.jsonl`);
    if (
      await rm(file).then(
        () => true,
        () => false,
      )
    )
      removed.push(file);
    await rm(join(projects, folder, engineSessionId), { recursive: true, force: true });
  }
  for (const dir of ['file-history', 'tasks', 'session-env'])
    await rm(join(config, dir, engineSessionId), { recursive: true, force: true });
  const todos = await readdir(join(config, 'todos')).catch(() => [] as string[]);
  for (const name of todos.filter((one) => one.startsWith(`${engineSessionId}-`) && one.endsWith('.json')))
    await rm(join(config, 'todos', name), { force: true });
  return removed;
}

/** Purges one session in the Trash and its subagents' (see the header). A session not in the Trash is left. */
export async function purgeSession(services: AppServices, sessionId: string): Promise<void> {
  const db = sessionsDb(services.db);
  const root = await db
    .selectFrom('agent_sessions')
    .select(['id', 'user_id', 'org_id', 'deleted_at'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  if (root === undefined) return;
  if (root.deleted_at === null) return;
  const ids = await treeOf(services, root.id);
  const raw = services.db as Kysely<unknown>;
  const claude = await claudeConversationsOf(raw, ids);
  for (const id of ids) {
    const turns = await db.selectFrom('agent_turns').select('id').where('session_id', '=', id).execute();
    await dropTurnAttachments(
      services,
      turns.map((turn) => turn.id),
    );
    for (const [table, limit] of Object.entries(BATCH))
      while (
        Number(
          (
            await sql`delete from ${sql.table(table)} where rowid in (
              select rowid from ${sql.table(table)} where session_id = ${id} limit ${limit})`.execute(raw)
          ).numAffectedRows ?? 0,
        ) > 0
      )
        await yieldToEventLoop();
  }
  // What other modules keep for it with no foreign key: its approvals and attention items.
  for (const id of ids) {
    if (await hasColumn(raw, 'approval_requests', 'conversation_id'))
      await sql`delete from approval_requests where conversation_id = ${id}`.execute(raw);
    if (await hasColumn(raw, 'attention_items', 'source'))
      await sql`delete from attention_items where json_extract(source, '$.sessionId') = ${id}`.execute(raw);
  }
  await db.deleteFrom('agent_sessions').where('id', '=', root.id).execute();
  await removeEngineFiles(services, ids);
  await removeChatFolders(services, ids);
  const removed: { path: string; accountId: string; engineSessionId: string }[] = [];
  if (root.org_id !== null)
    for (const { accountId, engineSessionId } of claude.conversations) {
      try {
        const { config } = accountFolders(enginesRoot(services), root.org_id, accountId);
        for (const path of await removeClaudeConversation(config, engineSessionId))
          removed.push({ path, accountId, engineSessionId });
      } catch (error) {
        services.log.warn({ err: error, accountId }, 'sessions: a purged session’s Claude Code files were not removed');
      }
      await yieldToEventLoop();
    }
  await retireWatched(services, root.user_id, claude.paths, removed);
  services.log.info(
    { sessionId: root.id, sessions: ids.length, claudeFiles: removed.length },
    'sessions: a session in the Trash was purged',
  );
}

/** Step 3: every file of the session is known to the watcher as read, with no session and never `registered`. */
async function retireWatched(
  services: AppServices,
  userId: string,
  paths: readonly string[],
  removed: readonly { readonly path: string; readonly accountId: string; readonly engineSessionId: string }[],
): Promise<void> {
  const db = services.db as Kysely<unknown>;
  if (!(await hasColumn(db, 'engine_claude_transcripts', 'session_id'))) return;
  const at = services.now().toISOString();
  for (const path of paths)
    await sql`update engine_claude_transcripts set session_id = null, origin = 'app', updated_at = ${at}
      where path = ${path}`.execute(db);
  for (const file of removed)
    await sql`insert into engine_claude_transcripts
        (path, user_id, account_id, engine_session_id, session_id, project_id, origin, byte_offset, updated_at)
      values (${file.path}, ${userId}, ${file.accountId}, ${file.engineSessionId}, null, null, 'app', 0, ${at})
      on conflict (path) do update set session_id = null, origin = 'app', updated_at = ${at}`.execute(db);
}
