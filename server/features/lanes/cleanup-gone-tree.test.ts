/**
 * A lane whose hub tree is already gone (wiped from the working-tree registry, devices D6, or removed by hand) is
 * cleaned up as removed: the hourly cleanup does not fail on it, so the project's later lanes still get their trees
 * removed. Real repository, real git service; the lane records in memory.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoordinationService } from '../coordination/service.ts';
import { localGitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { attemptTitle } from '../best-of-n/service.ts';
import { LANE_TITLE_MAX, LaneService } from './service.ts';
import { MemoryLaneStore } from './store.ts';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

describe('lane cleanup with a tree already gone', () => {
  let dir: string;
  let lanes: LaneService;
  let now = 1_000_000;

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-lane-cleanup-')));
    git(dir, 'init', '-q', '-b', 'main');
    await writeFile(path.join(dir, 'README.md'), '# project\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'chore: start');
    const service = new CuckGitService({
      runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: dir, ...IDENTITY } }),
      repoRoot: dir,
      worktreesDir: path.join(dir, '..', `${path.basename(dir)}-trees`),
      person: null,
      runHooks: false,
    });
    const coordination = new CoordinationService({ visibility: { canSee: () => Promise.resolve(false) } });
    lanes = new LaneService({
      store: new MemoryLaneStore(),
      git: service,
      coordination,
      cleanupAfterMs: 0,
      now: () => now,
    });
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(path.join(dir, '..', `${path.basename(dir)}-trees`), { recursive: true, force: true });
  });

  const open = (branch: string, title = branch) =>
    lanes.open({ projectId: 'p1', title, branch, claims: [], mode: 'acceptEdits', workers: [], openedBy: null });

  it('marks the gone tree removed and still removes the later lane’s tree', async () => {
    const first = (await open('lane/first')).lane;
    const second = (await open('lane/second')).lane;
    // The first lane's tree wiped elsewhere: git no longer lists it.
    git(dir, 'worktree', 'remove', '--force', first.tree.path);
    await lanes.abandon(first.id);
    await lanes.abandon(second.id);
    now += 10;
    const removed = await lanes.cleanup('p1');
    expect([...removed].sort()).toEqual([first.id, second.id].sort());
    expect(existsSync(second.tree.path)).toBe(false);
  });

  it('keeps a lane title within the lane table’s limit (a Best-of-N attempt’s keeps its approach)', async () => {
    const title = attemptTitle('T'.repeat(300), 'approach '.repeat(8).trim());
    expect(Array.from(title).length).toBeLessThanOrEqual(LANE_TITLE_MAX);
    expect(title.endsWith(` · ${'approach '.repeat(8).trim()}`)).toBe(true);
    const lane = (await open('lane/long', `${'L'.repeat(300)} · plan B`)).lane;
    expect(Array.from(lane.title).length).toBeLessThanOrEqual(LANE_TITLE_MAX);
  });
});
