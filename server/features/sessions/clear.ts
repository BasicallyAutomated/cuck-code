/**
 * Clear (`/clear`, `clearCodeSession`; design notes 2026-12-02 § C): the same session, with no history. The
 * owner's choices: the old turns stay viewable behind a "cleared, view earlier" divider (kept, not deleted), and the
 * worktree or lane stays. Re-typed onto main from cc/chat-lifecycle 52eee5f5a, on main's rewind (./rewind.ts).
 *
 *  1. Every settled turn on show is marked `cleared_at` and `rewound_at` together: every history a turn is built from
 *     leaves rewound turns out (the store's `listTurns`, the Claude Code handoff, review context, counts), and the
 *     transcript still shows cleared ones (./message-pages.ts); the client draws them behind the divider (every message
 *     created before `CodeSession.clearedAt`). No file is restored. The next turn follows the newest cleared turn
 *     (./store.ts › `saveTurn`), so it is no new version of the session's first turn.
 *  2. The Claude Code conversations it ran in are remembered (`engine_claude_retired`), so a purge still deletes their
 *     files once the resume rows are gone.
 *  3. The conversation is rewound to nothing (./rewind.ts › `rewindConversation` with no turn kept): the runtime
 *     journal gets a `rewind` from the first cleared turn (no compaction summary of them stands), Claude Code's
 *     transcripts are retired from the watcher and its resume row goes (a fresh conversation, no handoff: no turn is
 *     left to hand over), and Codex's and OpenCode's conversations are let go.
 *  4. What the memory learned stays.
 * Refused while it answers, while it is open in its terminal, and for an archived session.
 */
import { sql, type Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { hasColumn } from './lifecycle.ts';
import { rewindConversation } from './rewind.ts';
import { ownerOf, sessionAnswering, sessionFor } from './service.ts';
import { asOwner } from './store.ts';
import { IN_TERMINAL_MESSAGE, isInTerminal } from './terminal/registry.ts';

export async function clearSession(services: AppServices, principal: Principal, sessionId: string): Promise<void> {
  const session = await sessionFor(services, principal, sessionId);
  if (session.status === 'closed') throw conflict('This session is archived: unarchive it first.');
  if (sessionAnswering(services, sessionId)) throw conflict('This session is answering: stop it before you clear it.');
  if (isInTerminal(services, sessionId)) throw conflict(IN_TERMINAL_MESSAGE);
  const owner = ownerOf(principal);
  const now = services.now();
  const cleared = await asOwner(services, owner, async (db) => {
    const turns = await db
      .updateTable('agent_turns')
      .set({ rewound_at: now, cleared_at: now })
      .where('session_id', '=', sessionId)
      .where('user_id', '=', owner.userId)
      .where('rewound_at', 'is', null)
      .where('status', '<>', 'running')
      .returning(['id', 'started_at'])
      .execute();
    await db.updateTable('agent_sessions').set({ cleared_at: now }).where('id', '=', sessionId).execute();
    const raw = db as unknown as Kysely<unknown>;
    if (await hasColumn(raw, 'engine_claude_sessions', 'engine_session_id'))
      await sql`insert or ignore into engine_claude_retired (session_id, account_id, engine_session_id, retired_at)
        select session_id, account_id, engine_session_id, ${now.toISOString()} from engine_claude_sessions
        where session_id = ${sessionId}`.execute(raw);
    return turns;
  });
  const first = [...cleared].sort((a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime())[0];
  await rewindConversation(services, owner, sessionId, { fromTurnId: first?.id ?? null }, []);
}
