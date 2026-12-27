/**
 * Local mode's records (A2.2: "the engine without a server around it"), in ONE SQLite file in the CLI's state folder
 * (`<state>/local.db`, 0600, WAL, synchronous full): the folders' projects, the agent sessions and their turns (the
 * runtime's own records, saved whole as they change), the turn journal (`sqliteJournal`, the same tables the
 * server's engine uses) and a local ledger row per model call (account `local`: tokens, model, the call's context).
 *
 * It never holds a key: the vendor key is read from the environment and kept in memory (./model.ts).
 */
import { chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ledgerFor,
  sqliteJournal,
  type AgentSession,
  type LedgerContext,
  type SessionStorePort,
  type SqliteJournal,
  type Turn,
} from '@cuckcode/agent-runtime';

export interface LocalProject {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
}

/** One model call on the local ledger. */
export interface LocalLedgerRow {
  readonly at: number;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly context: LedgerContext;
}

const SCHEMA = `
create table if not exists local_projects (id text primary key, name text not null, created_at integer not null);
create table if not exists local_sessions (
  id text primary key, project_id text not null, data text not null, updated_at integer not null);
create table if not exists local_turns (
  id text primary key, session_id text not null, status text not null, data text not null, started_at integer not null);
create index if not exists local_turns_session on local_turns (session_id, started_at, id);
create table if not exists local_ledger (
  seq integer primary key autoincrement, at integer not null, account text not null, model text not null,
  input_tokens integer not null, output_tokens integer not null, context text not null);
`;

export class LocalStore {
  readonly db: DatabaseSync;
  readonly journal: SqliteJournal;
  readonly #newId: () => string;
  readonly #now: () => number;

  constructor(db: DatabaseSync, newId: () => string, now: () => number = Date.now) {
    this.db = db;
    this.#newId = newId;
    this.#now = now;
    db.exec('pragma journal_mode = wal; pragma synchronous = full;');
    db.exec(SCHEMA);
    this.journal = sqliteJournal(db);
  }

  /** The state folder's database (created 0700 / 0600). */
  static open(file: string, newId: () => string): LocalStore {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const store = new LocalStore(new DatabaseSync(file), newId);
    chmodSync(file, 0o600);
    return store;
  }

  close(): void {
    this.db.close();
  }

  createProject(name: string): LocalProject {
    const project: LocalProject = { id: this.#newId(), name, createdAt: this.#now() };
    this.db
      .prepare('insert into local_projects (id, name, created_at) values (?, ?, ?)')
      .run(project.id, project.name, project.createdAt);
    return project;
  }

  getProject(id: string): LocalProject | null {
    const row = this.db.prepare('select id, name, created_at from local_projects where id = ?').get(id) as
      { id: string; name: string; created_at: number } | undefined;
    return row === undefined ? null : { id: row.id, name: row.name, createdAt: row.created_at };
  }

  /** Removes a project row (a refused or failed import's: ./import-store.ts). */
  dropProject(id: string): void {
    this.db.prepare('delete from local_projects where id = ?').run(id);
  }

  /** The turns of a session, oldest first (the transcript): finished ones only. */
  turnsOf(sessionId: string, limit = 1000): readonly Turn[] {
    const rows = this.db
      .prepare(
        "select data from local_turns where session_id = ? and status <> 'running' order by started_at desc, id desc limit ?",
      )
      .all(sessionId, limit) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as Turn).reverse();
  }

  recordCall(row: LocalLedgerRow): void {
    this.db
      .prepare(
        'insert into local_ledger (at, account, model, input_tokens, output_tokens, context) values (?, ?, ?, ?, ?, ?)',
      )
      .run(row.at, 'local', row.model, row.inputTokens, row.outputTokens, JSON.stringify(row.context));
  }

  #getSession(id: string): AgentSession | null {
    const row = this.db.prepare('select data from local_sessions where id = ?').get(id) as { data: string } | undefined;
    return row === undefined ? null : (JSON.parse(row.data) as AgentSession);
  }

  #putSession(session: AgentSession): void {
    this.db
      .prepare(
        'insert into local_sessions (id, project_id, data, updated_at) values (?, ?, ?, ?) ' +
          'on conflict (id) do update set data = excluded.data, updated_at = excluded.updated_at',
      )
      .run(session.id, session.projectId, JSON.stringify(session), session.updatedAt);
  }

  /** The runtime's `SessionStorePort` over these tables. */
  sessions(): SessionStorePort {
    return {
      createSession: (draft) => {
        const id = this.#newId();
        const at = this.#now();
        const session: AgentSession = {
          id,
          projectId: draft.projectId,
          profile: draft.profile,
          mode: draft.mode,
          parentId: draft.parentId,
          subagent: draft.subagent,
          title: draft.title,
          status: 'idle',
          ledger: ledgerFor(id, draft.projectId, draft.parentId),
          createdAt: at,
          updatedAt: at,
        };
        this.#putSession(session);
        return Promise.resolve(session);
      },
      getSession: (id) => Promise.resolve(this.#getSession(id)),
      updateSession: (id, patch) => {
        const current = this.#getSession(id);
        if (current === null) return Promise.reject(new Error(`no session ${id}`));
        const next: AgentSession = { ...current, ...patch, updatedAt: this.#now() };
        this.#putSession(next);
        return Promise.resolve(next);
      },
      listTurns: (sessionId, { limit }) => Promise.resolve(this.turnsOf(sessionId, limit)),
      saveTurn: (turn) => {
        this.db
          .prepare(
            'insert into local_turns (id, session_id, status, data, started_at) values (?, ?, ?, ?, ?) ' +
              'on conflict (id) do update set status = excluded.status, data = excluded.data',
          )
          .run(turn.id, turn.sessionId, turn.status, JSON.stringify(turn), turn.startedAt);
        return Promise.resolve();
      },
      listTripwires: () => Promise.resolve([]),
    };
  }
}
