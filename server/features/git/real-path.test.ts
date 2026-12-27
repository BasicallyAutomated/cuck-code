/**
 * Hub trees under a symlinked WORKTREES_ROOT (a larger disk linked in): git lists each tree by its REAL path, so the
 * tree must be made at, and compared by, real paths (./real-path.ts). Real repository, real git; the link points the
 * root at another folder the way a person's `~/trees -> /mnt/data/trees` would.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hubTreesDirOf } from '../lanes/workspace.ts';
import { hubLocationOf } from '../machines/trees/hub.ts';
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

describe('hub trees under a symlinked worktrees root', () => {
  let base: string;
  let repo: string;
  let linkedRoot: string;
  let service: CuckGitService;

  beforeAll(async () => {
    base = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-real-path-')));
    repo = path.join(base, 'projects', 'p1');
    await mkdir(repo, { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    await writeFile(path.join(repo, 'README.md'), '# project\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'chore: start');
    await mkdir(path.join(base, 'bigdisk', 'trees'), { recursive: true });
    linkedRoot = path.join(base, 'trees');
    await symlink(path.join(base, 'bigdisk', 'trees'), linkedRoot);
    service = new CuckGitService({
      runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: base, ...IDENTITY } }),
      repoRoot: repo,
      worktreesDir: hubTreesDirOf(linkedRoot, 'p1'),
      person: null,
      runHooks: false,
    });
  });
  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it('makes the tree where git lists it, and finds and removes it by either path', async () => {
    const tree = await service.addWorktree({
      branch: 'feat/x',
      base: 'main',
      ledger: { kind: 'project', projectId: 'p1' },
    });
    const listed = (await service.listWorktrees()).map((entry) => entry.path);
    expect(listed).toContain(tree.path);
    const place = { projectId: 'p1', repoRoot: repo, worktreesRoot: linkedRoot, dataFolder: '.cuck' };
    expect(hubLocationOf(place, tree.path)).toBe('hub');
    expect(hubLocationOf(place, path.join(linkedRoot, 'p1', 'feat_x'))).toBe('hub');
    // The path through the link names the same tree.
    await service.removeWorktree(path.join(linkedRoot, 'p1', 'feat_x'), { force: true });
    expect(existsSync(path.join(base, 'bigdisk', 'trees', 'p1', 'feat_x'))).toBe(false);
  });
});
