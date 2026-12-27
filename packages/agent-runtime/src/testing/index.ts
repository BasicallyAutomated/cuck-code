/**
 * `@cuckcode/agent-runtime/testing`: fake ports for tests and the gallery — a scripted model, an in-memory session
 * store, a manual clock and a recording ledger. Nothing here talks to a vendor, a database or a machine.
 */
import type {
  Clock,
  LedgerEntry,
  LedgerPort,
  ModelEvent,
  ModelPort,
  ModelRequest,
  RuntimePorts,
  SessionDraft,
  SessionPatch,
  SessionStorePort,
} from '../ports.ts';
import { ledgerFor } from '../runtime.ts';
import type { AgentSession, Tripwire, Turn } from '../types.ts';

/** One scripted model reply: what the model "says" when called for the n-th time. */
export type ScriptedReply = readonly ModelEvent[] | ((request: ModelRequest) => readonly ModelEvent[]);

/** A model that answers from a script, one reply per call, and remembers every request it was given. */
export function scriptedModel(replies: readonly ScriptedReply[]): ModelPort & { readonly requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    requests,
    async *stream(request) {
      requests.push(request);
      const reply = replies[requests.length - 1];
      if (reply === undefined) throw new Error(`the script has no reply ${String(requests.length)}`);
      const events = typeof reply === 'function' ? reply(request) : reply;
      for (const event of events) {
        if (request.signal.aborted) {
          yield done('cancelled');
          return;
        }
        await Promise.resolve();
        yield event;
      }
    },
  };
}

/** A `done` event with zero usage. */
export function done(
  stopReason: Extract<ModelEvent, { type: 'done' }>['stopReason'],
  modelId = 'scripted',
): ModelEvent {
  return {
    type: 'done',
    stopReason,
    modelId,
    tier: null,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    hops: [],
  };
}

/** Sessions and turns in memory. */
export function memorySessionStore(
  newId: () => string,
  clock: Clock,
  tripwires: readonly Tripwire[] = [],
): SessionStorePort & { readonly turns: ReadonlyMap<string, Turn> } {
  const sessions = new Map<string, AgentSession>();
  const turns = new Map<string, Turn>();
  return {
    turns,
    createSession(draft: SessionDraft) {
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
    updateSession(id, patch: SessionPatch) {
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
    listTripwires: (projectId) => Promise.resolve(tripwires.filter((wire) => wire.projectId === projectId)),
  };
}

/** A clock that only moves when told (`advance`), whose sleeps resolve when time passes them. */
export function manualClock(start = 0): Clock & { advance(ms: number): void } {
  let now = start;
  const sleepers: { at: number; resolve: () => void }[] = [];
  return {
    now: () => now,
    sleep(ms, signal) {
      return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
          return;
        }
        const sleeper = { at: now + ms, resolve };
        sleepers.push(sleeper);
        signal.addEventListener(
          'abort',
          () => {
            sleepers.splice(sleepers.indexOf(sleeper), 1);
            reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
          },
          { once: true },
        );
      });
    },
    advance(ms) {
      now += ms;
      for (const sleeper of sleepers.filter((entry) => entry.at <= now)) {
        sleepers.splice(sleepers.indexOf(sleeper), 1);
        sleeper.resolve();
      }
    },
  };
}

/** A ledger that keeps what it is told. */
export function recordingLedger(): LedgerPort & { readonly entries: LedgerEntry[] } {
  const entries: LedgerEntry[] = [];
  return {
    entries,
    record(entry) {
      entries.push(entry);
      return Promise.resolve();
    },
  };
}

/** Counting ids (`id-1`, `id-2`, …). */
export function countingIds(prefix = 'id'): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}-${String(next)}`;
  };
}

/** Ports with every optional one absent: a test fills in what it needs. */
export function fakePorts(overrides: Partial<RuntimePorts> & Pick<RuntimePorts, 'model'>): RuntimePorts {
  const clock = overrides.clock ?? manualClock();
  const newId = overrides.newId ?? countingIds();
  return {
    toolHost: null,
    memory: null,
    reviewer: null,
    ledger: null,
    placement: null,
    git: null,
    checkpoints: null,
    sessions: overrides.sessions ?? memorySessionStore(newId, clock),
    ...overrides,
    clock,
    newId,
  };
}
export { memoryJournal } from '../journal/memory.ts';
