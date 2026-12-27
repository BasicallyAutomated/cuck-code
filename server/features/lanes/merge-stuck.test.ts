/**
 * A merge back is never stranded in `merging` (one issue, 2026-12-19). On the hub the project's `.git` lives on
 * NFS: `git worktree remove` could delete a snapshot's checkout and then fail on its admin folder ("failed to delete
 * '.git/worktrees/-snap-…': Directory not empty", a file still open there), the throw left the lane `merging`, and
 * nothing ever took a `merging` lane again (the Lanes panel said "checking" for days).
 *
 *   S1  a snapshot whose checkout is gone but whose admin folder cannot be deleted is dropped all the same
 *   S2  a clean merge whose snapshot cleanup fails that way still merges, and the base moves
 *   S3  any other error while merging puts the lane back (`active`, told why), never leaves it `merging`
 *   S4  a lane left `merging` by a run that ended (a restart, a throw) is recovered: back to `ready` when it still has
 *       work ahead of its base, `merged` when its base already holds all of it (merged by hand meanwhile)
 *
 * Real repository and git service; the NFS failure is made real by a read-only folder inside the admin folder.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoordinationService } from '../coordination/service.ts';
import { localGitRunner, type GitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { MergeQueue, type MergeGate } from './queue.ts';
import { LaneService } from './service.ts';
import { MemoryLaneStore, type CuckLane } from './store.ts';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

describe('a merge back is never stranded in merging', () => {
  let dir: string;
  let trees: string;
  let service: CuckGitService;
  let lanes: LaneService;
  let store: MemoryLaneStore;
  let coordination: CoordinationService;
  const told: string[] = [];
  /** While set, every `worktree remove` meets an admin folder it cannot delete (the NFS case). */
  let stick = false;
  const held: string[] = [];

  /** A read-only folder with a file in the tree's admin folder: git deletes the checkout, then fails on the admin. */
  const holdAdmin = async (tree: string): Promise<void> => {
    const pointer = readFileSync(path.join(tree, '.git'), 'utf8');
    const admin = pointer.replace(/^gitdir:\s*/, '').trim();
    const folder = path.join(admin, 'held');
    await mkdir(folder);
    await writeFile(path.join(folder, '.nfs000000000001'), '');
    await chmod(folder, 0o555);
    held.push(folder);
  };

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-merge-stuck-')));
    trees = `${dir}-trees`;
    git(dir, 'init', '-q', '-b', 'main');
    await writeFile(path.join(dir, 'README.md'), '# project\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'chore: start');
    const local = localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: dir, ...IDENTITY } });
    const runner: GitRunner = {
      ...local,
      run: async (cwd, args, options) => {
        const target = args[0] === 'worktree' && args[1] === 'remove' ? args.at(-1) : undefined;
        if (stick && target !== undefined && existsSync(target)) await holdAdmin(target);
        return local.run(cwd, args, options);
      },
    };
    service = new CuckGitService({ runner, repoRoot: dir, worktreesDir: trees, person: null, runHooks: false });
    coordination = new CoordinationService({ visibility: { canSee: () => Promise.resolve(false) } });
    coordination.notifyLane = (_laneId: string, _source: string, text: string) => {
      told.push(text);
    };
    store = new MemoryLaneStore();
    lanes = new LaneService({ store, git: service, coordination });
  });
  afterAll(async () => {
    for (const folder of held) await chmod(folder, 0o755).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    await rm(trees, { recursive: true, force: true });
  });

  const queueWith = (gate: MergeGate): MergeQueue =>
    new MergeQueue({
      lanes,
      store,
      coordination,
      gate,
    });
  const passing: MergeGate = () => Promise.resolve({ passed: true, summary: 'ok' });

  /** A lane with one commit of `file` ahead of main, in `status`. */
  const laneWith = async (branch: string, file: string, status: CuckLane['status']): Promise<CuckLane> => {
    const { lane } = await lanes.open({
      projectId: 'p1',
      title: branch,
      branch,
      claims: [],
      mode: 'acceptEdits',
      workers: [],
      openedBy: null,
    });
    await writeFile(path.join(lane.tree.path, file), `${branch}\n`);
    git(lane.tree.path, 'add', '-A');
    git(lane.tree.path, 'commit', '-qm', `feat: ${branch}`);
    return lanes.update(lane.id, (current) => ({ ...current, status }));
  };

  it('S1 drops a snapshot whose admin folder cannot be deleted', async () => {
    const snap = await service.snapshot(git(dir, 'rev-parse', 'HEAD'));
    stick = true;
    try {
      await service.dropSnapshot(snap);
    } finally {
      stick = false;
    }
    expect(existsSync(snap)).toBe(false);
  });

  it('S2 merges a clean lane even when its snapshot cleanup fails that way', async () => {
    const lane = await laneWith('lane/clean', 'clean.txt', 'ready');
    const before = git(dir, 'rev-parse', 'main');
    stick = true;
    let outcome;
    try {
      outcome = await queueWith(passing).mergeNext('p1');
    } finally {
      stick = false;
    }
    expect(outcome.kind).toBe('merged');
    expect(git(dir, 'rev-parse', 'main')).not.toBe(before);
    expect((await lanes.get(lane.id)).status).toBe('merged');
  });

  it('S3 puts the lane back and tells it why when merging throws', async () => {
    const lane = await laneWith('lane/throws', 'throws.txt', 'ready');
    const before = git(dir, 'rev-parse', 'main');
    const outcome = await queueWith(() => Promise.reject(new Error('the gate machine went away'))).mergeNext('p1');
    expect(outcome).toMatchObject({ kind: 'error', laneId: lane.id });
    expect((await lanes.get(lane.id)).status).toBe('active');
    expect(told.some((text) => text.includes('the gate machine went away'))).toBe(true);
    expect(git(dir, 'rev-parse', 'main')).toBe(before);
  });

  it('S4 recovers lanes a finished run left merging', async () => {
    const ahead = await laneWith('lane/ahead', 'ahead.txt', 'merging');
    const landed = await laneWith('lane/landed', 'landed.txt', 'merging');
    // The second one was merged by hand meanwhile: main holds all of it.
    git(dir, 'merge', '--ff-only', '-q', 'lane/landed');
    await queueWith(passing).recover('p1');
    expect((await lanes.get(ahead.id)).status).toBe('ready');
    const ended = await lanes.get(landed.id);
    expect(ended.status).toBe('merged');
    expect(ended.endedAt).not.toBeNull();
  });
});
