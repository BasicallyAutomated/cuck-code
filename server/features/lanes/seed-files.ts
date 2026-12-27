/**
 * A lane is a fresh checkout, so it lacks what the project keeps out of git and still needs to run: an `.env`, a
 * generated client. The project's setting `laneSeedFiles` (globs over the project's paths, default `.env*`) lists
 * what to lend. Only what git ignores in the project's folder is lent, so a tracked file is never replaced and
 * nothing lent is ever a change: each is a symlink to the project's copy, and where the lane's own git would not
 * ignore the link (a folder pattern such as `gen/` does not match a link), the repository's exclude file gets its path.
 * Idempotent: a path already in the lane is left alone, so it runs again at each sync.
 */
import { readFileSync, statSync } from 'node:fs';
import { appendFile, mkdir, readFile, realpath, symlink, lstat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathGlobMatcher } from '../../../packages/tool-host/src/lib/glob.ts';
import type { GitRunner } from '../git/runner.ts';

/** The most paths lent to one lane. */
const MAX_SEEDED = 200;
const NEVER = new Set(['.git', 'node_modules']);
const linkKind = process.platform === 'win32' ? 'junction' : 'dir';

/** What a project lends its lanes when it has not chosen: its env files (only ever ones git ignores). */
export const DEFAULT_LANE_SEED_FILES: readonly string[] = ['.env*'];

/** What each lane was lent (so its note can say), by lane id; also kept in the lane's own git folder, so it outlives a restart. */
const lent = new Map<string, readonly string[]>();
const MANIFEST = 'cuck-lent-files';

/** The lane's own git folder (a worktree's `.git` is a file naming it), or null. */
function gitFolderOf(tree: string): string | null {
  const dotGit = path.join(tree, '.git');
  try {
    if (statSync(dotGit).isDirectory()) return dotGit;
    const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1];
    return named === undefined ? null : path.resolve(tree, named.trim());
  } catch {
    return null;
  }
}

/** The project paths lent to the lane: what this run recorded, else what its git folder kept (after a restart). */
export function lentFilesOf(laneId: string, tree?: string): readonly string[] {
  const known = lent.get(laneId);
  if (known !== undefined) return known;
  const folder = tree === undefined ? null : gitFolderOf(tree);
  if (folder === null) return [];
  try {
    const kept: unknown = JSON.parse(readFileSync(path.join(folder, MANIFEST), 'utf8'));
    return Array.isArray(kept) ? kept.filter((each): each is string => typeof each === 'string') : [];
  } catch {
    return [];
  }
}

/** Forgets a lane's record (it ended). */
export const forgetLentFiles = (laneId: string): void => {
  lent.delete(laneId);
};

/** The one-line note of what a lane was lent (null: nothing). */
export function lentFilesNote(laneId: string, tree?: string): string | null {
  const files = lentFilesOf(laneId, tree);
  if (files.length === 0) return null;
  const shown = files.slice(0, 12).join(', ');
  return `Files git ignores were lent to your worktree as links to the project's own copies (${shown}${files.length > 12 ? `, and ${String(files.length - 12)} more` : ''}): they are the project's, never part of your commits; editing one edits the project's copy.`;
}

const safe = (rel: string): boolean =>
  rel !== '' &&
  !path.isAbsolute(rel) &&
  rel.split('/').every((part) => part !== '..' && part !== '.' && part !== '' && !NEVER.has(part));

function matcherOf(patterns: readonly string[]): (rel: string) => boolean {
  const matchers = patterns
    .map((pattern) =>
      pattern
        .trim()
        .replace(/^\.?\/+/, '')
        .replace(/\/+$/, ''),
    )
    .filter((pattern) => pattern !== '' && !pattern.split('/').includes('..'))
    .map((pattern) => ({ test: pathGlobMatcher(pattern), anywhere: !pattern.includes('/') }));
  return (rel) => matchers.some((m) => m.test(rel) || (m.anywhere && m.test(rel.slice(rel.lastIndexOf('/') + 1))));
}

/** The paths git ignores in `source` (a wholly ignored folder as one path), relative with `/`. */
async function ignoredPaths(runner: GitRunner, source: string): Promise<readonly string[]> {
  const run = await runner.run(source, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
  ]);
  if (run.code !== 0) return [];
  return run.stdout
    .split('\0')
    .filter((entry) => entry !== '')
    .map((entry) => entry.replace(/\/+$/, ''));
}

/**
 * Lends the ignored paths of `source` that `patterns` name to the tree `dir`; answers every listed path the lane has
 * from it (new or earlier). Never throws for one path.
 */
export async function seedIgnoredFiles(
  runner: GitRunner,
  source: string,
  dir: string,
  patterns: readonly string[],
): Promise<readonly string[]> {
  if (patterns.length === 0 || path.resolve(source) === path.resolve(dir)) return [];
  const wanted = matcherOf(patterns);
  const have: string[] = [];
  const toHide: string[] = [];
  for (const rel of (await ignoredPaths(runner, source)).filter((p) => safe(p) && wanted(p)).slice(0, MAX_SEEDED)) {
    const target = path.join(dir, ...rel.split('/'));
    try {
      const from = await realpath(path.join(source, ...rel.split('/')));
      const there = await lstat(target).catch(() => null);
      if (there === null) {
        await mkdir(path.dirname(target), { recursive: true });
        await symlink(from, target, (await lstat(from)).isDirectory() ? linkKind : 'file');
      } else if (!there.isSymbolicLink()) continue;
      have.push(rel);
      if ((await runner.run(dir, ['check-ignore', '-q', '--', rel])).code !== 0) toHide.push(rel);
    } catch {
      // One that cannot be lent is left out; the lane goes on without it.
    }
  }
  if (toHide.length > 0) await excludeLinks(runner, dir, toHide);
  return have;
}

/** Adds `paths` (anchored) to the repository's exclude file, so a lent link is never untracked work. */
async function excludeLinks(runner: GitRunner, dir: string, paths: readonly string[]): Promise<void> {
  const where = await runner.run(dir, ['rev-parse', '--git-path', 'info/exclude']);
  if (where.code !== 0) return;
  const file = path.resolve(dir, where.stdout.trim());
  const current = await readFile(file, 'utf8').catch(() => '');
  const known = new Set(current.split('\n'));
  const add = paths.map((rel) => `/${rel}`).filter((line) => !known.has(line));
  if (add.length === 0) return;
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, `${current === '' || current.endsWith('\n') ? '' : '\n'}${add.join('\n')}\n`);
}

/** Lends for `laneId` and remembers what it has. */
export async function seedLane(
  runner: GitRunner,
  source: string,
  dir: string,
  patterns: readonly string[],
  laneId: string,
): Promise<readonly string[]> {
  const files = await seedIgnoredFiles(runner, source, dir, patterns).catch(() => [] as readonly string[]);
  lent.set(laneId, files);
  const where = await runner.run(dir, ['rev-parse', '--git-dir']).catch(() => null);
  if (where !== null && where.code === 0)
    await writeFile(path.join(path.resolve(dir, where.stdout.trim()), MANIFEST), JSON.stringify(files)).catch(
      () => undefined,
    );
  return files;
}
