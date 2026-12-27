/**
 * OpenCode's older storage, read only: JSON files under `<data>/storage`, as OpenCode kept them before it moved them
 * into `opencode.db` (./store.ts reads that; a machine whose OpenCode never moved keeps only these). A key is a path,
 * `<data>/storage/<key…>.json` (sst/opencode v0.15 `storage/storage.ts` and `session/index.ts`):
 *
 *   project/<projectID>.json              { id, worktree, vcs?, time: { created, updated?, initialized? } }
 *   session/<projectID>/<sessionID>.json  { id, projectID, directory, parentID?, title, time: { created, updated } }
 *   message/<sessionID>/<messageID>.json  { id, sessionID, role, time: { created, completed? }, error?, … }
 *   part/<messageID>/<partID>.json        { id, sessionID, messageID, type, … } (text, tool, file, patch, …)
 *
 * Messages and parts are taken in id order, as OpenCode lists them (its ids sort by time). As with the database, only
 * a project's top-level chats (no `parentID`) are read, an archived one left out, and its global, folderless project
 * (`worktree` "/") is not a project. Each file is read bounded; a file that is not JSON is skipped.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { OpenCodeChat, OpenCodeProjectRow, OpenCodeReader } from './store.ts';
import { num, text, turnsFromV1, type Row } from './turns.ts';

const MAX_JSON_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 20_000;

const record = (value: unknown): Row => (typeof value === 'object' && value !== null ? (value as Row) : {});

/** The `.json` files of a folder, by name (id) order, at most MAX_FILES. */
function jsonFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .slice(0, MAX_FILES)
      .map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function readJson(file: string): Row | null {
  try {
    if (statSync(file).size > MAX_JSON_BYTES) return null;
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Row) : null;
  } catch {
    return null;
  }
}

interface Session {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number | null;
  readonly updatedAt: number | null;
}

export class OpenCodeFileStore implements OpenCodeReader {
  readonly #root: string;

  private constructor(root: string) {
    this.#root = root;
  }

  /** OpenCode's storage folder in `dir` (with its projects), or null when there is none. */
  static open(dir: string): OpenCodeFileStore | null {
    const root = path.join(dir, 'storage');
    return existsSync(path.join(root, 'project')) ? new OpenCodeFileStore(root) : null;
  }

  close(): void {
    // Nothing is held open.
  }

  /** A project's top-level, unarchived chats, newest first. */
  #sessions(projectId: string): Session[] {
    if (projectId.includes('/') || projectId.includes('\\') || projectId.startsWith('.')) return [];
    return jsonFiles(path.join(this.#root, 'session', projectId))
      .map(readJson)
      .flatMap((data) => {
        if (data === null || text(data['parentID']) !== null) return [];
        const time = record(data['time']);
        if (num(time['archived']) !== null) return [];
        const id = text(data['id']);
        if (id === null) return [];
        return [
          { id, title: text(data['title']) ?? '', createdAt: num(time['created']), updatedAt: num(time['updated']) },
        ];
      })
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  projects(): readonly OpenCodeProjectRow[] {
    return jsonFiles(path.join(this.#root, 'project'))
      .map(readJson)
      .flatMap((data) => {
        const id = text(data?.['id']);
        const worktree = text(data?.['worktree']);
        if (data === null || id === null || worktree === null || worktree === '' || worktree === '/') return [];
        const time = record(data['time']);
        const sessions = this.#sessions(id);
        const updatedAt =
          Math.max(num(time['updated']) ?? num(time['created']) ?? 0, sessions[0]?.updatedAt ?? 0) || null;
        return [{ id, worktree, name: text(data['name']), updatedAt, chats: sessions.length }];
      })
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  project(id: string): OpenCodeProjectRow | null {
    return this.projects().find((row) => row.id === id) ?? null;
  }

  folderless(): OpenCodeProjectRow | null {
    for (const data of jsonFiles(path.join(this.#root, 'project')).map(readJson)) {
      const id = text(data?.['id']);
      if (data === null || id === null || text(data['worktree']) !== '/') continue;
      const sessions = this.#sessions(id);
      if (sessions.length > 0)
        return {
          id,
          worktree: '/',
          name: text(data['name']),
          updatedAt: sessions[0]?.updatedAt ?? null,
          chats: sessions.length,
        };
    }
    return null;
  }

  chats(projectId: string, limit: number, only?: ReadonlySet<string>): readonly OpenCodeChat[] {
    return this.#sessions(projectId)
      .filter((session) => only === undefined || only.has(session.id))
      .slice(0, limit)
      .map((session) => ({ ...session, turns: this.#turns(session.id) }));
  }

  chatHeads(projectId: string, limit: number): readonly Omit<OpenCodeChat, 'turns'>[] {
    return this.#sessions(projectId).slice(0, limit);
  }

  #turns(sessionId: string) {
    if (sessionId.includes('/') || sessionId.includes('\\') || sessionId.startsWith('.')) return [];
    const messages = jsonFiles(path.join(this.#root, 'message', sessionId)).flatMap((file) => {
      const data = readJson(file);
      const id = text(data?.['id']);
      return data === null || id === null ? [] : [{ id, data, at: num(record(data['time'])['created']) }];
    });
    return turnsFromV1(messages, (messageId) =>
      messageId.includes('/') || messageId.includes('\\') || messageId.startsWith('.')
        ? []
        : jsonFiles(path.join(this.#root, 'part', messageId))
            .map(readJson)
            .filter((part): part is Row => part !== null),
    );
  }
}
