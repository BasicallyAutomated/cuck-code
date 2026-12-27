/**
 * A zip import that carries its repository's history (D14; the Claude Code transfer's folder import,
 * packages/cli/src/transfer/project.ts): beside the files of the last commit, a git bundle at IMPORT_GIT_BUNDLE holding
 * every local branch and tag (or HEAD's tree as one commit) and the uncommitted work on its own branch. Here, after the
 * safe unzip, the bundle becomes the work folder's `.git`, so the staging copies it whole and the canonical
 * repository has the real history with its branch at the real HEAD (`history: kept`); the bundle file itself never
 * lands in the project.
 *
 * Git runs on the hub with nothing of the person's: a fresh `git init --template=` (no hooks, no config from the
 * bundle), the system and global configuration off, hooks off, no prompt. A bundle git refuses is `unsafe_archive`;
 * a zip that holds a `.git` of its own as well keeps that and drops the bundle (one history, never two merged).
 */
import { execFile } from 'node:child_process';
import { chmod, lstat, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { ImportRefusal } from './refusal.ts';

const run = promisify(execFile);

/** Where the bundle sits in the zip (a folder no project has; removed before staging). */
export const IMPORT_GIT_BUNDLE = '.cuck-import/repo.bundle';
const BUNDLE_DIR = IMPORT_GIT_BUNDLE.split('/')[0] ?? '.cuck-import';
/** Branch names a HEAD is matched to first. */
const PREFERRED = ['refs/heads/main', 'refs/heads/master'];
const SIDE_BRANCH = 'refs/heads/claude-transfer/';

async function git(cwd: string, args: readonly string[], signal: AbortSignal): Promise<string> {
  const { stdout } = await run('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', ...args], {
    cwd,
    signal,
    timeout: 15 * 60_000,
    maxBuffer: 64 * 1024 * 1024,
    env: {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      HOME: cwd,
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_LFS_SKIP_SMUDGE: '1',
    },
  });
  return stdout;
}

/** The bundle's refs (`git bundle list-heads`): name → commit. */
export function bundleHeads(listing: string): Map<string, string> {
  const heads = new Map<string, string>();
  for (const line of listing.split('\n')) {
    const match = /^([0-9a-f]{40}(?:[0-9a-f]{24})?) (\S.*)$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) heads.set(match[2], match[1]);
  }
  return heads;
}

/** The branch HEAD names: one at HEAD's commit (`main`, `master`, then any but the transfer's side branches). */
export function headBranch(heads: ReadonlyMap<string, string>): string | null {
  const head = heads.get('HEAD');
  const branches = [...heads].filter(([name]) => name.startsWith('refs/heads/'));
  if (head === undefined) return branches.find(([name]) => PREFERRED.includes(name))?.[0] ?? branches[0]?.[0] ?? null;
  const at = branches.filter(([, commit]) => commit === head).map(([name]) => name);
  return PREFERRED.find((name) => at.includes(name)) ?? at.find((name) => !name.startsWith(SIDE_BRANCH)) ?? null;
}

const exists = async (target: string): Promise<boolean> => (await lstat(target).catch(() => null)) !== null;

/** `git ls-files --stage -z` records: path → executable (100755) or plain (100644); links and submodules left out. */
export function stagedModes(listing: string): Map<string, boolean> {
  const modes = new Map<string, boolean>();
  for (const record of listing.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const mode = record.slice(0, record.indexOf(' '));
    if (mode === '100755' || mode === '100644') modes.set(record.slice(tab + 1), mode === '100755');
  }
  return modes;
}

/**
 * The unzipped files are HEAD's content but not always its modes (a zip that records none, the 0600 the unzip writes):
 * each regular file gets the owner's execute bit exactly when HEAD's index says 100755, so the tree is clean.
 */
async function matchExecutableBits(src: string, listing: string): Promise<void> {
  for (const [relative, executable] of stagedModes(listing)) {
    const file = path.join(src, ...relative.split('/'));
    const info = await lstat(file).catch(() => null);
    if (!info?.isFile()) continue;
    const has = (info.mode & 0o100) !== 0;
    if (has !== executable) await chmod(file, executable ? (info.mode & 0o777) | 0o100 : info.mode & 0o666);
  }
}

/**
 * Turns the bundle in `src` (an unzipped work folder) into its `.git`; answers whether it did. The files beside it are
 * the last commit's: the index is set to HEAD and nothing is checked out over them (only their execute bits follow
 * HEAD's modes).
 */
export async function unpackGitBundle(src: string, signal: AbortSignal): Promise<boolean> {
  const bundle = path.join(src, ...IMPORT_GIT_BUNDLE.split('/'));
  if (!(await exists(bundle))) return false;
  try {
    if (await exists(path.join(src, '.git'))) return false;
    let heads: Map<string, string>;
    try {
      heads = bundleHeads(await git(src, ['bundle', 'list-heads', bundle], signal));
    } catch {
      throw new ImportRefusal('unsafe_archive', 'The archive’s git history could not be read.');
    }
    await git(src, ['init', '--quiet', '--template=', src], signal);
    try {
      await git(
        src,
        [
          'fetch',
          '--quiet',
          '--update-head-ok',
          '--no-auto-gc',
          bundle,
          '+refs/heads/*:refs/heads/*',
          '+refs/tags/*:refs/tags/*',
        ],
        signal,
      );
    } catch {
      await rm(path.join(src, '.git'), { recursive: true, force: true });
      throw new ImportRefusal('unsafe_archive', 'The archive’s git history could not be read.');
    }
    let branch = headBranch(heads);
    const head = heads.get('HEAD');
    if (branch === null && head !== undefined) {
      branch = heads.has('refs/heads/main') ? 'refs/heads/claude-transfer/head' : 'refs/heads/main';
      await git(src, ['update-ref', branch, head], signal);
    }
    if (branch === null) {
      await rm(path.join(src, '.git'), { recursive: true, force: true });
      throw new ImportRefusal('unsafe_archive', 'The archive’s git history names no branch.');
    }
    await git(src, ['symbolic-ref', 'HEAD', branch], signal);
    await git(src, ['reset', '--quiet'], signal);
    await matchExecutableBits(src, await git(src, ['ls-files', '--stage', '-z'], signal));
    return true;
  } finally {
    await rm(path.join(src, BUNDLE_DIR), { recursive: true, force: true });
  }
}
