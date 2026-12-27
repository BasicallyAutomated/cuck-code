/**
 * The engine in-process (A2.2, local mode; LOCAL-ONLY-REPLAN.md Part 2 § 1 "One engine per app folder"): the app's
 * own process runs the sessions' turns, and this is what makes them survive it.
 *
 *  - Its JOURNAL is `engine-journal.db` in the app folder (beside the app's database and its vault), a SQLite file of
 *    its own: WAL, synchronous FULL, written at every step boundary before the step is visible anywhere else
 *    (`sqliteJournal`). It is NOT the app's database: the journal writes synchronously, and a second connection to the
 *    app's file would wait on a lock the same thread holds in an open transaction.
 *  - Its RUNS (`engine_runs`, in the same file) say which reply of which session is open: the reply's id, its input
 *    and its model pick, written before the turn starts and removed when it ends. A session runs one reply at a time,
 *    so a session's open turn in the journal is its run's.
 *  - RESUME after a crash (`resume`): each open run is continued by the turn builder the sessions module registers
 *    (it wires the turn exactly as a new one): from the journal when the journal holds its turn (finished steps kept,
 *    a call cut off reported as not re-run), from its input when the turn never journalled a start (nothing ran),
 *    and forgotten when the journal says it ended.
 *  - DRAIN on SIGTERM (`stop`): every running turn pauses at its next step boundary with a `:drain` checkpoint (the
 *    runtime's), its run stays open, and the next launch resumes it.
 *  - KEYS: a turn's model calls go through the billing router, which opens the vault's keys and holds the
 *    environment's in memory (A4h.3; server/features/accounts): the engine holds none of its own.
 *
 * One engine per app folder: the lock that keeps a second process off the folder, and the attach file, are L.10's.
 * The old hosted build has no local engine (`localEngineOf` answers null): its engine is its own service (archived, Q4).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sqliteJournal, type AgentRuntime, type JournalPort, type SqliteJournal } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { appSecretDir } from '../../core/secrets/app-secret.ts';

/** An open reply: what a relaunch needs to continue it. */
export interface LocalRun {
  readonly sessionId: string;
  /** The reply's client id (the page re-attaches by it). */
  readonly runKey: string;
  readonly input: string;
  /** The person's model and effort pick, as the turn was started with it (JSON), or null. */
  readonly choice: unknown;
  /** When it was recorded (the services' clock, ms): a journal start at or after it is this run's turn. */
  readonly startedAt: number;
}

/** How a recorded run stands in the journal. */
export type RunState = 'open' | 'fresh' | 'ended';

export interface LocalEngine {
  /** The journal of one session's turns (every write goes to the one file); null when the journal is off. */
  journalFor(sessionId: string): JournalPort | null;
  /** Records a reply before its turn starts. False while draining: the next launch takes new work. */
  begin(run: Omit<LocalRun, 'startedAt'>): boolean;
  /** The reply ended (not paused by a drain): nothing to resume. */
  end(sessionId: string, runKey: string): void;
  /** The reply of `sessionId` that is open, or null. */
  runOf(sessionId: string): LocalRun | null;
  /** Every open run, oldest first. */
  runs(): readonly LocalRun[];
  /** Whether a run's turn is open in the journal, never started (nothing ran) or already ended. */
  stateOf(run: LocalRun): Promise<RunState>;
  /** A turn's runtime and its work: drained by `stop`. */
  track(runtime: AgentRuntime, work: Promise<unknown>): void;
  readonly draining: boolean;
  /**
   * Drains (every running turn pauses at its next step boundary) and closes the journal. A turn still not at a
   * boundary after `waitMs` (one waiting on the person's answer to a prompt) is left: its run stays open. The next
   * launch resumes it only when its session asked for the update that restarted the app (../sessions/local-resume.ts);
   * any other run it ends, its unanswered calls told to the next turn as not run.
   */
  stop(waitMs?: number): Promise<void>;
}

/** The journal off (a verifier's mutant: a crash then loses the turn, and the update's resume runs it again from its input). */
let journalOff = false;
export function setLocalJournalOff(off: boolean): void {
  journalOff = off;
}

/** How long a drain waits for the running turns to reach a step boundary before the engine closes anyway. */
export const DRAIN_WAIT_MS = 5_000;

const RUNS_SCHEMA = `
  create table if not exists engine_runs (
    session_id text primary key,
    run_key text not null,
    input text not null,
    choice text,
    started_at integer not null
  );
`;

interface RunRow {
  readonly session_id: string;
  readonly run_key: string;
  readonly input: string;
  readonly choice: string | null;
  readonly started_at: number;
}

const runOfRow = (row: RunRow): LocalRun => ({
  sessionId: row.session_id,
  runKey: row.run_key,
  input: row.input,
  choice: row.choice === null ? null : (JSON.parse(row.choice) as unknown),
  startedAt: row.started_at,
});

/** The journal with `openTurns` narrowed to one session (as the engine service's view: one file, every session). */
export function sessionJournalView(journal: JournalPort, sessionId: string): JournalPort {
  return {
    append: (record, at) => journal.append(record, at),
    forTurn: (turnId) => journal.forTurn(turnId),
    forSession: (id, kinds) => journal.forSession(id, kinds),
    openTurns: async () => (await journal.openTurns()).filter((turn) => turn.sessionId === sessionId),
  };
}

/** A journal that refuses writes once the engine closed it (a turn the drain left, still going as the app exits). */
function closedAware(journal: JournalPort, isClosed: () => boolean): JournalPort {
  const refuse = (): Promise<never> =>
    Promise.reject(new Error('the engine stopped: this turn resumes at the next launch'));
  return {
    append: (record, at) => (isClosed() ? refuse() : journal.append(record, at)),
    forTurn: (turnId) => (isClosed() ? refuse() : journal.forTurn(turnId)),
    forSession: (id, kinds) => (isClosed() ? refuse() : journal.forSession(id, kinds)),
    openTurns: () => (isClosed() ? refuse() : journal.openTurns()),
  };
}

/** Where the journal file lives: the app folder; a database in memory (a test's) keeps its journal in memory too. */
export function journalPathOf(services: AppServices): string {
  const dir = appSecretDir(services.config);
  if (dir === null) return ':memory:';
  mkdirSync(dir, { recursive: true });
  return join(dir, 'engine-journal.db');
}

export function openLocalEngine(path: string, now: () => number): LocalEngine {
  const db = new DatabaseSync(path);
  const journal: SqliteJournal = sqliteJournal(db);
  db.exec(RUNS_SCHEMA);
  const insert = db.prepare(
    'insert or replace into engine_runs (session_id, run_key, input, choice, started_at) values (?, ?, ?, ?, ?)',
  );
  const remove = db.prepare('delete from engine_runs where session_id = ? and run_key = ?');
  const one = db.prepare('select * from engine_runs where session_id = ?');
  const all = db.prepare('select * from engine_runs order by started_at, session_id');
  const tracked = new Set<{ readonly runtime: AgentRuntime; readonly work: Promise<unknown> }>();
  let draining = false;
  let closed = false;
  let stopped: Promise<void> | null = null;
  return {
    journalFor: (sessionId) =>
      journalOff
        ? null
        : sessionJournalView(
            closedAware(journal, () => closed),
            sessionId,
          ),
    begin(run) {
      if (draining || closed) return false;
      insert.run(
        run.sessionId,
        run.runKey,
        run.input,
        run.choice === null || run.choice === undefined ? null : JSON.stringify(run.choice),
        now(),
      );
      return true;
    },
    end(sessionId, runKey) {
      if (closed) return;
      remove.run(sessionId, runKey);
    },
    runOf(sessionId) {
      if (closed) return null;
      const row = one.all(sessionId)[0] as RunRow | undefined;
      return row === undefined ? null : runOfRow(row);
    },
    runs: () => (closed ? [] : (all.all() as unknown as RunRow[]).map(runOfRow)),
    async stateOf(run) {
      const entries = (await journal.forSession(run.sessionId)).filter((entry) => entry.at >= run.startedAt);
      const started = entries.find((entry) => entry.record.kind === 'turn.started');
      if (started === undefined || journalOff) return 'fresh';
      const turnId = 'turnId' in started.record ? started.record.turnId : null;
      const ended = entries.some(
        (entry) => entry.record.kind === 'turn.ended' && 'turnId' in entry.record && entry.record.turnId === turnId,
      );
      return ended ? 'ended' : 'open';
    },
    track(runtime, work) {
      const entry = { runtime, work };
      tracked.add(entry);
      void work.finally(() => tracked.delete(entry)).catch(() => undefined);
    },
    get draining() {
      return draining;
    },
    stop(waitMs = DRAIN_WAIT_MS) {
      stopped ??= (async () => {
        draining = true;
        const running = [...tracked];
        let timer: NodeJS.Timeout | undefined;
        const bound = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, waitMs);
          timer.unref();
        });
        await Promise.race([
          (async () => {
            await Promise.allSettled(running.map((entry) => entry.runtime.drain()));
            await Promise.allSettled(running.map((entry) => entry.work));
          })(),
          bound,
        ]);
        clearTimeout(timer);
        closed = true;
        db.close();
      })();
      return stopped;
    },
  };
}

const engines = new WeakMap<AppServices, LocalEngine>();

/** This app's in-process engine (opened on first use, over the app folder's journal). */
export function localEngineOf(services: AppServices): LocalEngine | null {
  let engine = engines.get(services);
  if (engine === undefined) {
    engine = openLocalEngine(journalPathOf(services), () => services.now().getTime());
    engines.set(services, engine);
  }
  return engine;
}

/** Stops this app's engine if one was opened (the app is closing). */
export async function stopLocalEngine(services: AppServices): Promise<void> {
  const engine = engines.get(services);
  if (engine === undefined) return;
  services.log.info('engine: draining the running turns (each pauses at its next step boundary)');
  await engine.stop();
  services.log.info('engine: drained');
}
