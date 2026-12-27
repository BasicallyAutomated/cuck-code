/**
 * Live file tree for the AGENT's writes (2026-11-25).
 *
 * The person's own file routes already announce `code.files.changed`; a session's tool steps never did. One watcher
 * per running turn (./sessions/live.ts opens it with the turn and closes it with the turn) does both jobs here:
 *
 *  - each finished tool step that can change files (the file tools, commands, installs, git, a Claude Code run's own
 *    Write / Edit / Bash) announces the project, with the exact path when the step names one inside the project,
 *    else `paths: []` (the client refreshes the whole tree);
 *  - while the turn runs, a best-effort recursive `fs.watch` of the project folder announces what a long command
 *    writes (an install, a build), ignoring dependency, git and cache folders. A folder that cannot be watched (a
 *    network share without change events) costs nothing: the step-end announcement above still holds.
 *
 * Every announcement goes through one debounce per project, so a burst of writes is one event.
 */
import { watch, type Dirent, type FSWatcher } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { RuntimeEvent } from '@cuckcode/agent-runtime';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { folderOfPlace } from '../project-folders/folder.ts';
import { sessionsDb } from '../sessions/store.ts';
import { projectsDb } from './projects-repo.ts';

export const FILES_DEBOUNCE_MS = 250;
/** More paths than this in one burst is announced as a whole-tree refresh. */
const MAX_PATHS = 100;

/** Tools (the agent's, and a Claude Code run's own) whose step can change files; everything else is left alone. */
const CHANGING_TOOLS: ReadonlySet<string> = new Set([
  'write_file',
  'edit_file',
  'edit_notebook',
  'run_command',
  'run_on_machine',
  'install_packages',
  'commit_changes',
  'wipe_worktree',
  'write',
  'edit',
  'multiedit',
  'notebookedit',
  'bash',
]);

/** Folders no watcher event is announced from: dependencies, history and build caches. */
const IGNORED_FOLDERS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  '.next',
  '.turbo',
  '.cache',
  '.venv',
  '__pycache__',
  'target',
  'dist',
  'build',
  'coverage',
]);

export const isIgnoredPath = (relativePath: string): boolean =>
  relativePath.split(/[\\/]/).some((part) => IGNORED_FOLDERS.has(part));

/** Whether a tool step by this name may have changed the project's files. */
export const changesFiles = (toolName: string): boolean => CHANGING_TOOLS.has(toolName.toLowerCase());

/** The project-relative path a step names (`path`, `file_path`, or a relayed call's `target`), or null for none. */
export function stepPath(dir: string | null, name: string, input: unknown): string | null {
  const lower = name.toLowerCase();
  const pathTools = ['write_file', 'edit_file', 'edit_notebook', 'write', 'edit', 'multiedit', 'notebookedit'];
  if (!pathTools.includes(lower) || typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  const raw = [record['path'], record['file_path'], record['notebook_path'], record['target']].find(
    (value): value is string => typeof value === 'string' && value !== '',
  );
  if (raw === undefined) return null;
  if (!isAbsolute(raw)) return raw.split(sep).join('/').replace(/^\.\//, '');
  if (dir === null) return null;
  const inside = relative(dir, raw);
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return null;
  return inside.split(sep).join('/');
}

/** At most this many folders are watched for one turn; past it, the step-end announcements cover the rest. */
export const MAX_WATCHED_FOLDERS = 2000;

/** A turn's watch of a project folder, closed with the turn. */
export interface FolderWatch {
  /** How many folders it watches now (each under the project, none ignored). */
  folders(): number;
  close(): void;
}

/**
 * A best-effort watch of `dir` and the folders under it: `note(path)` for each change outside the ignored folders
 * (`null`: a change with no name, refresh all). Answers null when the folder cannot be watched.
 *
 * Never `fs.watch(dir, { recursive: true })`: on Linux Node walks and stats the WHOLE tree synchronously to set it up,
 * `node_modules` and `.git` included (the ignore list only filtered its events), and on a large project that held the
 * whole server for 10–16 s at the start of every turn (2026-11-28: the AutoHUB project; a write transaction held
 * 16,526 ms, the AutoHUB link timed out, the reply only showed after a refresh). Here each folder gets its own plain
 * watch, found by an asynchronous walk that never enters an ignored folder, at most `MAX_WATCHED_FOLDERS` of them;
 * a folder made later is watched when it appears.
 */
export function watchFolder(
  dir: string,
  note: (path: string | null) => void,
  limit: number = MAX_WATCHED_FOLDERS,
): FolderWatch | null {
  const watchers = new Map<string, FSWatcher>();
  let closed = false;
  const add = (folder: string): boolean => {
    if (closed || watchers.has(folder) || watchers.size >= limit) return false;
    try {
      const watcher = watch(folder, (_kind, name) => {
        if (name === null) {
          note(null);
          return;
        }
        const file = relative(dir, join(folder, name)).split(sep).join('/');
        if (isIgnoredPath(file)) return;
        note(file);
        // A folder made during the turn (an install's output, a new package): watched from now on.
        void walk(join(folder, name));
      });
      watcher.on('error', () => {
        watcher.close();
        watchers.delete(folder);
      });
      watchers.set(folder, watcher);
      return true;
    } catch {
      return false;
    }
  };
  const walk = async (folder: string): Promise<void> => {
    const pending = [folder];
    while (pending.length > 0 && !closed) {
      const next = pending.shift();
      if (next === undefined) break;
      if (isIgnoredPath(relative(dir, next))) continue;
      let entries: Dirent[];
      try {
        entries = await readdir(next, { withFileTypes: true });
      } catch {
        continue; // a file, or a folder gone already
      }
      if (!add(next) && watchers.size >= limit) return;
      for (const entry of entries)
        if (entry.isDirectory() && !IGNORED_FOLDERS.has(entry.name)) pending.push(join(next, entry.name));
    }
  };
  if (!add(dir)) return null;
  void walk(dir);
  return {
    folders: () => watchers.size,
    close: () => {
      closed = true;
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
    },
  };
}

type Publish = (paths: readonly string[]) => void;

/** Collects announcements for one project and sends one event per quiet period. */
export class FileEventDebounce {
  #paths = new Set<string>();
  #all = false;
  #timer: NodeJS.Timeout | null = null;
  readonly #publish: Publish;
  readonly #ms: number;

  constructor(publish: Publish, ms = FILES_DEBOUNCE_MS) {
    this.#publish = publish;
    this.#ms = ms;
  }

  /** `null`: refresh the whole tree. */
  note(path: string | null): void {
    if (path === null) this.#all = true;
    else this.#paths.add(path);
    if (this.#timer === null) {
      this.#timer = setTimeout(() => {
        this.flush();
      }, this.#ms);
      this.#timer.unref();
    }
  }

  flush(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.#all && this.#paths.size === 0) return;
    const paths = this.#all || this.#paths.size > MAX_PATHS ? [] : [...this.#paths];
    this.#all = false;
    this.#paths = new Set();
    this.#publish(paths);
  }
}

/** One running turn's announcer: made when the turn opens, `step` for every event, `stop` when it ends. */
export class AgentFileEvents {
  readonly #services: AppServices;
  readonly #userId: string;
  readonly #debounce: FileEventDebounce;
  #dir: string | null = null;
  #watcher: FolderWatch | null = null;
  #stopped = false;
  readonly ready: Promise<void>;

  constructor(
    services: AppServices,
    owner: { readonly userId: string; readonly orgId: string | null },
    sessionId: string,
    publish?: Publish,
  ) {
    this.#services = services;
    this.#userId = owner.userId;
    let projectId: string | null = null;
    this.#debounce = new FileEventDebounce(
      publish ??
        ((paths) => {
          if (projectId === null) return;
          this.#send(projectId, paths);
        }),
    );
    this.ready = this.#resolve(owner, sessionId)
      .then((resolved) => {
        projectId = resolved;
      })
      .catch((error: unknown) => {
        services.log.warn({ err: error, sessionId }, 'code: the live file tree could not open a session’s project');
      });
  }

  async #resolve(
    owner: { readonly userId: string; readonly orgId: string | null },
    sessionId: string,
  ): Promise<string | null> {
    const found = await withTenant(this.#services.db, { userId: owner.userId, orgId: owner.orgId }, async (trx) => {
      const session = await sessionsDb(trx)
        .selectFrom('agent_sessions')
        .select(['project_id'])
        .where('id', '=', sessionId)
        .executeTakeFirst();
      if (session === undefined) return null;
      const project = await projectsDb(trx)
        .selectFrom('code_projects as p')
        .select(['p.id', 'p.scope', 'p.org_id', 'p.owner_id'])
        .where('p.id', '=', session.project_id)
        .executeTakeFirst();
      if (project === undefined) return null;
      const dir = await folderOfPlace(this.#services, trx, {
        id: project.id,
        scope: project.scope,
        orgId: project.org_id,
        ownerId: project.owner_id,
      });
      return { id: project.id, dir };
    });
    if (found === null) return null;
    this.#dir = found.dir;
    if (!this.#stopped) this.#startWatching(found.dir);
    return found.id;
  }

  #startWatching(dir: string): void {
    this.#watcher = watchFolder(dir, (path) => {
      this.#debounce.note(path);
    });
  }

  #send(projectId: string, paths: readonly string[]): void {
    this.#services.hooks
      .publishRealtime(
        this.#services.db,
        { users: [this.#userId] },
        { type: 'code.files.changed', projectId, paths: [...paths] },
      )
      .catch((error: unknown) => {
        this.#services.log.warn({ err: error, projectId }, 'code: a files-changed event was not sent');
      });
  }

  /** Every event of the turn: a finished tool step that can change files announces the project. */
  observe(event: RuntimeEvent): void {
    if (event.type !== 'step' || event.step.kind !== 'tool') return;
    const { call, outcome } = event.step;
    if (!changesFiles(call.name)) return;
    // A step that never ran (refused, invalid, unknown) changed nothing.
    if (!outcome.ok && outcome.reason !== 'failed') return;
    this.#debounce.note(stepPath(this.#dir, call.name, call.input));
  }

  /** The turn ended: the watcher closes and what is pending goes out now. */
  stop(): void {
    this.#stopped = true;
    this.#watcher?.close();
    this.#watcher = null;
    void this.ready.then(() => {
      this.#debounce.flush();
    });
  }
}
