/**
 * Real git repositories for the git, lanes and test-run suites: a temp folder with a first commit on `main`, the
 * local runner, and the service over it. Every folder is removed by `cleanupRepos()` (call it in `afterEach`).
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { localGitRunner, type GitRunner } from '../../../server/features/git/runner.ts';
import { CuckGitService, type CuckGitServiceOptions } from '../../../server/features/git/service.ts';
import type { Person } from '../../../server/features/git/trailers.ts';

const made: string[] = [];

export const PERSON: Person = { name: 'Ada Person', email: 'ada@example.test' };

/** git with a fixed identity (for setting a fixture up; the service brings its own). */
export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      HOME: os.tmpdir(),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.test',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.test',
    },
  });
}

export interface TestRepo {
  /** The repository's own tree (on `main`). */
  readonly root: string;
  /** Where worktrees go. */
  readonly worktrees: string;
  readonly runner: GitRunner;
  service(options?: Partial<Omit<CuckGitServiceOptions, 'runner' | 'repoRoot' | 'worktreesDir'>>): CuckGitService;
}

export async function makeRepo(files: Readonly<Record<string, string>> = {}): Promise<TestRepo> {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-git-')));
  made.push(base);
  const root = path.join(base, 'repo');
  const worktrees = path.join(base, 'lanes');
  await mkdir(root);
  await mkdir(worktrees);
  const all = { 'README.md': '# fixture\n', 'src/a.ts': 'export const a = 1;\n', ...files };
  for (const [file, content] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  }
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'chore: first');
  const runner = localGitRunner({
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: '1' },
  });
  return {
    root,
    worktrees,
    runner,
    service: (options = {}) =>
      new CuckGitService({ runner, repoRoot: root, worktreesDir: worktrees, person: PERSON, ...options }),
  };
}

export async function cleanupRepos(): Promise<void> {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
}

export const LEDGER = { kind: 'project', projectId: 'p1' } as const;
