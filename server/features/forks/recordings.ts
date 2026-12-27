/**
 * The recorded tool results of a session (A5.13), read from its saved turns. The turns are the journal's per-session
 * view (the sessions store lists them, rewound ones left out), so this reads them through `SessionStorePort` and never
 * touches the engine's own journal. A `tool` step is one recording; the order is turn order, then step order.
 */
import {
  matchRecorded,
  type RecordedToolResult,
  type RecordedToolResultPort,
  type SessionStorePort,
  type Turn,
} from '@cuckcode/agent-runtime';

/** How many turns a fork or replay reads at most (the sessions store's own cap on a history read). */
export const MAX_TURNS = 1000;

/** The recordings of `turns`, in order; `until` stops after that step of that turn (inclusive), null: all. */
export function recordingsOf(
  turns: readonly Turn[],
  until: { readonly turnId: string; readonly stepIndex: number | null } | null = null,
): readonly RecordedToolResult[] {
  const out: RecordedToolResult[] = [];
  for (const turn of turns) {
    for (const step of turn.steps) {
      if (step.kind !== 'tool') continue;
      if (until !== null && turn.id === until.turnId && until.stepIndex !== null && step.index > until.stepIndex)
        continue;
      out.push({
        sessionId: turn.sessionId,
        turnId: turn.id,
        stepIndex: step.index,
        call: step.call,
        outcome: step.outcome,
        durationMs: step.durationMs,
      });
    }
    if (until !== null && turn.id === until.turnId) break;
  }
  return out;
}

/** The port over a store: `list` and `match` read the same turns every time, so a replay sees one stable recording. */
export function recordedResultPort(store: Pick<SessionStorePort, 'listTurns'>): RecordedToolResultPort {
  const all = async (sessionId: string): Promise<readonly RecordedToolResult[]> =>
    recordingsOf(await store.listTurns(sessionId, { limit: MAX_TURNS }));
  return {
    async list(sessionId, options) {
      const recordings = await all(sessionId);
      const scoped = options.turnId === undefined ? recordings : recordings.filter((r) => r.turnId === options.turnId);
      return scoped.slice(0, options.limit);
    },
    async match(sessionId, call, position) {
      return matchRecorded(await all(sessionId), call, position);
    },
  };
}
