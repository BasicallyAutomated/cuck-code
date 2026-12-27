/**
 * Which Claude Code project folder belongs to a repository: `<claude home>/projects/<slug>`, the slug being the repo's
 * absolute path with every non-alphanumeric character as `-` (src/api/contract/claude-transfer.ts › claudeProjectSlug).
 * Tried in order: that slug, the older separators-only spelling, then both again for the path with its links resolved
 * (a repo opened through a symlink), and for a very long path the folder Claude Code shortened to a prefix plus a hash.
 */
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { claudeProjectSlug, claudeProjectSlugLegacy } from '../../../../src/api/contract/index.ts';
import { countMemory } from './collect-files.ts';
import { countTranscripts } from './collect-transcripts.ts';
import { entries, isFolder, jsonLine, linesForward, stringOf } from './read.ts';

/** Claude Code shortens a longer folder name to this many characters plus `-<hash>`. */
const MAX_SLUG = 200;

export interface ClaudeProjectFolder {
  readonly dir: string;
  readonly slug: string;
}

export function slugCandidates(projectPaths: readonly string[]): string[] {
  const out: string[] = [];
  for (const candidate of projectPaths)
    for (const slug of [claudeProjectSlug(candidate), claudeProjectSlugLegacy(candidate)])
      if (!out.includes(slug)) out.push(slug);
  return out;
}

/** The project's folder under `<claudeHome>/projects`, or null when Claude Code has none for it. */
export async function findClaudeProject(claudeHome: string, projectPath: string): Promise<ClaudeProjectFolder | null> {
  const projects = path.join(claudeHome, 'projects');
  const real = await realpath(projectPath).catch(() => projectPath);
  const slugs = slugCandidates(real === projectPath ? [projectPath] : [projectPath, real]);
  for (const slug of slugs) {
    const dir = path.join(projects, slug);
    if (await isFolder(dir)) return { dir, slug };
  }
  const long = slugs.filter((slug) => slug.length > MAX_SLUG).map((slug) => `${slug.slice(0, MAX_SLUG)}-`);
  if (long.length > 0) {
    const named = (await entries(projects)).folders.find((name) => long.some((prefix) => name.startsWith(prefix)));
    if (named !== undefined) return { dir: path.join(projects, named), slug: named };
  }
  return null;
}

/**
 * Another Claude Code folder for the same repository (2026-11-21): Claude Code keeps one folder per working
 * directory, so a run started in a subfolder (`plugins/tabletop`) or in a worktree (`git worktree list`, including
 * `.claude/worktrees/*`) has its own transcripts and memory.
 */
export interface SiblingFolder {
  readonly dir: string;
  readonly slug: string;
  readonly kind: 'subfolder' | 'worktree';
  /** The working folder (a subfolder of the repo, or the worktree's own path). */
  readonly path: string;
  /** A subfolder's repo-relative path (`plugins/tabletop`); null for a worktree. */
  readonly area: string | null;
  readonly transcripts: number;
  readonly memoryFiles: number;
}

const execFileAsync = promisify(execFile);

/** The repository's linked worktrees (`git worktree list --porcelain`), its own folder left out; empty off git. */
export async function gitWorktrees(repo: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], {
      timeout: 10_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const own = await realpath(repo).catch(() => repo);
    return stdout
      .split('\n')
      .filter((line) => line.startsWith('worktree '))
      .map((line) => line.slice('worktree '.length).trim())
      .filter((one) => one !== '' && one !== repo && one !== own);
  } catch {
    return [];
  }
}

/** The working folder a Claude Code folder's transcripts were written in (their first `cwd`), or null. */
async function transcriptCwd(dir: string): Promise<string | null> {
  for (const name of (await entries(dir)).files.filter((one) => one.endsWith('.jsonl')).slice(0, 5)) {
    let lines = 0;
    for await (const line of linesForward(path.join(dir, name))) {
      const cwd = stringOf(jsonLine(line)?.['cwd']);
      if (cwd !== null && path.isAbsolute(cwd)) return cwd;
      lines += 1;
      if (lines >= 50) break;
    }
  }
  return null;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'coverage', 'vendor']);

/** The repo's subfolders by Claude Code slug, down to `depth` levels (dependencies and output folders skipped). */
async function subfolderSlugs(repo: string, depth = 6, limit = 20_000): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const queue: { relative: string; level: number }[] = [{ relative: '', level: 0 }];
  while (queue.length > 0 && out.size < limit) {
    const { relative, level } = queue.shift() ?? { relative: '', level: 0 };
    if (level >= depth) continue;
    for (const name of (await entries(path.join(repo, relative))).folders) {
      if (SKIP_DIRS.has(name) || (relative === '.claude' && name === 'worktrees')) continue;
      const child = relative === '' ? name : `${relative}/${name}`;
      for (const slug of slugCandidates([path.join(repo, ...child.split('/'))])) out.set(slug, child);
      queue.push({ relative: child, level: level + 1 });
    }
  }
  return out;
}

const toPosix = (relative: string): string => relative.split(path.sep).join('/');

/**
 * The repo's other Claude Code folders: every `<claudeHome>/projects/<slug>` for one of its worktrees, or whose slug
 * starts with the repo's own plus `-` AND is shown to be inside the repo (its transcripts' working folder, or a real
 * subfolder with that slug; a `.claude/worktrees/` slug is a worktree). A folder that merely shares the prefix
 * (`/x/repo-old`) is never taken. Read only.
 */
export async function findSiblingFolders(
  claudeHome: string,
  projectPath: string,
  mainSlug: string,
  worktrees: readonly string[],
): Promise<SiblingFolder[]> {
  const projects = path.join(claudeHome, 'projects');
  const repo = await realpath(projectPath).catch(() => projectPath);
  const worktreeOf = new Map<string, string>();
  for (const worktree of worktrees) for (const slug of slugCandidates([worktree])) worktreeOf.set(slug, worktree);
  const prefixes = slugCandidates(repo === projectPath ? [projectPath] : [projectPath, repo]).map((slug) => `${slug}-`);
  let subfolders: Map<string, string> | null = null;
  const out: SiblingFolder[] = [];
  for (const slug of (await entries(projects)).folders) {
    if (slug === mainSlug) continue;
    const dir = path.join(projects, slug);
    let found: Pick<SiblingFolder, 'kind' | 'path' | 'area'> | null = null;
    const worktree = worktreeOf.get(slug);
    if (worktree !== undefined) found = { kind: 'worktree', path: worktree, area: null };
    else if (prefixes.some((prefix) => slug.startsWith(prefix))) {
      const cwd = await transcriptCwd(dir);
      if (cwd !== null) {
        // Against the repo as given and as resolved (a transcript names whichever path Claude Code was started in).
        const relative =
          [repo, projectPath]
            .map((root) => toPosix(path.relative(root, cwd)))
            .find((one) => one !== '' && !one.startsWith('..') && !path.isAbsolute(one)) ?? '';
        const inside = relative !== '';
        if (inside && (relative === '.claude/worktrees' || relative.startsWith('.claude/worktrees/')))
          found = { kind: 'worktree', path: cwd, area: null };
        else if (inside) found = { kind: 'subfolder', path: cwd, area: relative };
      } else if (prefixes.some((prefix) => slug.startsWith(`${prefix}-claude-worktrees-`))) {
        found = { kind: 'worktree', path: path.join(projectPath, '.claude', 'worktrees', '…'), area: null };
      } else {
        subfolders ??= await subfolderSlugs(repo);
        const relative = subfolders.get(slug);
        if (relative !== undefined) found = { kind: 'subfolder', path: path.join(repo, relative), area: relative };
      }
    }
    if (found === null) continue;
    out.push({
      ...found,
      dir,
      slug,
      transcripts: await countTranscripts(dir),
      memoryFiles: await countMemory(dir),
    });
  }
  return out.sort((a, b) => (a.slug < b.slug ? -1 : 1));
}
