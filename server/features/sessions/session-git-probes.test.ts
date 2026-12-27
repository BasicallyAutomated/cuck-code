/**
 * Accounts phase 5 (2026-12-01): the git
 * probes a session's start and end make on this machine (./session-start.ts' branch/status/log facts, ./session-end.ts ›
 * scratchLeft) never run a program the repository's config names when someone who is not an admin may change the
 * project (`neutral`, ../git/runner.ts › probeGitEnv). A repository planted with a `core.fsmonitor` that leaves a mark:
 *
 *  - neutral (a project a non-admin may change): `git status` runs, answers, and nothing planted runs;
 *  - not neutral (only admins may change it): today's behaviour, the planted program runs (the control).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { probeGitEnv } from '../git/runner.ts';
import { scratchLeft } from './session-end.ts';

const suite = process.platform === 'linux' ? describe : describe.skip;
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd: dir,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'a',
      GIT_AUTHOR_EMAIL: 'a@b',
      GIT_COMMITTER_NAME: 'a',
      GIT_COMMITTER_EMAIL: 'a@b',
    },
  }).toString();

suite('a session’s git probes never run a planted program in a non-admin’s project (accounts phase 5)', () => {
  let dir: string;
  let mark: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cc-probe-'));
    mark = path.join(dir, '..', `${path.basename(dir)}-fsmonitor-ran`);
    git(dir, 'init', '-q', '--initial-branch=main');
    await writeFile(path.join(dir, 'a.txt'), 'hi\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'base');
    git(dir, 'config', 'core.fsmonitor', `touch '${mark}'; false`);
    await writeFile(path.join(dir, 'scratch.txt'), 'left behind\n');
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(mark, { force: true });
  });

  it('scratchLeft in a project a non-admin may change answers the untracked file and runs nothing planted', async () => {
    await rm(mark, { force: true });
    expect(await scratchLeft(dir, ['scratch.txt', 'a.txt'], true)).toEqual(['scratch.txt']);
    expect(existsSync(mark)).toBe(false);
  });

  it('the start facts’ probe environment keeps the planted fsmonitor off', async () => {
    await rm(mark, { force: true });
    const env = await probeGitEnv(dir, true);
    expect(env).not.toBeNull();
    const status = execFileSync('git', ['-C', dir, 'status', '--porcelain'], { env: env ?? {} }).toString();
    expect(status).toContain('scratch.txt');
    expect(existsSync(mark)).toBe(false);
  });

  it('only admins may change it: today’s behaviour, the planted program runs (control)', async () => {
    await rm(mark, { force: true });
    expect(await scratchLeft(dir, ['scratch.txt'], false)).toEqual(['scratch.txt']);
    expect(existsSync(mark)).toBe(true);
  });
});
