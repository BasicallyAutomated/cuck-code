/**
 * OpenCode's own storage on this machine, read only (Import › Import from other harness): its SQLite database
 * (`<data>/opencode.db`, `OPENCODE_DATA_DIR` or the XDG data folder), opened read-only, never written, never locked
 * against OpenCode itself (WAL lets it keep writing); with no database, the JSON files OpenCode kept before it
 * (`<data>/storage`, ./files-store.ts). The database's two layouts, both read:
 *
 *   newer   `project`, `session_v2` (a chat; `parent_id` set for a subagent's), `session_message` (`type` user /
 *           assistant / …, `data` JSON: a user's `text`, an assistant's `content` items of text, reasoning and tool)
 *   older   `project`, `session`, `message` (`data`: role, time), `part` (`data`: text, tool, …)
 *
 * Only a project's top-level chats are read (a subagent's session is part of its parent's work), its archived ones
 * left out. A chat becomes turns by ./turns.ts: the person's messages, and each answer with its consecutive model
 * calls joined (their words, and the tools they called by name); what has words but no such shape comes as marked
 * plain text, and reasoning, tool inputs and outputs are not read.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { OpenCodeFileStore } from './files-store.ts';
import { num, text, turnsFromV1, turnsFromV2, type OpenCodeTurn, type Row } from './turns.ts';

export type { OpenCodeTurn } from './turns.ts';

export interface OpenCodeProjectRow {
  readonly id: string;
  readonly worktree: string;
  readonly name: string | null;
  readonly updatedAt: number | null;
  readonly chats: number;
}

export interface OpenCodeChat {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number | null;
  readonly updatedAt: number | null;
  readonly turns: readonly OpenCodeTurn[];
}

/** What OpenCode keeps, however it keeps it (its database, or its older JSON files). */
export interface OpenCodeReader {
  /** Its projects with a folder (its global, folderless one left out), newest first, each with its chats' count. */
  projects(): readonly OpenCodeProjectRow[];
  project(id: string): OpenCodeProjectRow | null;
  /** Its global, folderless project (worktree "/"), or null when it has no chats. */
  folderless(): OpenCodeProjectRow | null;
  /** The project's top-level chats, newest first, at most `limit`, each with its turns; `only`: just those ids. */
  chats(projectId: string, limit: number, only?: ReadonlySet<string>): readonly OpenCodeChat[];
  /** The same chats without their turns (the newest `limit`), for listing. */
  chatHeads(projectId: string, limit: number): readonly Omit<OpenCodeChat, 'turns'>[];
  close(): void;
}

/** OpenCode's storage in `dir`: its database, else its older JSON files, else null (it keeps nothing here). */
export function openOpenCodeStore(dir: string): OpenCodeReader | null {
  return OpenCodeStore.open(dir) ?? OpenCodeFileStore.open(dir);
}

/** Where OpenCode keeps its data here. */
export function openCodeDataDir(config: { readonly OPENCODE_DATA_DIR?: string | undefined }): string {
  if (config.OPENCODE_DATA_DIR !== undefined) return config.OPENCODE_DATA_DIR;
  const xdg = process.env['XDG_DATA_HOME'];
  return path.join(xdg !== undefined && xdg !== '' ? xdg : path.join(homedir(), '.local', 'share'), 'opencode');
}

const json = (value: unknown): Row => {
  if (typeof value !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Row) : {};
  } catch {
    return {};
  }
};

export class OpenCodeStore implements OpenCodeReader {
  readonly #db: DatabaseSync;
  readonly #v2: boolean;

  private constructor(db: DatabaseSync) {
    this.#db = db;
    // The newer tables once they hold chats (OpenCode copies the older ones into them; a database where they are
    // still empty keeps its chats in the older ones).
    this.#v2 =
      db.prepare("select name from sqlite_master where type = 'table' and name = 'session_v2'").get() !== undefined &&
      db.prepare('select 1 from session_v2 limit 1').get() !== undefined;
  }

  /** OpenCode's database in `dir`, or null when there is none. */
  static open(dir: string): OpenCodeStore | null {
    const file = path.join(dir, 'opencode.db');
    if (!existsSync(file)) return null;
    return new OpenCodeStore(new DatabaseSync(file, { readOnly: true }));
  }

  close(): void {
    this.#db.close();
  }

  get #sessions(): string {
    return this.#v2 ? 'session_v2' : 'session';
  }

  /** Its projects with a folder (its global, folderless one left out), newest first, each with its chats' count. */
  projects(): readonly OpenCodeProjectRow[] {
    return this.#projectRows("p.worktree <> '/'");
  }

  folderless(): OpenCodeProjectRow | null {
    const row = this.#projectRows("p.worktree = '/'").find((one) => one.chats > 0);
    return row === undefined ? null : { ...row, worktree: '/' };
  }

  #projectRows(where: string): readonly OpenCodeProjectRow[] {
    const rows = this.#db
      .prepare(
        `select p.id as id, p.worktree as worktree, p.name as name, p.time_updated as updated,
           (select count(*) from ${this.#sessions} s
             where s.project_id = p.id and s.parent_id is null and s.time_archived is null) as chats,
           (select max(s.time_updated) from ${this.#sessions} s where s.project_id = p.id) as last
         from project p where ${where} and p.time_archived is null`,
      )
      .all() as Row[];
    return rows
      .map((row) => ({
        id: text(row['id']) ?? '',
        worktree: text(row['worktree']) ?? '',
        name: text(row['name']),
        updatedAt: Math.max(num(row['updated']) ?? 0, num(row['last']) ?? 0) || null,
        chats: num(row['chats']) ?? 0,
      }))
      .filter((row) => row.id !== '' && row.worktree !== '')
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  project(id: string): OpenCodeProjectRow | null {
    return this.projects().find((row) => row.id === id) ?? null;
  }

  /** The project's top-level chats, newest first, at most `limit`, each with its turns. */
  chats(projectId: string, limit: number, only?: ReadonlySet<string>): readonly OpenCodeChat[] {
    return this.chatHeads(projectId, only === undefined ? limit : 10_000)
      .filter((head) => only === undefined || only.has(head.id))
      .slice(0, limit)
      .map((head) => ({ ...head, turns: this.#v2 ? this.#turnsV2(head.id) : this.#turnsV1(head.id) }));
  }

  chatHeads(projectId: string, limit: number): readonly Omit<OpenCodeChat, 'turns'>[] {
    const sessions = this.#db
      .prepare(
        `select id, title, time_created as created, time_updated as updated from ${this.#sessions}
         where project_id = ? and parent_id is null and time_archived is null
         order by time_updated desc limit ?`,
      )
      .all(projectId, limit) as Row[];
    return sessions.map((row) => ({
      id: text(row['id']) ?? '',
      title: text(row['title']) ?? '',
      createdAt: num(row['created']),
      updatedAt: num(row['updated']),
    }));
  }

  #turnsV2(sessionId: string): readonly OpenCodeTurn[] {
    const rows = this.#db
      .prepare('select type, data, time_created as at from session_message where session_id = ? order by seq')
      .all(sessionId) as Row[];
    return turnsFromV2(rows.map((row) => ({ type: row['type'], data: json(row['data']), at: num(row['at']) })));
  }

  #turnsV1(sessionId: string): readonly OpenCodeTurn[] {
    const parts = new Map<string, Row[]>();
    for (const row of this.#db
      .prepare('select message_id, data from part where session_id = ? order by time_created, id')
      .all(sessionId) as Row[]) {
      const key = text(row['message_id']) ?? '';
      parts.set(key, [...(parts.get(key) ?? []), json(row['data'])]);
    }
    const messages = (
      this.#db
        .prepare('select id, data, time_created as at from message where session_id = ? order by time_created, id')
        .all(sessionId) as Row[]
    ).map((row) => ({ id: text(row['id']) ?? '', data: json(row['data']), at: num(row['at']) }));
    return turnsFromV1(messages, (id) => parts.get(id) ?? []);
  }
}
