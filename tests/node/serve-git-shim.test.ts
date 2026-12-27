/**
 * The serve image's git (docker/serve/git-shim.sh, installed as /usr/local/bin/git): on a projects root that shows
 * every file as another owner (an NFS export that squashes all access to one account), git's ownership check refuses
 * every repository, so New project, checkpoints, lanes and an agent's `git status` all fail. The shim trusts the
 * repositories under that root and nothing else, and leaves git unchanged where the root is this user's own.
 *
 * Git is made to see every repository as another owner's with its own test switch (GIT_TEST_ASSUME_DIFFERENT_OWNER),
 * and the root is `/tmp`, which belongs to root on every Linux host; `/var/tmp` (also root's, not under `/tmp`) is
 * outside it.
 *
 * The roots are a list (devices D2): the engine's working trees live under a worktrees root on a local disk (this
 * user's own), each a `git worktree add` of a canonical repository on the share, whose git directory is another
 * account's. Such a tree is trusted when it is inside a listed root and a listed root is another account's.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SHIM = path.join(ROOT, 'docker/serve/git-shim.sh');

const usable =
  process.platform === 'linux' &&
  process.getuid?.() !== 0 &&
  existsSync('/tmp') &&
  existsSync('/var/tmp') &&
  statSync('/tmp').uid !== process.getuid?.() &&
  statSync('/var/tmp').uid !== process.getuid?.();

const realGit = usable ? execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim() : '';

interface Ran {
  readonly status: number | null;
  readonly out: string;
}

function run(command: string, args: readonly string[], cwd: string, env: Record<string, string> = {}): Ran {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TEST_ASSUME_DIFFERENT_OWNER: '1',
      SERVE_GIT_REAL: realGit,
      SERVE_GIT_TRUSTED_ROOT: '/tmp',
      ...env,
    },
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const shim = (args: readonly string[], cwd: string, env?: Record<string, string>) =>
  run('bash', [SHIM, ...args], cwd, env);
const plainGit = (args: readonly string[], cwd: string) => run(realGit, args, cwd);

/** A repository with one commit, made as this user (no ownership check applies to `init` in a new folder). */
function repoIn(parent: string): string {
  const dir = path.join(parent, 'repo');
  mkdirSync(dir);
  const env = { GIT_TEST_ASSUME_DIFFERENT_OWNER: '0' };
  for (const args of [
    ['init', '-q'],
    ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'one'],
  ])
    expect(run(realGit, args, dir, env).status).toBe(0);
  return dir;
}

describe.skipIf(!usable)('the serve image git trusts a foreign-owned projects root, and only it', () => {
  let inside = '';
  let outside = '';
  let insideRepo = '';
  let outsideRepo = '';

  beforeAll(() => {
    inside = mkdtempSync('/tmp/serve-git-shim-');
    outside = mkdtempSync('/var/tmp/serve-git-shim-');
    insideRepo = repoIn(inside);
    outsideRepo = repoIn(outside);
  });
  afterAll(() => {
    rmSync(inside, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it('plain git refuses a repository it sees as another owner’s (the negative control)', () => {
    const ran = plainGit(['status', '--short'], insideRepo);
    expect(ran.status).not.toBe(0);
    expect(ran.out).toMatch(/dubious ownership/);
  });

  it('runs git in a repository under the root, from inside it and through -C', () => {
    expect(shim(['status', '--short'], insideRepo)).toEqual({ status: 0, out: '' });
    expect(shim(['-c', 'core.pager=cat', '-C', inside, '-C', 'repo', 'log', '--format=%s'], outside)).toEqual({
      status: 0,
      out: 'one\n',
    });
  });

  it('trusts nothing outside the root, whether by working directory or by -C', () => {
    expect(shim(['status'], outsideRepo).out).toMatch(/dubious ownership/);
    expect(shim(['-C', outsideRepo, 'status'], insideRepo).out).toMatch(/dubious ownership/);
    expect(shim(['-C', path.relative(insideRepo, outsideRepo), 'status'], insideRepo).out).toMatch(/dubious ownership/);
  });

  it('leaves git unchanged when the root is this user’s own (local disk)', () => {
    const ran = shim(['status'], outsideRepo, { SERVE_GIT_TRUSTED_ROOT: outside });
    expect(ran.out).toMatch(/dubious ownership/);
  });

  it('trusts a working tree in a listed worktrees root on local disk, whose git directory is in the share', () => {
    const trees = mkdtempSync(path.join(outside, 'worktrees-'));
    const tree = path.join(trees, 'feat_x');
    expect(
      run(realGit, ['worktree', 'add', '-q', '-b', 'feat/x', tree], insideRepo, {
        GIT_TEST_ASSUME_DIFFERENT_OWNER: '0',
      }).status,
    ).toBe(0);
    const list = { SERVE_GIT_TRUSTED_ROOTS: `/tmp:${trees}`, SERVE_GIT_TRUSTED_ROOT: '' };
    // Plain git, and the old single root alone, refuse it (the negative controls).
    expect(plainGit(['status', '--short'], tree).out).toMatch(/dubious ownership/);
    expect(shim(['status', '--short'], tree).out).toMatch(/dubious ownership/);
    expect(shim(['status', '--short'], tree, list)).toEqual({ status: 0, out: '' });
    expect(shim(['-C', tree, 'branch', '--show-current'], outside, list)).toEqual({ status: 0, out: 'feat/x\n' });
    // The old variable still counts, beside the list.
    expect(
      shim(['status', '--short'], tree, { SERVE_GIT_TRUSTED_ROOTS: trees, SERVE_GIT_TRUSTED_ROOT: '/tmp' }),
    ).toEqual({
      status: 0,
      out: '',
    });
    // Not a listed root: refused, the list notwithstanding.
    expect(shim(['status'], outsideRepo, list).out).toMatch(/dubious ownership/);
    // Every listed root this user's own (local disk throughout): git unchanged.
    expect(
      shim(['status'], tree, { SERVE_GIT_TRUSTED_ROOTS: `${outside}:${trees}`, SERVE_GIT_TRUSTED_ROOT: '' }).out,
    ).toMatch(/dubious ownership/);
  });

  it('passes the arguments through untouched (exit codes and output are git’s own)', () => {
    expect(shim(['rev-parse', '--is-inside-work-tree'], insideRepo)).toEqual({ status: 0, out: 'true\n' });
    expect(shim(['no-such-command'], insideRepo).status).not.toBe(0);
  });
});
