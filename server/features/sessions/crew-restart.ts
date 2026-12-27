/**
 * Workers a restart cut off (backlog killed-background-work, no-resume-checkpoint): a crew lives in this process
 * (./crew.ts), so when Cuck Code stops, the workers still running stop with it. At the next start, before anything
 * else runs, every worker round still recorded as running is ended as `interrupted` with a reason that says so (the
 * crew bar then shows it stopped, ./crew-records.ts), and the session that started it is told at its next turn (a
 * turn note, ./turn-notes.ts): which workers, and that their work may be half done. They are not run again: a restart
 * nobody asked for never carries on work by itself (2026-11-26); the parent decides what to redo.
 */
import type { AppServices } from '../../core/module.ts';
import { crewsOf } from './crew.ts';
import { sessionsDb } from './store.ts';
import { plantTurnNotesSource, type TurnNote } from './turn-notes.ts';

export const WORKER_RESTART_REASON =
  'Cuck Code restarted while this worker ran: it was stopped there, and its work may be half done.';

/** How far up a worker's parents are followed to the session at the top of its tree. */
const MAX_DEPTH = 8;

const notes = new WeakMap<AppServices, Map<string, TurnNote[]>>();

function notesOf(services: AppServices): Map<string, TurnNote[]> {
  let found = notes.get(services);
  if (found === undefined) {
    found = new Map();
    notes.set(services, found);
  }
  return found;
}

plantTurnNotesSource('crew-restart', {
  peek: (services, sessionId) => Promise.resolve(notes.get(services)?.get(sessionId) ?? []),
  delivered(services, ids) {
    const gone = new Set(ids);
    for (const [sessionId, waiting] of notes.get(services) ?? []) {
      const kept = waiting.filter((note) => !gone.has(note.id));
      if (kept.length === 0) notes.get(services)?.delete(sessionId);
      else notes.get(services)?.set(sessionId, kept);
    }
    return Promise.resolve();
  },
});

/** What the session that started them is told (machine text: its model reads it at its next turn). */
export function restartNote(workers: readonly { readonly id: string; readonly title: string }[]): string {
  const names = workers.map((worker) => `“${worker.title}” (${worker.id})`).join(', ');
  const one = workers.length === 1;
  return (
    `Cuck Code restarted while ${one ? 'a worker' : `${String(workers.length)} workers`} you started ` +
    `${one ? 'was' : 'were'} running, so ${one ? 'it was' : 'they were'} stopped: ${names}. ` +
    `${one ? 'Its' : 'Their'} work may be half done: check what ${one ? 'it' : 'they'} changed before you rely on it, ` +
    'tell the person, and start new workers for what is still needed (these cannot be messaged now).'
  );
}

/**
 * Ends every worker round still recorded as running that no crew in this process runs (at start: all of them), and
 * notes it for the session at the top of its tree. Answers how many were ended.
 */
export async function interruptWorkersAtStart(services: AppServices): Promise<number> {
  const db = sessionsDb(services.db);
  const rows = await db
    .selectFrom('agent_turns')
    .innerJoin('agent_sessions', 'agent_sessions.id', 'agent_turns.session_id')
    .select([
      'agent_turns.id as turnId',
      'agent_turns.turn as turn',
      'agent_sessions.id as sessionId',
      'agent_sessions.parent_id as parentId',
      'agent_sessions.title as title',
    ])
    .where('agent_turns.status', '=', 'running')
    .where('agent_sessions.parent_id', 'is not', null)
    .execute();
  const crews = crewsOf(services);
  const cut = rows.filter((row) => crews.crewOf(row.sessionId) === null);
  if (cut.length === 0) return 0;
  const now = services.now();
  const ended: typeof cut = [];
  for (const row of cut) {
    const saved = (typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn) as Record<string, unknown>;
    const turn = { ...saved, status: 'interrupted', error: WORKER_RESTART_REASON, endedAt: now.getTime() };
    const updated = await db
      .updateTable('agent_turns')
      .set({ status: 'interrupted', turn: JSON.stringify(turn), updated_at: now })
      .where('id', '=', row.turnId)
      .where('status', '=', 'running')
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) > 0) ended.push(row);
  }
  // Each worker's session at the top of its tree: its parents followed up until one has none.
  const parentOf = new Map<string, string | null>(ended.map((row) => [row.sessionId, row.parentId]));
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const unknown = [...new Set([...parentOf.values()])].filter((id): id is string => id !== null && !parentOf.has(id));
    if (unknown.length === 0) break;
    const parents = await db
      .selectFrom('agent_sessions')
      .select(['id', 'parent_id'])
      .where('id', 'in', unknown)
      .execute();
    for (const id of unknown) parentOf.set(id, parents.find((parent) => parent.id === id)?.parent_id ?? null);
  }
  const rootOf = (id: string): string => {
    let at = id;
    for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
      const up = parentOf.get(at) ?? null;
      if (up === null) return at;
      at = up;
    }
    return at;
  };
  const byRoot = new Map<string, { id: string; title: string }[]>();
  for (const row of ended) {
    const root = rootOf(row.sessionId);
    byRoot.set(root, [...(byRoot.get(root) ?? []), { id: row.sessionId, title: row.title }]);
  }
  const waiting = notesOf(services);
  for (const [root, workers] of byRoot) {
    const note: TurnNote = { id: `crew-restart:${root}:${String(now.getTime())}`, body: restartNote(workers) };
    waiting.set(root, [...(waiting.get(root) ?? []), note]);
  }
  services.log.warn({ count: ended.length }, 'sessions: workers a restart stopped were ended as interrupted');
  return ended.length;
}
