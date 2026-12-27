/**
 * `CuckGitService.deleteBranch` (A5.9) on a real repository: it deletes a branch whose tree is gone, keeps one still
 * checked out, refuses a protected branch, keeps one that moved since it was read (`expected`), and answers
 * `deleted: false` for a branch that is already gone. No database: it runs in the server project for its owner's path.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localGitRunner } from './runner.ts';
import { CuckGitService } from './service.ts';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

describe('deleteBranch (A5.9)', () => {
  let dir: string;
  let service: CuckGitService;
  const branches = (): string[] => git(dir, 'branch', '--format=%(refname:short)').split('\n').filter(Boolean).sort();

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc111-delete-branch-')));
    git(dir, 'init', '-q', '-b', 'main');
    await writeFile(path.join(dir, 'README.md'), '# project\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'chore: start');
    service = new CuckGitService({
      runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: dir, ...IDENTITY } }),
      repoRoot: dir,
      worktreesDir: path.join(dir, 'worktrees'),
      person: null,
      runHooks: false,
    });
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('deletes a branch whose tree was removed, and only that branch', async () => {
    const tree = await service.addWorktree({
      branch: 'attempt/1',
      base: 'main',
      ledger: { kind: 'project', projectId: 'p' },
    });
    await service.addWorktree({ branch: 'attempt/2', base: 'main', ledger: { kind: 'project', projectId: 'p' } });
    await service.removeWorktree(tree.path, { force: true });
    await expect(service.deleteBranch('attempt/1')).resolves.toEqual({ deleted: true });
    expect(branches()).toEqual(['attempt/2', 'main']);
    // Gone already: nothing to do, and said so.
    await expect(service.deleteBranch('attempt/1')).resolves.toEqual({ deleted: false });
  });

  it('keeps a branch that is still checked out in a tree', async () => {
    await expect(service.deleteBranch('attempt/2')).rejects.toMatchObject({ code: 'conflict' });
    expect(branches()).toContain('attempt/2');
  });

  it('refuses a protected branch and a name that is not a branch', async () => {
    await expect(service.deleteBranch('main')).rejects.toMatchObject({ code: 'protected_branch' });
    await expect(service.deleteBranch('-D')).rejects.toMatchObject({ code: 'invalid_branch' });
    expect(branches()).toContain('main');
  });

  it('keeps a branch that moved since the caller read it', async () => {
    const base = git(dir, 'rev-parse', 'main');
    git(dir, 'branch', 'attempt/3', 'main');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: move main');
    git(dir, 'branch', '-f', 'attempt/3', 'main');
    await expect(service.deleteBranch('attempt/3', { expected: base })).rejects.toMatchObject({ code: 'stale' });
    expect(branches()).toContain('attempt/3');
    await expect(service.deleteBranch('attempt/3', { expected: git(dir, 'rev-parse', 'main') })).resolves.toEqual({
      deleted: true,
    });
  });
});
