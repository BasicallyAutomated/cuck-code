/**
 * The engine (A2.2, DESIGN § … keeps running when AutoHUB doesn't › 1): the service that runs the Code tab's
 * sessions in the old hosted build, in a process of its own, so an AutoHUB deploy or crash never cuts a turn off.
 *
 *  - Its JOURNAL is a SQLite file on the engine's local disk (WAL, synchronous full), written at every step boundary
 *    before the step is visible anywhere else. At start the engine resumes every turn it finds open: a finished step
 *    is kept as it was, a call that started and never finished is reported to the model as not re-run.
 *  - Its SESSIONS are the hub's (the old hosted database) behind `bufferedSessions`: while the hub is unreachable, the turn keeps
 *    running and its saves wait in memory; they are copied to the hub when it answers again (newest state wins).
 *  - Its KEYS are held in memory (./keys.ts).
 *  - It DRAINS before an update: `stop()` (SIGTERM) asks every running turn to pause at its next step boundary, which
 *    checkpoints; the next engine resumes them from the journal.
 *  - It PROTECTS ITSELF (A2b.17, `guard`): it runs in a capped memory group of its own (../../core/memory-guard/
 *    launch.ts, a unit's MemoryMax, a container's mem_limit) and says so, or warns that it does not; every turn it
 *    runs, resumed ones included, goes through admission (./admitted.ts), so new agents wait in a visible queue before
 *    the group fills rather than the kernel killing the engine with every agent in it.
 */
import { DatabaseSync } from 'node:sqlite';
import {
  sqliteJournal,
  type AgentRuntime,
  type AgentSession,
  type SessionPatch,
  type SessionStorePort,
  type SqliteJournal,
  type Turn,
  type TurnIo,
} from '@cuckcode/agent-runtime';
import type { EngineMemoryStatus, MemoryGuard } from '../../core/memory-guard/index.ts';
import { admittedRuntime, type AdmittedOptions } from './admitted.ts';

export interface EngineOptions {
  /** The journal file on local disk (never NFS: SQLite's locking is not safe there). */
  readonly journalPath: string;
  /** Builds the runtime over the journal (the host's ports and profile). */
  readonly runtime: (journal: SqliteJournal) => AgentRuntime;
  /** Where a resumed turn's events go (the session's live viewers, or nowhere until one reattaches). */
  readonly ioFor: (turnId: string, sessionId: string) => TurnIo;
  /** Called on each pass to copy what waited while the hub was away (`bufferedSessions(...).flush`). */
  readonly flush?: () => Promise<void>;
  readonly flushEveryMs?: number;
  readonly onError?: (error: unknown, where: string) => void;
  /** The memory guard (A2b.17): every turn is admitted through it. Omitted: turns start at once (tests, tools). */
  readonly guard?: MemoryGuard;
  /** How admitted turns are labelled and reported (./admitted.ts). */
  readonly admission?: AdmittedOptions;
}

export interface Engine {
  readonly runtime: AgentRuntime;
  readonly journal: SqliteJournal;
  /** The turns resumed at start, when they end (or pause again). */
  readonly resumed: Promise<readonly Turn[]>;
  /** The engine's memory group and its agent queue now; null without a guard. */
  memory(): EngineMemoryStatus | null;
  /** Drains (every running turn pauses at its next step boundary), copies what waited, closes the journal. */
  stop(): Promise<void>;
}

export function startEngine(options: EngineOptions): Engine {
  const db = new DatabaseSync(options.journalPath);
  const journal = sqliteJournal(db);
  const guard = options.guard;
  const built = options.runtime(journal);
  const runtime = guard === undefined ? built : admittedRuntime(built, guard.admission, options.admission);
  const controller = new AbortController();
  const report = options.onError ?? (() => undefined);
  const resumed = runtime.resumeOpenTurns(options.ioFor, controller.signal).catch((error: unknown) => {
    report(error, 'resume');
    return [] as readonly Turn[];
  });
  const timer =
    options.flush === undefined
      ? null
      : setInterval(() => {
          void options.flush?.().catch((error: unknown) => {
            report(error, 'flush');
          });
        }, options.flushEveryMs ?? 2000);
  timer?.unref();
  let stopped: Promise<void> | null = null;
  return {
    runtime,
    journal,
    resumed,
    memory: () => guard?.status() ?? null,
    stop() {
      stopped ??= (async () => {
        if (timer !== null) clearInterval(timer);
        await runtime.drain();
        await resumed;
        await options.flush?.().catch((error: unknown) => {
          report(error, 'flush');
        });
        db.close();
        guard?.close();
      })();
      return stopped;
    },
  };
}

/** The store the engine runs on: the hub's, with saves that wait while it is unreachable. */
export interface BufferedSessions extends SessionStorePort {
  /** Copies every waiting save to the hub; resolves when none is left (or throws if it is still unreachable). */
  flush(): Promise<void>;
  /** How many writes are waiting. */
  pending(): number;
}

export function bufferedSessions(hub: SessionStorePort): BufferedSessions {
  const known = new Map<string, AgentSession>();
  const turns = new Map<string, Turn>();
  const patches = new Map<string, SessionPatch>();
  const remember = (session: AgentSession): AgentSession => {
    known.set(session.id, session);
    return session;
  };
  return {
    // Starting a session needs the hub (§ "What waits": new sessions need the hub to start).
    createSession: async (draft) => remember(await hub.createSession(draft)),
    async getSession(sessionId) {
      try {
        const found = await hub.getSession(sessionId);
        if (found !== null) {
          const patch = patches.get(sessionId);
          return remember(patch === undefined ? found : { ...found, ...patch });
        }
        return found;
      } catch (error) {
        const held = known.get(sessionId);
        if (held !== undefined) return held;
        throw error;
      }
    },
    async updateSession(sessionId, patch) {
      try {
        const merged = { ...(patches.get(sessionId) ?? {}), ...patch };
        const next = await hub.updateSession(sessionId, merged);
        patches.delete(sessionId);
        return remember(next);
      } catch (error) {
        const held = known.get(sessionId);
        if (held === undefined) throw error;
        patches.set(sessionId, { ...(patches.get(sessionId) ?? {}), ...patch });
        return remember({ ...held, ...patch });
      }
    },
    async listTurns(sessionId, options) {
      try {
        const listed = await hub.listTurns(sessionId, options);
        // A turn whose newest save is still waiting is shown as it is here, not as the hub last saw it.
        return listed.map((turn) => turns.get(turn.id) ?? turn);
      } catch {
        const local = [...turns.values()].filter((turn) => turn.sessionId === sessionId && turn.status !== 'running');
        return local.slice(-options.limit);
      }
    },
    async saveTurn(turn) {
      try {
        await hub.saveTurn(turn);
        turns.delete(turn.id);
      } catch {
        turns.set(turn.id, turn); // the newest state of the turn waits; the journal holds every step meanwhile
      }
    },
    listTripwires: (projectId) => hub.listTripwires(projectId).catch(() => []),
    async flush() {
      for (const [sessionId, patch] of [...patches]) {
        await hub.updateSession(sessionId, patch);
        patches.delete(sessionId);
      }
      for (const [turnId, turn] of [...turns]) {
        await hub.saveTurn(turn);
        if (turns.get(turnId) === turn) turns.delete(turnId);
      }
    },
    pending: () => patches.size + turns.size,
  };
}
