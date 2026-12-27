/**
 * The trees a background test run works in (A2.22, round two A5.44; docs/architecture/quality-gate.md):
 *
 *  - `lendDependencies`: a snapshot is a fresh checkout of a commit, so it has none of the source tree's installed
 *    dependencies (`node_modules` in each package of a workspace, a project's `.venv`). Each is lent as a symlink to
 *    the source's own folder (never copied, never installed), for the run only: `returnDependencies` removes exactly
 *    the links it made before the snapshot is dropped. Without them a typecheck or a test runner in the snapshot
 *    could not even start.
 *  - `treeBefore`: the commit of a task's tree as it was BEFORE the task's change, for the definition of done's
 *    `runBefore` (../done-definitions/runner.ts): the tree as it is now (edits included, as a test snapshot takes it)
 *    with each changed file put back as it was at the base (deleted when the change added it). The base is the
 *    session's first checkpoint (the tree before its first turn), else the lane's fork point, else HEAD. Null when
 *    putting the files back changes nothing (the change is already in the base, so "before" cannot be told apart).
 */
import { readdirSync, readlinkSync, realpathSync, type Dirent } from 'node:fs';
import { lstat, mkdir, readdir, realpath, rm, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { GitRunner } from '../git/runner.ts';

/** The dependency folders lent to a snapshot. */
const LENT = new Set(['node_modules', '.venv', 'venv']);
/** Caches tools write inside a dependency folder (Vite's `cacheDir`, Vitest's): each tree has its own, never lent. */
const CACHES = new Set(['.vite', '.vite-temp', '.vitest', '.vitest-cache', '.cache']);
/** Folders never searched for them (and never lent from inside). */
const SKIP = new Set(['.git', 'dist', 'build', 'coverage', '__pycache__', '.tox', '.cache']);
/** How deep under the source's root a package's own `node_modules` is looked for (a workspace's packages). */
const MAX_DEPTH = 3;
/** At most this many folders are lent to one run. */
const MAX_LENT = 400;

const exists = async (file: string): Promise<boolean> => (await lstat(file).catch(() => null)) !== null;

/** The dependency folders of `source`, root-relative, nearest first. */
async function dependencyFolders(source: string): Promise<string[]> {
  const found: string[] = [];
  let level = [''];
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0 && found.length < MAX_LENT; depth += 1) {
    const next: string[] = [];
    for (const dir of level) {
      const entries = await readdir(path.join(source, dir), { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        // A lent folder in a tree that was itself lent to (a lane's) is a link: found, so a gate lends it on.
        if (!entry.isDirectory() && !(entry.isSymbolicLink() && LENT.has(entry.name))) continue;
        const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
        if (LENT.has(entry.name)) found.push(rel);
        else if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) next.push(rel);
      }
    }
    level = next;
  }
  return found.slice(0, MAX_LENT);
}

const linkKind = process.platform === 'win32' ? 'junction' : 'dir';
const inside = (parent: string, child: string): boolean => {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * Where a symlink among `entries` of `folder` points when it is a workspace package (a link out of the dependency
 * folder into the source's own tree), as a source-relative path; null for anything else.
 */
async function workspaceTarget(source: string, folder: string, link: string): Promise<string | null> {
  const to = await realpath(link).catch(() => null);
  if (to === null || !inside(source, to) || inside(folder, to)) return null;
  const rel = path.relative(source, to);
  return rel.split(path.sep).includes('node_modules') ? null : rel;
}

/**
 * Lends `from` (a dependency folder of `source`) as `to` in `dir`. A plain link to it would resolve its workspace
 * packages (links into the source's own packages) back into the source's checkout, so when it holds any, `to` is a
 * real folder of links to its entries, with each workspace package pointing at the same package in `dir`. So too when
 * it holds a tool's cache (`CACHES`): the tree gets its own, empty and writable (a sandbox binds the lent install
 * read-only, and two trees writing one Vite cache clash).
 */
async function lendFolder(source: string, dir: string, from: string, to: string, made: string[]): Promise<void> {
  const rebased = new Map<string, string>();
  const entries = await readdir(from, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const names = entry.name.startsWith('@') && entry.isDirectory() ? await readdir(path.join(from, entry.name)) : [''];
    for (const name of names) {
      const rel = path.join(entry.name, name);
      const found =
        entry.isSymbolicLink() || name !== '' ? await workspaceTarget(source, from, path.join(from, rel)) : null;
      if (found !== null) rebased.set(rel, path.join(dir, found));
    }
  }
  if (rebased.size === 0 && !entries.some((entry) => CACHES.has(entry.name))) {
    await symlink(from, to, linkKind);
    made.push(to);
    return;
  }
  await mkdir(to);
  made.push(to);
  for (const entry of entries) {
    if (CACHES.has(entry.name)) {
      await mkdir(path.join(to, entry.name));
      continue;
    }
    const mine = [...rebased.keys()].filter((rel) => rel === entry.name || rel.startsWith(`${entry.name}${path.sep}`));
    if (mine.length === 0) await symlink(path.join(from, entry.name), path.join(to, entry.name), linkKind);
    else if (!entry.name.startsWith('@') || mine[0] === entry.name)
      await symlink(rebased.get(entry.name) ?? '', path.join(to, entry.name), linkKind);
    else {
      await mkdir(path.join(to, entry.name));
      for (const name of await readdir(path.join(from, entry.name))) {
        const rel = path.join(entry.name, name);
        await symlink(rebased.get(rel) ?? path.join(from, rel), path.join(to, rel), linkKind);
      }
    }
  }
}

/** Lends `source`'s dependency folders to the tree `dir`; answers the links it made. */
export async function lendDependencies(source: string, dir: string): Promise<readonly string[]> {
  if (path.resolve(source) === path.resolve(dir)) return [];
  const made: string[] = [];
  for (const rel of await dependencyFolders(source)) {
    const target = path.join(dir, rel);
    // Only where the snapshot has the package (its folder) and not the dependencies (a checkout never does).
    if (!(await exists(path.dirname(target))) || (await exists(target))) continue;
    try {
      // A junction on Windows (no privilege needed), a directory link elsewhere.
      await lendFolder(await realpath(source), dir, await realpath(path.join(source, rel)), target, made);
    } catch {
      // A folder that cannot be lent: the run goes on without it (and says what it could not start).
    }
  }
  return made;
}

/** The real path of `file`, or null when it does not resolve. */
function realOrNull(file: string): string | null {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
}

/** Where the link `file` points (a relative target read from its folder), or null when it is no link. */
function linkTarget(file: string): string | null {
  try {
    return path.resolve(path.dirname(file), readlinkSync(file));
  } catch {
    return null;
  }
}

/** `file`'s folder `up` levels up, or null. */
function folderUp(file: string | null, up: number): string | null {
  let at = file;
  for (let step = 0; step < up && at !== null; step += 1) at = path.dirname(at);
  return at;
}

/** A folder's entries, or none when it cannot be read. */
function entriesOf(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * The folders outside `tree` that its lent dependency links point into (what `lendDependencies` lent it: a source's
 * `node_modules` or `.venv`, as real paths). A sandbox confined to the tree with the projects root hidden
 * (../sessions/local-sandbox.ts) binds them in read-only: otherwise every lent link points into a hidden folder and
 * only the real folders among them are left (a worker's tree had no `.bin`, typescript or vitest, 2026-12-14). Only
 * a dependency folder is ever named (a link to any other folder is not followed). Synchronous: the sandbox's
 * arguments are built at once.
 */
export function lentSources(tree: string): readonly string[] {
  const root = realOrNull(tree);
  if (root === null) return [];
  const found = new Set<string>();
  const add = (folder: string | null): void => {
    const real = folder === null ? null : realOrNull(folder);
    if (real !== null && LENT.has(path.basename(real)) && real !== root && !inside(root, real)) found.add(real);
  };
  let level = [''];
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0 && found.size < MAX_LENT; depth += 1) {
    const next: string[] = [];
    for (const dir of level) {
      for (const entry of entriesOf(path.join(root, dir))) {
        const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
        const at = path.join(root, rel);
        if (LENT.has(entry.name) && entry.isSymbolicLink()) add(linkTarget(at));
        else if (LENT.has(entry.name) && entry.isDirectory()) {
          // A folder of links (`lendFolder`): each entry links to the same entry of the source's folder, a scope's
          // packages one level deeper.
          for (const item of entriesOf(at)) {
            const file = path.join(at, item.name);
            if (item.isSymbolicLink()) add(folderUp(linkTarget(file), 1));
            else if (item.isDirectory() && item.name.startsWith('@'))
              for (const scoped of entriesOf(file))
                if (scoped.isSymbolicLink()) add(folderUp(linkTarget(path.join(file, scoped.name)), 2));
          }
        } else if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.')) next.push(rel);
      }
    }
    level = next;
  }
  return [...found];
}

/** Removes what `lendDependencies` made (the links, and the folders of links; never what they point at). */
export async function returnDependencies(links: readonly string[]): Promise<void> {
  for (const link of links) {
    const stat = await lstat(link).catch(() => null);
    if (stat?.isSymbolicLink() === false && stat.isDirectory()) await rm(link, { recursive: true, force: true });
    else await unlink(link).catch(() => undefined);
  }
}

/** Who the "before" commit is by (never a person). */
const BEFORE_PERSON = {
  GIT_AUTHOR_NAME: 'Background tests',
  GIT_AUTHOR_EMAIL: 'tests@cuck.invalid',
  GIT_COMMITTER_NAME: 'Background tests',
  GIT_COMMITTER_EMAIL: 'tests@cuck.invalid',
};

export interface TreeBeforeInput {
  readonly worktree: string;
  readonly sessionId: string;
  /** The lane's base (its fork point is taken with HEAD), or null: the project's own folder. */
  readonly laneBase: string | null;
  readonly changedPaths: readonly string[];
}

/** The commit of the session's first checkpoint (its tree before its first turn), or null. */
async function firstCheckpointOf(
  run: (args: readonly string[]) => Promise<string | null>,
  sessionId: string,
): Promise<string | null> {
  const refs = await run(['for-each-ref', '--format=%(refname)', `refs/cuck/checkpoints/${sessionId}/`]);
  const first = (refs ?? '')
    .split('\n')
    .map((ref) => ref.trim())
    .filter((ref) => ref !== '')
    .sort((a, b) => Number(a.slice(a.lastIndexOf('/') + 1)) - Number(b.slice(b.lastIndexOf('/') + 1)))[0];
  if (first === undefined) return null;
  const commit = await run(['rev-parse', '--verify', '-q', `${first}^{commit}`]);
  return commit === null || commit === '' ? null : commit;
}

/** The session's first checkpoint in `worktree` (what it touched since is told against it), or null. */
export function firstCheckpoint(git: GitRunner, worktree: string, sessionId: string): Promise<string | null> {
  return firstCheckpointOf(async (args) => {
    const result = await git.run(worktree, args, {});
    return result.code === 0 ? result.stdout.trim() : null;
  }, sessionId);
}

/** The base "before the change" is read from: the session's first checkpoint, the lane's fork point, else HEAD. */
async function baseOf(
  run: (args: readonly string[]) => Promise<string | null>,
  sessionId: string,
  laneBase: string | null,
): Promise<string | null> {
  const first = await firstCheckpointOf(run, sessionId);
  if (first !== null) return first;
  if (laneBase !== null) {
    const fork = await run(['merge-base', laneBase, 'HEAD']);
    if (fork !== null && fork !== '') return fork;
  }
  return run(['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
}

/**
 * Reads files as they were at the base "before the change" (`baseOf`): null for a file the base does not have.
 * The base is resolved once, on the first read; no base at all reads every file as absent.
 */
export function beforeReader(
  git: GitRunner,
  input: Omit<TreeBeforeInput, 'changedPaths'>,
): (file: string) => Promise<string | null> {
  const run = async (args: readonly string[]): Promise<string | null> => {
    const result = await git.run(input.worktree, args, {});
    return result.code === 0 ? result.stdout : null;
  };
  let base: Promise<string | null> | null = null;
  return async (file) => {
    base ??= baseOf(async (args) => (await run(args))?.trim() ?? null, input.sessionId, input.laneBase);
    const at = await base;
    return at === null ? null : run(['show', `${at}:${file}`]);
  };
}

/** The commit of `worktree` as it was before the change (see the header), and the files the change added; or null. */
export async function treeBefore(
  git: GitRunner,
  input: TreeBeforeInput,
): Promise<{ readonly commit: string; readonly added: readonly string[] } | null> {
  if (input.changedPaths.length === 0) return null;
  const run = async (args: readonly string[], env?: Readonly<Record<string, string>>): Promise<string | null> => {
    const result = await git.run(input.worktree, args, env === undefined ? {} : { env });
    return result.code === 0 ? result.stdout.trim() : null;
  };
  const must = async (args: readonly string[], env?: Readonly<Record<string, string>>): Promise<string> => {
    const out = await run(args, env);
    if (out === null) throw new Error(`git ${args[0] ?? ''} failed`);
    return out;
  };
  try {
    const base = await baseOf(run, input.sessionId, input.laneBase);
    if (base === null) return null;
    const gitDir = await must(['rev-parse', '--path-format=absolute', '--git-dir']);
    const index = { GIT_INDEX_FILE: `${gitDir}/cc-before-index` };
    await must(['read-tree', 'HEAD'], index);
    await must(['add', '-A', '--', '.'], index);
    const now = await must(['write-tree'], index);
    const added: string[] = [];
    for (const file of input.changedPaths) {
      const entry = await run(['ls-tree', base, '--', file]);
      const match = /^(\d+) blob ([0-9a-f]+)\t/.exec(entry ?? '');
      if (match === null) {
        added.push(file);
        await must(['update-index', '--force-remove', '--', file], index);
      } else await must(['update-index', '--add', '--cacheinfo', `${match[1] ?? ''},${match[2] ?? ''},${file}`], index);
    }
    const tree = await must(['write-tree'], index);
    if (tree === now) return null;
    const commit = await must(
      ['commit-tree', tree, '-p', 'HEAD', '-m', 'the tree before the change (definition of done)'],
      BEFORE_PERSON,
    );
    return { commit, added };
  } catch {
    return null;
  }
}
