/**
 * Retiring the CLI's own `<state>/local.db` (L.10 (5)). Before the app folder's engine ran the agent loop (L.4),
 * `--server local` kept its projects, sessions, turns and ledger in that file; now every launcher uses the engine, so
 * what the file holds is moved ONCE into the engine's database (`<app folder>/cuck.db`) and the file is never written
 * again (it is left where it is, read only: nothing is deleted).
 *
 * Moved, with their ids (so the folder → project mapping in the CLI's sessions file and `--resume <id>` keep working):
 *
 * | local.db        | the engine                                                                                  |
 * | --------------- | ------------------------------------------------------------------------------------------- |
 * | `local_projects`| `code_projects` (the local organisation's, as the CLI's own `createCodeProject` made them)   |
 * | `local_sessions`| `agent_sessions` (profile, mode, title, parent, ledger context; client-hosted: the CLI's)    |
 * | `local_turns`   | `agent_turns` (a turn still `running` when the CLI stopped is `interrupted`)                |
 * | `local_ledger`  | `ai_ledger` (account `local`, outcome ok, cost unknown: "imported from the CLI")             |
 *
 * Left behind: the turn journal (a turn the CLI was in the middle of is not resumed: it is marked interrupted) and the
 * CLI's own imports (`local_imports`).
 *
 * Once: a marker row (`cli_local_db_imports`, keyed by the file's path) is written in the SAME transaction as the
 * rows, so a second launch imports nothing (a session deleted in the app after the import stays deleted), and two
 * launchers racing serialise on the write lock (`begin immediate`): one imports, the other finds the marker.
 *
 * It runs on its own connection to the engine's file (WAL: the engine keeps serving), with foreign keys on and a busy
 * timeout, whichever launcher holds the engine, and reads `local.db` read only.
 */
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { firstFreeFolder, folderKey } from '../../../../server/features/project-folders/names.ts';

/** The CLI's retired database in its state folder. */
export const localDbOf = (stateDir: string): string => path.join(stateDir, 'local.db');

/** The engine's database in an app folder (core/app-folder/boot.ts `localEngineEnv`). */
export const engineDbOf = (appDir: string): string => path.join(appDir, 'cuck.db');

/** What one launch moved (all zero when there was nothing to move or it was moved before). */
export interface LocalDbImport {
  /**
   * `imported`: moved now; `done-before`: the marker says it was; `none`: no local.db; `failed`: nothing was moved
   * (the transaction rolled back, so the next launch tries again), `error` says why.
   */
  readonly state: 'imported' | 'done-before' | 'none' | 'failed';
  readonly error?: string;
  readonly projects: number;
  readonly sessions: number;
  readonly turns: number;
  readonly ledger: number;
}

/** Seams for the proof's mutant (packages/cli/test/local-db-migration.test.ts) and nothing else. */
export interface LocalDbImportSeams {
  /** `importTwice`: ignore the marker (every launch imports the file again). */
  readonly ignoreMarker?: boolean;
}

export interface ImportLocalDbOptions {
  /** `<state>/local.db`. */
  readonly source: string;
  /** The app folder (its `cuck.db` and `projects/`). */
  readonly appDir: string;
  readonly now?: () => Date;
  readonly seams?: LocalDbImportSeams;
}

const MARKER = `
create table if not exists cli_local_db_imports (
  source text primary key, imported_at text not null,
  projects integer not null, sessions integer not null, turns integer not null, ledger integer not null)`;

const NOTHING = { projects: 0, sessions: 0, turns: 0, ledger: 0 } as const;

interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly created_at: number;
}
interface SessionRow {
  readonly id: string;
  readonly data: string;
}
interface TurnRow {
  readonly id: string;
  readonly session_id: string;
  readonly status: string;
  readonly data: string;
  readonly started_at: number;
}
interface LedgerRow {
  readonly at: number;
  readonly model: string;
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly context: string;
}

/** The fields of the runtime's AgentSession the engine keeps in columns. */
interface StoredSession {
  readonly id: string;
  readonly projectId: string;
  readonly profile?: string;
  readonly mode?: string;
  readonly title?: string;
  readonly parentId?: string | null;
  readonly subagent?: unknown;
  readonly status?: string;
  readonly ledger?: unknown;
  readonly createdAt?: number;
  readonly updatedAt?: number;
}

const PROFILES = new Set(['code', 'chat']);
const MODES = new Set(['plan', 'ask', 'acceptEdits', 'auto', 'bypass']);
const SESSION_STATES = new Set(['idle', 'closed', 'parked']);
const TURN_STATES = new Set(['done', 'stopped', 'failed', 'interrupted']);
const CONTEXT_KINDS = new Set(['project', 'session', 'subagent', 'task', 'automationRun', 'reviewerCheck']);

const iso = (ms: unknown, fallback: Date): string =>
  typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : fallback.toISOString();

const tableExists = (db: DatabaseSync, name: string): boolean =>
  db.prepare("select 1 as found from sqlite_master where type = 'table' and name = ?").get(name) !== undefined;

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
const parse = <T>(text: string): T | null => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
};

/** A project name the engine accepts (1–120 characters). */
const projectName = (name: string): string => {
  const trimmed = name.trim();
  return (trimmed === '' ? 'Imported project' : trimmed).slice(0, 120);
};

/** How long the import waits for the engine's writer to let go before it gives up (the next launch tries again). */
const WRITABLE_WAIT_MS = 10_000;

/** Runs `step` (a statement that needs SQLite's write lock), retrying while another connection holds it. */
async function whenWritable(step: () => void): Promise<void> {
  const deadline = Date.now() + WRITABLE_WAIT_MS;
  for (;;) {
    try {
      step();
      return;
    } catch (error) {
      const busy = /database is locked|SQLITE_BUSY/i.test(error instanceof Error ? error.message : String(error));
      if (!busy || Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}

/** Moves `<state>/local.db` into the engine's database once. */
export async function importLocalDb(options: ImportLocalDbOptions): Promise<LocalDbImport> {
  const source = path.resolve(options.source);
  if (!existsSync(source)) return { state: 'none', ...NOTHING };
  const now = (options.now ?? (() => new Date()))();
  const target = new DatabaseSync(engineDbOf(options.appDir));
  const legacy = new DatabaseSync(source, { readOnly: true });
  const folders: string[] = [];
  try {
    // The engine may already run, in this process: a busy timeout here would be a SYNCHRONOUS sleep that keeps the
    // engine's writer from ever finishing (a frozen engine). So the lock is waited for between turns of the event
    // loop instead (`whenWritable`), and the transaction itself runs without yielding to it.
    target.exec('pragma busy_timeout = 0; pragma foreign_keys = on;');
    await whenWritable(() => {
      target.exec(MARKER);
    });
    await whenWritable(() => {
      target.exec('begin immediate');
    });
    try {
      const marked = target.prepare('select 1 as found from cli_local_db_imports where source = ?').get(source);
      if (marked !== undefined && options.seams?.ignoreMarker !== true) {
        target.exec('rollback');
        return { state: 'done-before', ...NOTHING };
      }
      const user = target.prepare('select id from users order by created_at, id limit 1').get() as
        { id: string } | undefined;
      const org = target.prepare('select id from orgs order by personal desc, created_at, id limit 1').get() as
        { id: string } | undefined;
      if (user === undefined || org === undefined) throw new Error('the engine has no local person yet');
      const counts = { projects: 0, sessions: 0, turns: 0, ledger: 0 };

      if (tableExists(legacy, 'local_projects')) {
        const insert = target.prepare(
          "insert into code_projects (id, scope, org_id, owner_id, created_by, name, permission_mode, settings, branch, created_at, updated_at) values (?, 'org', ?, null, ?, ?, 'ask', '{}', null, ?, ?)",
        );
        const rows = legacy
          .prepare('select id, name, created_at from local_projects order by created_at, id')
          .all() as unknown as ProjectRow[];
        // The readable folder a project made through the engine gets now (L.14: `<projects>/<its name>`), chosen here
        // so the project is in the new layout at once and the engine's one-time move has nothing to do for it.
        const projectsDir = path.join(options.appDir, 'projects');
        const hasSettings = tableExists(target, 'project_folder_settings');
        const taken = new Set<string>(
          hasSettings
            ? (
                target
                  .prepare('select folder from project_folder_settings where folder is not null')
                  .all() as unknown as { folder: string }[]
              ).map((held) => folderKey(held.folder))
            : [],
        );
        for (const row of rows) {
          const at = iso(row.created_at, now);
          const name = projectName(row.name);
          insert.run(row.id, org.id, user.id, name, at, at);
          if (hasSettings) {
            const folder = await firstFreeFolder(name, false, (relative) =>
              Promise.resolve(taken.has(folderKey(relative)) || existsSync(path.join(projectsDir, relative))),
            );
            taken.add(folderKey(folder));
            target
              .prepare(
                'insert into project_folder_settings (project_id, folder, updated_at) values (?, ?, ?) on conflict (project_id) do update set folder = excluded.folder',
              )
              .run(row.id, folder, at);
            folders.push(path.join(projectsDir, ...folder.split('/')));
          } else {
            // An engine without the project-folders module: the default folder (features/storage/root.ts `projectDir`).
            folders.push(path.join(projectsDir, 'org', org.id, row.id));
          }
          counts.projects += 1;
        }
      }

      const sessionIds = new Set<string>();
      if (tableExists(legacy, 'local_sessions')) {
        const insert = target.prepare(
          "insert into agent_sessions (id, user_id, org_id, project_id, profile, mode, title, parent_id, subagent, status, ledger, task_id, created_at, updated_at, tool_host) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null, ?, ?, 'client')",
        );
        const rows = legacy
          .prepare('select id, data from local_sessions order by updated_at, id')
          .all() as unknown as SessionRow[];
        const sessions = rows
          .map((row) => parse<StoredSession>(row.data))
          .filter((session): session is StoredSession => session !== null)
          // Parents first: a subagent's row names its parent's.
          .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
        const projects = new Set(
          (target.prepare('select id from code_projects').all() as unknown as { id: string }[]).map((row) => row.id),
        );
        for (const session of sessions) {
          if (!projects.has(session.projectId)) continue;
          const parent = session.parentId != null && sessionIds.has(session.parentId) ? session.parentId : null;
          insert.run(
            session.id,
            user.id,
            org.id,
            session.projectId,
            PROFILES.has(session.profile ?? '') ? (session.profile ?? 'code') : 'code',
            MODES.has(session.mode ?? '') ? (session.mode ?? 'ask') : 'ask',
            session.title ?? '',
            parent,
            session.subagent === undefined || session.subagent === null ? null : JSON.stringify(session.subagent),
            // A session busy when the CLI stopped is idle now: nothing runs it any more.
            SESSION_STATES.has(session.status ?? '') ? (session.status ?? 'idle') : 'idle',
            JSON.stringify(session.ledger ?? {}),
            iso(session.createdAt, now),
            iso(session.updatedAt, now),
          );
          sessionIds.add(session.id);
          counts.sessions += 1;
        }
      }

      if (tableExists(legacy, 'local_turns')) {
        const insert = target.prepare(
          'insert into agent_turns (id, session_id, user_id, status, turn, started_at, updated_at) values (?, ?, ?, ?, ?, ?, ?)',
        );
        const rows = legacy
          .prepare('select id, session_id, status, data, started_at from local_turns order by started_at, id')
          .all() as unknown as TurnRow[];
        for (const row of rows) {
          if (!sessionIds.has(row.session_id)) continue;
          const status = TURN_STATES.has(row.status) ? row.status : 'interrupted';
          const turn = parse<Record<string, unknown>>(row.data) ?? {};
          insert.run(
            row.id,
            row.session_id,
            user.id,
            status,
            JSON.stringify({ ...turn, status }),
            iso(row.started_at, now),
            now.toISOString(),
          );
          counts.turns += 1;
        }
      }

      if (tableExists(legacy, 'local_ledger')) {
        const insert = target.prepare(
          "insert into ai_ledger (id, org_id, user_id, project_id, account_label, model_id, feature, outcome, input_tokens, output_tokens, cost_gap, context, context_kind, session_id, created_at) values (?, ?, ?, ?, 'local', ?, 'agent', 'ok', ?, ?, 'imported from the CLI', ?, ?, ?, ?)",
        );
        const rows = legacy
          .prepare('select at, model, input_tokens, output_tokens, context from local_ledger order by seq')
          .all() as unknown as LedgerRow[];
        for (const row of rows) {
          const context = parse<Record<string, unknown>>(row.context);
          const kind = typeof context?.['kind'] === 'string' ? context['kind'] : null;
          const known = kind !== null && CONTEXT_KINDS.has(kind);
          const sessionId = typeof context?.['sessionId'] === 'string' ? context['sessionId'] : null;
          const projectId = typeof context?.['projectId'] === 'string' ? context['projectId'] : null;
          insert.run(
            randomUUID(),
            org.id,
            user.id,
            projectId,
            row.model,
            Math.max(0, Math.trunc(row.input_tokens)),
            Math.max(0, Math.trunc(row.output_tokens)),
            known ? JSON.stringify(context) : null,
            known ? kind : null,
            sessionId,
            iso(row.at, now),
          );
          counts.ledger += 1;
        }
      }

      target
        .prepare(
          'insert into cli_local_db_imports (source, imported_at, projects, sessions, turns, ledger) values (?, ?, ?, ?, ?, ?) ' +
            'on conflict (source) do update set imported_at = excluded.imported_at',
        )
        .run(source, now.toISOString(), counts.projects, counts.sessions, counts.turns, counts.ledger);
      target.exec('commit');
      for (const folder of folders) await mkdir(folder, { recursive: true, mode: 0o700 });
      return { state: 'imported', ...counts };
    } catch (error) {
      if (target.isTransaction) target.exec('rollback');
      throw error;
    }
  } finally {
    legacy.close();
    target.close();
  }
}
