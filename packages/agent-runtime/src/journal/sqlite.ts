/**
 * The journal on SQLite (A2.2): the engine's own file on local disk in the old hosted build, the app's file in local mode.
 * The runtime imports no driver: a host passes its database (node:sqlite's `DatabaseSync` has this shape). WAL with
 * `synchronous = FULL`, so an append that has returned survives a crash of the process and of the machine.
 *
 * Entries also carry `copied`: the server engine copies them to the hub's database whenever it is reachable
 * (`unreplicated` / `markReplicated`); a local journal never sets it.
 */
import type { JournalEntry, JournalPort, JournalRecord } from './types.ts';
import { openTurnsOf } from './memory.ts';

/** What the journal needs of a SQLite driver (node:sqlite's `DatabaseSync`, better-sqlite3). */
export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}

export interface SqliteStatement {
  run(...params: readonly (string | number | null)[]): unknown;
  all(...params: readonly (string | number | null)[]): unknown[];
}

interface Row {
  readonly seq: number;
  readonly at: number;
  readonly record: string;
}

export interface SqliteJournal extends JournalPort {
  /** Entries not yet copied to the hub, oldest first, at most `limit`. */
  unreplicated(limit: number): Promise<readonly JournalEntry[]>;
  /** Marks every entry up to `seq` as copied. */
  markReplicated(throughSeq: number): Promise<void>;
}

const SCHEMA = `
  create table if not exists agent_journal (
    seq integer primary key autoincrement,
    at integer not null,
    kind text not null,
    session_id text not null,
    turn_id text,
    record text not null,
    copied integer not null default 0
  );
  create index if not exists agent_journal_turn on agent_journal (turn_id, seq);
  create index if not exists agent_journal_session on agent_journal (session_id, seq);
  create index if not exists agent_journal_copied on agent_journal (copied, seq);
`;

export function sqliteJournal(db: SqliteDatabase): SqliteJournal {
  db.exec('pragma journal_mode = wal');
  db.exec('pragma synchronous = full');
  db.exec(SCHEMA);
  const insert = db.prepare(
    'insert into agent_journal (at, kind, session_id, turn_id, record) values (?, ?, ?, ?, ?) returning seq',
  );
  const byTurn = db.prepare('select seq, at, record from agent_journal where turn_id = ? order by seq');
  const bySession = db.prepare('select seq, at, record from agent_journal where session_id = ? order by seq');
  // Only some kinds (the `kind` column, written from the record's own): the rest are never read or parsed.
  const bySessionKinds = db.prepare(
    'select seq, at, record from agent_journal where session_id = ? and kind in (select value from json_each(?)) order by seq',
  );
  const all = db.prepare(
    `select seq, at, record from agent_journal where turn_id in (
       select turn_id from agent_journal where kind = 'turn.started'
       except select turn_id from agent_journal where kind = 'turn.ended') order by seq`,
  );
  const pending = db.prepare('select seq, at, record from agent_journal where copied = 0 order by seq limit ?');
  const mark = db.prepare('update agent_journal set copied = 1 where copied = 0 and seq <= ?');
  const entries = (rows: unknown[]): JournalEntry[] =>
    (rows as Row[]).map((row) => ({
      seq: row.seq,
      at: row.at,
      record: JSON.parse(row.record) as JournalRecord,
    }));

  return {
    append(record, at) {
      const turnId = 'turnId' in record ? record.turnId : null;
      const [row] = insert.all(at, record.kind, record.sessionId, turnId, JSON.stringify(record)) as { seq: number }[];
      if (row === undefined) return Promise.reject(new Error('the journal did not return a sequence number'));
      return Promise.resolve({ seq: row.seq, at, record });
    },
    forTurn: (turnId) => Promise.resolve(entries(byTurn.all(turnId))),
    forSession: (sessionId, kinds) =>
      Promise.resolve(
        entries(kinds === undefined ? bySession.all(sessionId) : bySessionKinds.all(sessionId, JSON.stringify(kinds))),
      ),
    openTurns: () => Promise.resolve(openTurnsOf(entries(all.all()))),
    unreplicated: (limit) => Promise.resolve(entries(pending.all(limit))),
    markReplicated(throughSeq) {
      mark.run(throughSeq);
      return Promise.resolve();
    },
  };
}
