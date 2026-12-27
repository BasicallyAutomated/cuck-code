/**
 * The analysis' sessions (A2d.6): its root and each subagent's session live only as long as the analysis runs. They
 * are working state, not a person's conversation: what the analysis produced is kept on the import item (its
 * outputs and runs), and a resumed analysis starts its unfinished subagents again rather than continuing a turn.
 */
import { ledgerFor, type AgentSession, type Clock, type SessionStorePort } from '@cuckcode/agent-runtime';

export function ephemeralSessions(newId: () => string, clock: Clock): SessionStorePort {
  const sessions = new Map<string, AgentSession>();
  const turns = new Map<string, Parameters<SessionStorePort['saveTurn']>[0]>();
  return {
    createSession(draft) {
      const id = newId();
      const now = clock.now();
      const session: AgentSession = {
        ...draft,
        id,
        status: 'idle',
        ledger: ledgerFor(id, draft.projectId, draft.parentId),
        createdAt: now,
        updatedAt: now,
      };
      sessions.set(id, session);
      return Promise.resolve(session);
    },
    getSession: (id) => Promise.resolve(sessions.get(id) ?? null),
    updateSession(id, patch) {
      const current = sessions.get(id);
      if (current === undefined) return Promise.reject(new Error(`no session ${id}`));
      const next: AgentSession = { ...current, ...patch, updatedAt: clock.now() };
      sessions.set(id, next);
      return Promise.resolve(next);
    },
    listTurns(sessionId, { limit }) {
      const list = [...turns.values()].filter((turn) => turn.sessionId === sessionId && turn.status !== 'running');
      return Promise.resolve(list.slice(Math.max(0, list.length - limit)));
    },
    saveTurn(turn) {
      turns.set(turn.id, turn);
      return Promise.resolve();
    },
    listTripwires: () => Promise.resolve([]),
  };
}

/** The real clock, its sleeps cancellable. */
export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
        return;
      }
      const timer = setTimeout(resolve, ms);
      timer.unref();
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
        },
        { once: true },
      );
    }),
};
