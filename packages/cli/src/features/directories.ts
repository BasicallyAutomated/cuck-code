/**
 * More folders in a session (`--add-dir`, `/add-dir`) and a working directory inside them (`/cd`; A5.15).
 *
 * The tool host's grant is ONE folder, and it stays one: widening it would widen the security model. Instead every
 * added folder gets its OWN host (the same confinement, protected paths, deny list, mode and permission questions
 * as the first), and a call goes to the host whose folder holds its path. The agent addresses an added folder by
 * its absolute path; a relative path means "inside the working directory". A call whose paths sit in two folders
 * is refused (a move between folders is a read and a write the person can ask for).
 *
 * Nothing here runs a tool itself: with no folder added and no `/cd`, every call goes to the first host unchanged.
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { toolError } from '../../../tool-host/src/protocol/errors.ts';
import type { ToolResult } from '../../../tool-host/src/protocol/tools.ts';
import type { LocalToolHost } from '../../../sdk/src/index.ts';
import type { LocalHost, PermissionController, ResultObserver } from '../host.ts';

const POSIX = path.posix;

/** Tools whose `path` defaults to "the root": with a working directory set, it defaults to that. */
const PATH_DEFAULT = new Set(['fs.list', 'fs.glob', 'fs.grep', 'git.diff', 'git.log']);
/** Tools whose `cwd` defaults to "the root". */
const CWD_DEFAULT = new Set(['cmd.run', 'pty.open', 'test.run', 'proc.spawn']);

export interface Placement {
  /** Which folder (0: the first). */
  readonly index: number;
  /** The path as that folder's host takes it. */
  readonly path: string;
}

/** The working directory: a folder and a path inside it (`''`: its top). */
export interface WorkingDirectory {
  readonly index: number;
  readonly sub: string;
}

const inside = (root: string, target: string): boolean => target === root || target.startsWith(root + path.sep);

/** The longest folder holding `target`, or -1. */
function holder(roots: readonly string[], target: string): number {
  let best = -1;
  for (const [index, root] of roots.entries()) {
    const resolved = path.resolve(root);
    if (inside(resolved, target) && (best < 0 || resolved.length > path.resolve(roots[best] ?? '').length))
      best = index;
  }
  return best;
}

/** Which folder holds `value`, and the path inside it (an absolute path in no folder stays with the first host, which refuses it). */
export function placePath(roots: readonly string[], cwd: WorkingDirectory, value: string): Placement {
  if (path.isAbsolute(value)) {
    const best = holder(roots, path.resolve(value));
    if (best < 0) return { index: 0, path: value };
    return {
      index: best,
      path:
        path
          .relative(path.resolve(roots[best] ?? ''), path.resolve(value))
          .split(path.sep)
          .join('/') || '.',
    };
  }
  if (cwd.sub === '') return { index: cwd.index, path: value };
  return { index: cwd.index, path: POSIX.join(cwd.sub, value) };
}

const FIELDS = ['path', 'cwd', 'from', 'to'] as const;

type Fields = Record<string, unknown>;

/** The call's folder and its input rewritten for that folder's host; or why it cannot be one call. */
export function routeCall(
  roots: readonly string[],
  cwd: WorkingDirectory,
  tool: string,
  input: unknown,
): { readonly index: number; readonly input: unknown } | { readonly error: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { index: cwd.index, input };
  const fields: Fields = { ...(input as Fields) };
  const seen = new Set<number>();
  let changed = false;
  for (const key of FIELDS) {
    const value = fields[key];
    if (typeof value !== 'string') continue;
    const placed = placePath(roots, cwd, value);
    seen.add(placed.index);
    changed ||= placed.path !== value;
    fields[key] = placed.path;
  }
  const list = fields['paths'];
  if (Array.isArray(list) && list.every((item) => typeof item === 'string')) {
    fields['paths'] = list.map((item) => {
      const placed = placePath(roots, cwd, item);
      seen.add(placed.index);
      changed ||= placed.path !== item;
      return placed.path;
    });
  }
  if (seen.size > 1) return { error: 'a call works in one folder: its paths are in different added folders' };
  const index = seen.size === 1 ? ([...seen][0] ?? cwd.index) : cwd.index;
  if (seen.size === 0 && cwd.sub !== '') {
    if (PATH_DEFAULT.has(tool)) fields['path'] = cwd.sub;
    if (CWD_DEFAULT.has(tool)) fields['cwd'] = cwd.sub;
    changed = true;
  }
  return { index, input: changed ? fields : input };
}

export interface DirectoryHostOptions {
  readonly primary: LocalHost;
  /** The first folder, absolute. */
  readonly primaryRoot: string;
  /** Opens a host on another folder with the primary's rules. */
  readonly open: (root: string) => Promise<LocalHost>;
  /** Folder test (default: the file system). */
  readonly isDirectory?: (candidate: string) => Promise<boolean>;
}

async function realIsDirectory(candidate: string): Promise<boolean> {
  try {
    return (await stat(candidate)).isDirectory();
  } catch {
    return false;
  }
}

export type AddResult =
  | { readonly ok: true; readonly root: string }
  | { readonly ok: false; readonly failure: 'not-a-folder' | 'already-added'; readonly root: string };

/** A host over several folders. It is a `LocalHost`: the session and the permission prompt see one. */
export class DirectoryHost implements LocalHost {
  readonly #options: DirectoryHostOptions;
  readonly #hosts: LocalHost[];
  readonly #roots: string[];
  #cwd: WorkingDirectory = { index: 0, sub: '' };
  #controller: PermissionController | undefined;
  readonly #observers = new Set<ResultObserver>();
  readonly tools: LocalToolHost;

  constructor(options: DirectoryHostOptions) {
    this.#options = options;
    this.#hosts = [options.primary];
    this.#roots = [path.resolve(options.primaryRoot)];
    this.tools = {
      call: async (call, context) => {
        const routed = routeCall(this.#roots, this.#cwd, call.tool, call.input);
        if ('error' in routed) {
          const result: ToolResult = { ok: false, error: toolError('invalid_input', routed.error) };
          for (const observer of this.#observers) observer(call.id, call.tool, result);
          return result;
        }
        const host = this.#hosts[routed.index] ?? options.primary;
        return host.tools.call({ ...call, input: routed.input }, context);
      },
    };
  }

  get host(): LocalHost['host'] {
    return this.#options.primary.host;
  }
  get rules(): LocalHost['rules'] {
    return this.#options.primary.rules;
  }
  get mode(): LocalHost['mode'] {
    return this.#options.primary.mode;
  }

  /** The folders, first one first. */
  get directories(): readonly string[] {
    return this.#roots;
  }
  /** The working directory, absolute. */
  get cwd(): string {
    const root = this.#roots[this.#cwd.index] ?? '';
    return this.#cwd.sub === '' ? root : path.join(root, this.#cwd.sub);
  }

  /** Adds a folder (a relative one resolves against the working directory). */
  async add(candidate: string): Promise<AddResult> {
    const root = path.resolve(this.cwd, candidate);
    const isDirectory = this.#options.isDirectory ?? realIsDirectory;
    if (!(await isDirectory(root))) return { ok: false, failure: 'not-a-folder', root };
    if (this.#roots.includes(root)) return { ok: false, failure: 'already-added', root };
    const host = await this.#options.open(root);
    host.setController(this.#controller);
    for (const observer of this.#observers) host.observe(observer);
    this.#hosts.push(host);
    this.#roots.push(root);
    return { ok: true, root };
  }

  /** `/cd`: into a folder inside one of the folders. False when it is in none, or not a folder. */
  async cd(candidate: string): Promise<{ readonly ok: boolean; readonly root: string }> {
    const root = path.resolve(this.cwd, candidate);
    const isDirectory = this.#options.isDirectory ?? realIsDirectory;
    const best = holder(this.#roots, root);
    if (best < 0 || !(await isDirectory(root))) return { ok: false, root };
    const sub = path
      .relative(this.#roots[best] ?? '', root)
      .split(path.sep)
      .join('/');
    this.#cwd = { index: best, sub };
    return { ok: true, root };
  }

  observe(observer: ResultObserver): () => void {
    this.#observers.add(observer);
    const stops = this.#hosts.map((host) => host.observe(observer));
    return () => {
      this.#observers.delete(observer);
      for (const stop of stops) stop();
    };
  }

  setController(controller: PermissionController | undefined): void {
    this.#controller = controller;
    for (const host of this.#hosts) host.setController(controller);
  }

  setMode(mode: LocalHost['mode']): void {
    for (const host of this.#hosts) host.setMode(mode);
  }

  async dispose(): Promise<void> {
    await Promise.all(this.#hosts.map((host) => host.dispose()));
  }
}
