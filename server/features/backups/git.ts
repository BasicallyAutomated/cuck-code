/**
 * The git a backup runs, on the hub host, over a project's folder in the storage root (the sample project's git runs
 * the same way: server/features/code/sample.ts). A project's own repository is untrusted: no system or global config,
 * no hooks, no fsmonitor, every directory allowed (the sandbox user owns the files, not the server's), and nothing a
 * repository's config can turn into a command is reached by `for-each-ref`, `bundle` or a clone from a file.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const GIT_ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C',
};
const SAFE = ['-c', 'safe.directory=*', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
const TIMEOUT_MS = 10 * 60_000;
const MAX_BUFFER = 64 * 1024 * 1024;

export class GitError extends Error {
  override readonly name = 'GitError';
}

export function git(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...SAFE, ...args],
      { cwd, env: GIT_ENV, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error === null) resolve(stdout);
        else reject(new GitError(`git ${args[0] ?? ''}: ${(stderr || error.message).trim().slice(0, 500)}`));
      },
    );
  });
}

/** Every ref of a repository, `refname → object id` (refs/cuck/* included; HEAD is not a ref here). */
export async function refsOf(gitDir: string): Promise<ReadonlyMap<string, string>> {
  const out = await git(gitDir, ['for-each-ref', '--format=%(objectname) %(refname)']);
  const refs = new Map<string, string>();
  for (const line of out.split('\n')) {
    const at = line.indexOf(' ');
    if (at > 0) refs.set(line.slice(at + 1), line.slice(0, at));
  }
  return refs;
}

/** Whether `dir` is a repository's work tree (its own `.git`, not a parent's). */
export async function isRepository(dir: string): Promise<boolean> {
  try {
    const top = (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
    return path.resolve(top) === path.resolve(dir);
  } catch {
    return false;
  }
}

/** Writes a bundle of every ref of `dir` to `file`, and checks it. Answers how many refs it holds. */
export async function createBundle(dir: string, file: string): Promise<number> {
  await git(dir, ['bundle', 'create', file, '--all']);
  await git(dir, ['bundle', 'verify', file]);
  const heads = await git(dir, ['bundle', 'list-heads', file]);
  return heads.split('\n').filter((line) => line.includes(' refs/')).length;
}

export interface RefDifference {
  readonly ref: string;
  readonly project: string | null;
  readonly bundle: string | null;
}

/**
 * Restores `bundle` into a scratch mirror clone (every ref, as `git clone --mirror` copies them) and compares its
 * refs with `dir`'s. Empty: the bundle reproduces every ref. Throws when the bundle cannot be cloned.
 */
export async function compareWithBundle(dir: string, bundle: string): Promise<readonly RefDifference[]> {
  const scratch = await mkdtemp(path.join(tmpdir(), 'cc-backup-check-'));
  try {
    const mirror = path.join(scratch, 'restored.git');
    await git(scratch, ['clone', '--quiet', '--mirror', bundle, mirror]);
    const [restored, current] = await Promise.all([refsOf(mirror), refsOf(dir)]);
    return diffRefs(current, restored);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export function diffRefs(
  project: ReadonlyMap<string, string>,
  bundle: ReadonlyMap<string, string>,
): readonly RefDifference[] {
  const differences: RefDifference[] = [];
  for (const ref of [...new Set([...project.keys(), ...bundle.keys()])].sort()) {
    const a = project.get(ref) ?? null;
    const b = bundle.get(ref) ?? null;
    if (a !== b) differences.push({ ref, project: a, bundle: b });
  }
  return differences;
}
