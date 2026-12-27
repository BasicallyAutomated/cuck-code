/**
 * Walking the project the way ripgrep does by default: `.git` never entered, hidden entries skipped unless asked,
 * `.gitignore` files honoured (each applies below its directory; `!` re-includes, a trailing `/` matches
 * directories only, a `/` inside anchors the pattern to that directory), symlinks not followed.
 *
 * And the way git sees the project: with the ignores, the repository's own `.git/info/exclude` applies too (where the
 * app lists its data folders, `/.cuckcode/worktrees/` and `/.cuckcode/scratch/`); and when the root is a checkout,
 * a folder below it holding a `.git` entry (a linked worktree, a nested clone, a submodule) is another checkout and is
 * not entered. 2026-12-02: the 2,000-path repo map filled up inside `.cuckcode/worktrees` (33 trees, 341,920
 * entries) before it reached `server/` or `src/`, and every project-wide glob and grep walked those trees.
 */
import { globToRegExp } from '../lib/glob.ts';
import { decodeText } from '../lib/text.ts';
import { joinRelative } from '../policy/paths.ts';
import type { FsEntryKind } from '../protocol/tools.ts';
import type { HostFileSystem } from './types.ts';

interface IgnoreRule {
  /** The directory whose .gitignore holds it (`.` for the root). */
  readonly base: string;
  readonly regex: RegExp;
  readonly negate: boolean;
  readonly dirOnly: boolean;
  /** Matched against the path from `base`; otherwise against the name at any depth. */
  readonly anchored: boolean;
}

export function parseGitignore(text: string, base: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/(?<!\\)\s+$/, '');
    if (line === '' || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    if (negate) line = line.slice(1);
    line = line.replace(/^\\([#!])/, '$1');
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.includes('/');
    line = line.replace(/^\//, '');
    if (line === '') continue;
    rules.push({ base, regex: globToRegExp(line), negate, dirOnly, anchored });
  }
  return rules;
}

export class IgnoreStack {
  readonly #rules: readonly IgnoreRule[];

  constructor(rules: readonly IgnoreRule[] = []) {
    this.#rules = rules;
  }

  with(rules: readonly IgnoreRule[]): IgnoreStack {
    return rules.length === 0 ? this : new IgnoreStack([...this.#rules, ...rules]);
  }

  ignored(rel: string, isDir: boolean): boolean {
    let ignored = false;
    for (const rule of this.#rules) {
      if (rule.dirOnly && !isDir) continue;
      const fromBase =
        rule.base === '.' ? rel : rel.startsWith(`${rule.base}/`) ? rel.slice(rule.base.length + 1) : null;
      if (fromBase === null) continue;
      const subject = rule.anchored ? fromBase : fromBase.slice(fromBase.lastIndexOf('/') + 1);
      if (rule.regex.test(subject)) ignored = !rule.negate;
    }
    return ignored;
  }
}

export interface WalkOptions {
  readonly includeHidden: boolean;
  readonly respectGitignore: boolean;
  readonly signal: AbortSignal;
  /** Directories deep below `start` (1 = its own entries). Default unlimited. */
  readonly maxDepth?: number;
  /** Yield directories and symlinks too (listing); default files only. */
  readonly allKinds?: boolean;
  /** Enter folders below the start that are checkouts of their own (listing a folder); default not. */
  readonly enterCheckouts?: boolean;
}

export interface WalkEntry {
  readonly rel: string;
  readonly name: string;
  readonly kind: FsEntryKind;
  readonly depth: number;
}

/** Loads the .gitignore files from the root down to `dir` (so a walk starting below the root honours them). */
async function ignoresAbove(fs: HostFileSystem, dir: string): Promise<IgnoreStack> {
  // The exclude file first: a .gitignore rule wins over it, as in git.
  let stack = new IgnoreStack(await readIgnoreFile(fs, '.git/info/exclude', '.'));
  const parts = dir === '.' ? [] : dir.split('/');
  for (let i = 0; i < parts.length; i += 1) {
    const base = i === 0 ? '.' : parts.slice(0, i).join('/');
    stack = stack.with(await readIgnore(fs, base));
  }
  return stack;
}

function readIgnore(fs: HostFileSystem, dir: string): Promise<IgnoreRule[]> {
  return readIgnoreFile(fs, joinRelative(dir, '.gitignore'), dir);
}

async function readIgnoreFile(fs: HostFileSystem, file: string, dir: string): Promise<IgnoreRule[]> {
  const stat = await fs.lstat(file).catch(() => null);
  if (stat?.kind !== 'file') return [];
  const decoded = decodeText(await fs.readFile(file));
  return decoded.binary ? [] : parseGitignore(decoded.text, dir);
}

/** Whether the root is a checkout (then a folder below it holding `.git` is another one). */
async function rootIsCheckout(fs: HostFileSystem): Promise<boolean> {
  return (await fs.lstat('.git').catch(() => null)) !== null;
}

/**
 * Where a walk from `base` for paths under `dir` (relative to `base`, from `literalDirOf`) can start: `base/dir`
 * when the walk from `base` would enter it, null when it would not (a level that is `.git`, hidden and not asked
 * for, gitignored, a symlink, another checkout or not there), so starting deeper finds exactly what the full walk
 * would.
 */
export async function walkStart(
  fs: HostFileSystem,
  base: string,
  dir: string,
  options: Pick<WalkOptions, 'includeHidden' | 'respectGitignore'>,
): Promise<string | null> {
  let at = base;
  const names = dir === '' ? [] : dir.split('/');
  const checkouts = names.length > 0 && (await rootIsCheckout(fs));
  for (const name of names) {
    if (name === '.git' || (!options.includeHidden && name.startsWith('.'))) return null;
    const next = joinRelative(at, name);
    if (options.respectGitignore && (await ignoresAbove(fs, next)).ignored(next, true)) return null;
    const stat = await fs.lstat(next).catch(() => null);
    if (stat?.kind !== 'dir') return null;
    if (checkouts && (await fs.lstat(joinRelative(next, '.git')).catch(() => null)) !== null) return null;
    at = next;
  }
  return at;
}

/** Depth-first, directories before files, each level sorted by name. */
export async function* walk(fs: HostFileSystem, start: string, options: WalkOptions): AsyncGenerator<WalkEntry> {
  const initial = options.respectGitignore ? await ignoresAbove(fs, start) : new IgnoreStack();
  const stopAtCheckouts = options.enterCheckouts !== true && (await rootIsCheckout(fs));
  yield* walkDir(fs, start, 1, initial, { ...options, enterCheckouts: !stopAtCheckouts });
}

async function* walkDir(
  fs: HostFileSystem,
  dir: string,
  depth: number,
  inherited: IgnoreStack,
  options: WalkOptions,
): AsyncGenerator<WalkEntry> {
  if (options.signal.aborted) return;
  const ignores = options.respectGitignore ? inherited.with(await readIgnore(fs, dir)) : inherited;
  const entries = (await fs.readDir(dir)).sort((a, b) => {
    if ((a.kind === 'dir') !== (b.kind === 'dir')) return a.kind === 'dir' ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  // Another checkout below the start: its files are not this project's.
  if (depth > 1 && options.enterCheckouts !== true && entries.some((entry) => entry.name === '.git')) return;
  for (const entry of entries) {
    if (entry.name === '.git') continue;
    if (!options.includeHidden && entry.name.startsWith('.')) continue;
    const rel = joinRelative(dir, entry.name);
    if (options.respectGitignore && ignores.ignored(rel, entry.kind === 'dir')) continue;
    if (entry.kind === 'dir') {
      if (options.allKinds === true) yield { rel, name: entry.name, kind: entry.kind, depth };
      if (options.maxDepth === undefined || depth < options.maxDepth) {
        yield* walkDir(fs, rel, depth + 1, ignores, options);
      }
      continue;
    }
    if (entry.kind === 'file' || options.allKinds === true) yield { rel, name: entry.name, kind: entry.kind, depth };
  }
}
