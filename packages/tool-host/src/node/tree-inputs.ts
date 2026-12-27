/**
 * Local inputs of a working tree (devices D7): the gitignored paths a project declares its trees need (original
 * assets under `RawAssets/`, say, generated assets under `games/**\/disc`), linked (or copied) into a NEW tree from
 * a source folder its DEVICE keeps. One implementation for both roads that make trees: the hub's (`git worktree add`
 * under WORKTREES_ROOT, server/features/machines/worktree-inputs.ts) and a paired worker's (`tree.create`,
 * packages/cli/src/worker/tree-inputs.ts). The hub never reads a device's source folder; each side calls this on its
 * own disk.
 *
 * Rules:
 *  - A declared path is relative to the repository's root (contract `isWorktreeInputPath`: no `..`, never `.git`);
 *    globs (`*`, `?`, `**`) are expanded against the SOURCE folder, and each match is linked at the same relative place
 *    in the tree (parents made). A match is never descended into: a matched folder is linked whole.
 *  - A path the source does not hold, a glob with no match, or no source at all is MISSING: reported, never an error,
 *    and the tree is made anyway.
 *  - A path the tree already holds (a tracked file, an earlier link) is left as it is and counts as provided.
 *  - `link` makes a symlink to the source (a junction for a folder on Windows); `copy` copies it (symlinks inside kept
 *    as symlinks). Nothing outside the tree is written except git's own exclude file (below): a folder on the way
 *    that is a symlink (a tracked one in the repository) refuses the input, reported missing.
 *  - Each link is written to the exclude file git reads for the tree (`git rev-parse --git-path info/exclude`),
 *    anchored and without a trailing slash: git treats a symlink as a file, so `.gitignore`'s `RawAssets/` (folders only)
 *    does not cover a LINK named RawAssets, and the tree would count it as an untracked file (dirty forever, so never
 *    wipeable without asking).
 */
import { execFile } from 'node:child_process';
import { appendFile, cp, lstat, mkdir, readdir, readFile, stat, symlink } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export type TreeInputMode = 'link' | 'copy';

/** Where a device keeps one project's inputs: a folder holding them at their declared places, and per-path folders. */
export interface TreeInputSource {
  /** The folder the declared paths are looked up in (the person's original checkout, say); null when not set. */
  readonly root: string | null;
  /** A declared path → the folder (or file) that IS that input, taking precedence over `root` for that exact path. */
  readonly paths?: Readonly<Record<string, string>>;
}

export interface LinkTreeInputsOptions {
  /** The new tree's folder (its repository root). */
  readonly treeDir: string;
  /** The project's declared input paths. */
  readonly inputs: readonly string[];
  /** The device's source for the project; null when it has none. */
  readonly source: TreeInputSource | null;
  readonly mode: TreeInputMode;
  /** Write the links to git's exclude file for the tree (default true). */
  readonly exclude?: boolean;
  /** Stop expanding one glob after this many directory entries (a runaway source): what was found so far is used. */
  readonly maxEntries?: number;
}

/** What a tree got: declared inputs provided (linked, copied or already there) and those it could not get. */
export interface TreeInputsOutcome {
  readonly linked: readonly string[];
  readonly missing: readonly string[];
}

const GLOB = /[*?]/;
const DEFAULT_MAX_ENTRIES = 100_000;

/** A declared path is safe to place in a tree (the contract's rule, repeated here so this module stands alone). */
export function isSafeInputPath(value: string): boolean {
  if (value === '' || value.length > 400 || value.includes('\0') || value.includes('\\')) return false;
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  const parts = value.split('/');
  return parts.every((part) => part !== '' && part !== '.' && part !== '..') && parts[0] !== '.git';
}

/** One glob segment (`*`, `?`, literals) as a whole-name regular expression. */
function segmentPattern(segment: string): RegExp {
  const escaped = segment
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${escaped}$`);
}

const exists = async (target: string): Promise<boolean> =>
  lstat(target).then(
    () => true,
    () => false,
  );

/**
 * The relative paths under `root` matching `pattern` (segments split on `/`; `**` = any number of folders). Folders
 * named `.git` are never entered, a match is never descended into, and the walk stops after `budget.left` entries.
 */
async function expand(root: string, pattern: readonly string[], budget: { left: number }): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string, rel: readonly string[], rest: readonly string[]): Promise<void> => {
    if (rest.length === 0) {
      found.push(rel.join('/'));
      return;
    }
    const [head, ...tail] = rest;
    if (head === undefined) return;
    if (head === '**') {
      // Zero folders here, or one more folder and `**` again.
      await walk(dir, rel, tail);
      for (const entry of await list(dir)) {
        if (budget.left <= 0) return;
        if (entry.isDirectory() && entry.name !== '.git')
          await walk(path.join(dir, entry.name), [...rel, entry.name], rest);
      }
      return;
    }
    if (!GLOB.test(head)) {
      if (await exists(path.join(dir, head))) await walk(path.join(dir, head), [...rel, head], tail);
      return;
    }
    const pattern = segmentPattern(head);
    for (const entry of await list(dir)) {
      if (budget.left <= 0) return;
      if (entry.name === '.git' || !pattern.test(entry.name)) continue;
      if (tail.length > 0 && !entry.isDirectory()) continue;
      await walk(path.join(dir, entry.name), [...rel, entry.name], tail);
    }
  };
  const list = async (dir: string) => {
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      budget.left -= entries.length;
      return entries;
    } catch {
      return [];
    }
  };
  await walk(root, [], pattern);
  // A match inside another match is covered by the outer one (linked whole).
  const unique = [...new Set(found)].sort();
  return unique.filter(
    (candidate) => !unique.some((other) => other !== candidate && candidate.startsWith(`${other}/`)),
  );
}

/** The source places of one declared input: [relative place in the tree, absolute source] pairs. */
async function sourcesOf(
  input: string,
  source: TreeInputSource,
  maxEntries: number,
): Promise<readonly (readonly [string, string])[]> {
  const own = source.paths?.[input];
  if (own !== undefined) return (await exists(own)) && !GLOB.test(input) ? [[input, own]] : [];
  if (source.root === null) return [];
  const root = source.root;
  if (!GLOB.test(input)) return (await exists(path.join(root, input))) ? [[input, path.join(root, input)]] : [];
  const matches = await expand(root, input.split('/'), { left: maxEntries });
  return matches.map((rel) => [rel, path.join(root, rel)] as const);
}

/** Where git reads the tree's excludes (`info/exclude` of its git dir, shared with the main repo for a worktree). */
async function excludeFileOf(treeDir: string): Promise<string | null> {
  try {
    const { stdout } = await run('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: treeDir });
    const file = stdout.trim();
    return file === '' ? null : path.resolve(treeDir, file);
  } catch {
    return null;
  }
}

async function addExcludes(treeDir: string, places: readonly string[]): Promise<void> {
  if (places.length === 0) return;
  const file = await excludeFileOf(treeDir);
  if (file === null) return;
  const current = await readFile(file, 'utf8').catch(() => '');
  const have = new Set(current.split('\n').map((line) => line.trim()));
  // Anchored, no trailing slash: matches the link itself (a symlink is a file to git). Spaces are fine in a pattern.
  const lines = places.map((place) => `/${place}`).filter((line) => !have.has(line));
  if (lines.length === 0) return;
  await mkdir(path.dirname(file), { recursive: true });
  const lead = current === '' || current.endsWith('\n') ? '' : '\n';
  await appendFile(file, `${lead}# cuck: local inputs (devices D7)\n${lines.join('\n')}\n`);
}

/**
 * Makes the tree's own folders down to `target`'s parent, one at a time; false when one that exists is a symlink or not
 * a folder. Confining the path by its text is not enough: a tracked symlink in the repository (`games -> ~/.config`)
 * would carry the link or the copy outside the tree through `mkdir` and `symlink`.
 */
async function ownParents(treeDir: string, target: string): Promise<boolean> {
  let at = treeDir;
  for (const part of path.relative(treeDir, path.dirname(target)).split(path.sep)) {
    if (part === '') continue;
    at = path.join(at, part);
    const info = await lstat(at).catch(() => null);
    if (info === null) await mkdir(at);
    else if (info.isSymbolicLink() || !info.isDirectory()) return false;
  }
  return true;
}

/** Links or copies one source into the tree at `place`; false when the tree already holds that place. */
async function place(treeDir: string, rel: string, from: string, mode: TreeInputMode): Promise<boolean> {
  const target = path.join(treeDir, ...rel.split('/'));
  // Never outside the tree (the path rule already refuses `..`; this holds even for a hand-made source map).
  const relative = path.relative(treeDir, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return false;
  if (await exists(target)) return false;
  if (!(await ownParents(treeDir, target))) throw new Error(`a folder above ${rel} is not the tree's own`);
  if (mode === 'copy') {
    await cp(from, target, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    return true;
  }
  const isDir = (await stat(from).catch(() => null))?.isDirectory() === true;
  await symlink(
    path.resolve(from),
    target,
    isDir && process.platform === 'win32' ? 'junction' : isDir ? 'dir' : 'file',
  );
  return true;
}

/**
 * Provides a new tree's declared inputs from its device's source (D7). Never throws for a missing input or source:
 * those come back in `missing`. An input whose link or copy fails (a full disk, a permission) is missing too.
 */
export async function linkTreeInputs(options: LinkTreeInputsOptions): Promise<TreeInputsOutcome> {
  const linked: string[] = [];
  const missing: string[] = [];
  const excludes: string[] = [];
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  for (const input of options.inputs) {
    if (!isSafeInputPath(input) || options.source === null) {
      missing.push(input);
      continue;
    }
    const sources = await sourcesOf(input, options.source, maxEntries);
    if (sources.length === 0) {
      missing.push(input);
      continue;
    }
    let provided = true;
    for (const [rel, from] of sources) {
      try {
        if (await place(options.treeDir, rel, from, options.mode)) {
          if (options.mode === 'link') excludes.push(rel);
        }
      } catch {
        provided = false;
      }
    }
    (provided ? linked : missing).push(input);
  }
  if (options.exclude !== false) await addExcludes(options.treeDir, excludes);
  return { linked, missing };
}

/**
 * The declared inputs a tree lacks NOW (a device's `tree.inventory` reports them per tree): a plain path that is not
 * there (a dangling link counts as not there), or a glob with no match in the tree.
 */
export async function missingTreeInputs(treeDir: string, inputs: readonly string[]): Promise<readonly string[]> {
  const missing: string[] = [];
  for (const input of inputs) {
    if (!isSafeInputPath(input)) {
      missing.push(input);
      continue;
    }
    if (!GLOB.test(input)) {
      const present = await stat(path.join(treeDir, ...input.split('/'))).then(
        () => true,
        () => false,
      );
      if (!present) missing.push(input);
      continue;
    }
    const matches = await expand(treeDir, input.split('/'), { left: DEFAULT_MAX_ENTRIES });
    if (matches.length === 0) missing.push(input);
  }
  return missing;
}
