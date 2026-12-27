/**
 * Staging (A2d.1, A2d.2): walk a source folder (an unpacked zip, a clone, uploaded folder files, an allowlisted server
 * path), decide what lands, then copy it into the project's folder under the storage root.
 *
 *  - The walk reads each folder's `.gitignore` before its entries and never descends into an ignored folder; the
 *    default list (./ignore.ts) applies everywhere, and so do the repository's own excludes (`.git/info/exclude` and
 *    the file `core.excludesFile` names in `.git/config`), the way git reads them. `.git` is copied whole (an existing
 *    repository keeps its history).
 *  - A subfolder holding a `.git` file or folder is another checkout (a linked worktree, a nested repository or a
 *    submodule): it is left out whole (counted in `ignored`), never copied as part of this project.
 *  - Symbolic links and special files are never followed nor copied (counted in `skippedLinks`); every file is opened
 *    with O_NOFOLLOW at copy time too, so a file swapped for a link after the walk is refused, not followed.
 *  - The plan is counted against the import's budget (files, bytes) before anything is written; the caller counts it
 *    against the scope's storage limit (A1.5) with the same totals.
 *  - Copying is idempotent: a file is (re)written whole at its relative path, so a resumed import overwrites what an
 *    interrupted one left and never duplicates a file.
 */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { IgnoreMatcher } from './ignore.ts';
import { ImportRefusal } from './refusal.ts';

export interface PlannedFile {
  readonly relative: string;
  readonly bytes: number;
}

export interface StagePlan {
  readonly files: readonly PlannedFile[];
  readonly bytes: number;
  /** Files and folders left out by `.gitignore` or the default list. */
  readonly ignored: number;
  readonly skippedLinks: number;
  readonly hasGit: boolean;
  /** The walk stopped at `truncateAt` files (only when asked: an import past its budget is refused instead). */
  readonly truncated: boolean;
}

export interface StageBudget {
  readonly maxFiles: number;
  readonly maxBytes: number;
}

const EXCLUDE_MAX_BYTES = 256 * 1024;

const readSmall = async (absolute: string): Promise<string> => {
  const stat = await lstat(absolute).catch(() => null);
  if (stat?.isFile() !== true) return '';
  return (await readFile(absolute, 'utf8').catch(() => '')).slice(0, EXCLUDE_MAX_BYTES);
};

/** `core.excludesFile` from a git config text (the last one wins, as git reads it), or null. */
export function excludesFileOf(configText: string): string | null {
  let section = '';
  let found: string | null = null;
  for (const raw of configText.split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim();
    const header = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"[^"]*")?\s*\]$/.exec(line);
    if (header !== null) {
      section = (header[1] ?? '').toLowerCase();
      continue;
    }
    const field = /^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*)$/.exec(line);
    if (section === 'core' && field?.[1]?.toLowerCase() === 'excludesfile') {
      found = (field[2] ?? '').replace(/^"(.*)"$/, '$1').trim();
    }
  }
  return found === '' ? null : found;
}

/**
 * The repository's own exclude rules at `root` (empty when it is no repository): `.git/info/exclude`, then the file
 * `core.excludesFile` names in `.git/config` (`~/` is the home folder; a relative path is from the repo's root).
 * Both apply from the root, like a root `.gitignore`.
 */
export async function gitExcludeText(root: string, home = process.env['HOME'] ?? ''): Promise<string> {
  const git = path.join(root, '.git');
  const stat = await lstat(git).catch(() => null);
  if (stat?.isDirectory() !== true) return '';
  const parts = [await readSmall(path.join(git, 'info', 'exclude'))];
  const named = excludesFileOf(await readSmall(path.join(git, 'config')));
  if (named !== null) {
    const file = named.startsWith('~/')
      ? path.join(home, named.slice(2))
      : path.isAbsolute(named)
        ? named
        : path.join(root, named);
    if (home !== '' || !named.startsWith('~/')) parts.push(await readSmall(file));
  }
  return parts.filter((text) => text !== '').join('\n');
}

const runGit = promisify(execFile);

/** What git tracks in `root`'s own repository: the files, and every folder that holds one. */
export interface TrackedPaths {
  readonly files: ReadonlySet<string>;
  readonly folders: ReadonlySet<string>;
}

/**
 * The files `root`'s `.git` tracks (its index), or null when it has none or git cannot read it. Ignore rules never apply
 * to a tracked file (git's own rule), so the walk keeps them: dropping one leaves a canonical tree whose first
 * `commit -a` deletes it. Git runs with nothing of the machine's: system and global configuration off, no fsmonitor.
 */
export async function trackedPaths(root: string): Promise<TrackedPaths | null> {
  const dotGit = await lstat(path.join(root, '.git')).catch(() => null);
  if (dotGit?.isDirectory() !== true) return null;
  try {
    const { stdout } = await runGit(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'safe.directory=*', 'ls-files', '-z'],
      {
        cwd: root,
        maxBuffer: 256 * 1024 * 1024,
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'] ?? '/usr/bin:/bin',
          HOME: root,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_TERMINAL_PROMPT: '0',
        },
      },
    );
    const files = new Set(stdout.split('\0').filter((name) => name !== ''));
    const folders = new Set<string>();
    for (const file of files) {
      for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) {
        const folder = file.slice(0, at);
        if (folders.has(folder)) break;
        folders.add(folder);
      }
    }
    return { files, folders };
  } catch {
    return null;
  }
}

/**
 * Walks `root` (a real folder) and plans what lands. Throws `over_budget` past the budget, unless `truncateAt` is
 * given: the walk then stops at that many files and says so (`truncated`), for a reader that only needs the list.
 */
export async function planTree(
  root: string,
  budget: StageBudget,
  useDefaults = true,
  truncateAt?: number,
): Promise<StagePlan> {
  const files: PlannedFile[] = [];
  let bytes = 0;
  let ignored = 0;
  let skippedLinks = 0;
  let hasGit = false;
  let truncated = false;
  const excludes = await gitExcludeText(root);
  const tracked = await trackedPaths(root);
  const first = excludes === '' ? new IgnoreMatcher(useDefaults) : new IgnoreMatcher(useDefaults).with(excludes, '');
  const queue: { readonly dir: string; readonly matcher: IgnoreMatcher }[] = [{ dir: '', matcher: first }];
  while (queue.length > 0 && !truncated) {
    const { dir, matcher: parent } = queue.shift() ?? { dir: '', matcher: first };
    const absolute = path.join(root, dir);
    const entries = await readdir(absolute, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // Another checkout (a linked worktree's `.git` file, a nested repository's folder): not this project's files.
    if (dir !== '' && !dir.startsWith('.git/') && dir !== '.git' && entries.some((entry) => entry.name === '.git')) {
      ignored++;
      continue;
    }
    let matcher = parent;
    const insideGit = dir === '.git' || dir.startsWith('.git/');
    if (!insideGit && entries.some((entry) => entry.name === '.gitignore' && entry.isFile())) {
      const text = await readFile(path.join(absolute, '.gitignore'), 'utf8').catch(() => '');
      matcher = matcher.with(text.slice(0, 256 * 1024), dir);
    }
    for (const entry of entries) {
      const relative = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) {
        skippedLinks++;
        continue;
      }
      if (relative === '.git' && entry.isDirectory()) hasGit = true;
      const keptByGit = entry.isDirectory()
        ? tracked?.folders.has(relative) === true
        : tracked?.files.has(relative) === true;
      if (!keptByGit && matcher.ignores(relative, entry.isDirectory())) {
        ignored++;
        continue;
      }
      if (entry.isDirectory()) {
        queue.push({ dir: relative, matcher });
        continue;
      }
      if (truncateAt !== undefined && files.length >= truncateAt) {
        truncated = true;
        break;
      }
      const size = (await lstat(path.join(root, relative))).size;
      files.push({ relative, bytes: size });
      bytes += size;
      if (files.length > budget.maxFiles) {
        throw new ImportRefusal(
          'over_budget',
          `The project has more than ${String(budget.maxFiles)} files to import (after the ignore lists).`,
        );
      }
      if (bytes > budget.maxBytes) {
        throw new ImportRefusal(
          'over_budget',
          `The project is larger than ${String(budget.maxBytes)} bytes to import (after the ignore lists).`,
        );
      }
    }
  }
  return { files, bytes, ignored, skippedLinks, hasGit, truncated };
}

const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW;
const COPY_CHUNK = 1024 * 1024;
const WRITE_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW;

/** Copies one file without following a link at either end. */
export async function copyFileSafe(from: string, to: string): Promise<number> {
  await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
  const input = await open(from, READ_FLAGS).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new ImportRefusal('source_refused', 'A file changed into a link while it was being imported.');
    }
    throw error;
  });
  try {
    const stat = await input.stat();
    if (!stat.isFile()) throw new ImportRefusal('source_refused', 'A file changed while it was being imported.');
    const output = await open(to, WRITE_FLAGS, (stat.mode & 0o100) !== 0 ? 0o700 : 0o600);
    let copied = 0;
    try {
      const buffer = Buffer.allocUnsafe(COPY_CHUNK);
      for (;;) {
        const { bytesRead } = await input.read(buffer, 0, COPY_CHUNK, null);
        if (bytesRead === 0) break;
        let offset = 0;
        while (offset < bytesRead) {
          const { bytesWritten } = await output.write(buffer, offset, bytesRead - offset);
          offset += bytesWritten;
        }
        copied += bytesRead;
      }
    } finally {
      await output.close();
    }
    return copied;
  } finally {
    await input.close();
  }
}

/**
 * Copies the plan from `root` into `destination` (the project's real folder). `onProgress` gets the running totals
 * (throttled by the caller); `signal` stops between files.
 */
export async function copyPlan(
  root: string,
  destination: string,
  plan: StagePlan,
  onProgress: (files: number, bytes: number) => Promise<void> | void,
  signal?: AbortSignal,
): Promise<{ readonly files: number; readonly bytes: number }> {
  let files = 0;
  let bytes = 0;
  for (const file of plan.files) {
    signal?.throwIfAborted();
    bytes += await copyFileSafe(path.join(root, file.relative), path.join(destination, file.relative));
    files++;
    await onProgress(files, bytes);
  }
  return { files, bytes };
}
