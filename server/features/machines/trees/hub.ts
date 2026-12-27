/**
 * The hub's own working trees (devices D2, D5): every `git worktree` of a project's canonical repository that Cuck
 * Code made, under `<WORKTREES_ROOT>/<projectId>/` (`hub`) or, made before D2, under `<project>/<data folder>/worktrees/`
 * (`hub_legacy`). The git service tells the registry of each tree it makes and removes (`hubTreeHook`, plugged into
 * the lanes workspace by the machines module); `reconcileHub` catches up with git itself whenever a project's trees
 * are listed: a tree git lists that the registry lacks is adopted, a registered one git no longer lists is `missing`,
 * and every live one's head, uncommitted files and distance from the canonical branch are read again.
 *
 * A hub tree's branch lives in the canonical repository itself (one object store, one set of refs), so it never has
 * commits the canonical repository lacks: `ahead` is 0, and only its uncommitted files are work a wipe would lose.
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { realFolder } from '../../git/real-path.ts';
import type { CuckGitService } from '../../git/service.ts';
import type { TreeRegistryHook } from '../../git/types.ts';
import { hubTreesDirOf, worktreesDirOf } from '../../lanes/workspace.ts';
import { insertTree, liveAt, markWiped, patchTree, treesOfDevice, type TreesDb } from './registry.ts';

const SHA = /^[0-9a-f]{40,64}$/;

export interface HubPlace {
  readonly projectId: string;
  /** The canonical repository's folder (under PROJECTS_ROOT). */
  readonly repoRoot: string;
  readonly worktreesRoot: string;
  readonly dataFolder: string;
}

const inside = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/** Where a hub tree's folder is: under WORKTREES_ROOT, under the project's old data folder, or neither (not ours). */
export function hubLocationOf(place: HubPlace, dir: string): 'hub' | 'hub_legacy' | null {
  // Real paths on both sides (../../git/real-path.ts): git lists a tree under a symlinked root by where it really is.
  const resolved = realFolder(dir);
  if (inside(hubTreesDirOf(place.worktreesRoot, place.projectId), resolved)) return 'hub';
  if (inside(path.join(realFolder(place.repoRoot), worktreesDirOf(place.dataFolder)), resolved)) return 'hub_legacy';
  return null;
}

/**
 * The registry's side of one project's git service. Its writes are handed to `enqueue` and never awaited by the git
 * operation: a tree is made from inside request transactions (a task's branch), where a query on the app's handle
 * would wait for SQLite's one connection held by that very request. The tree service runs them in order and waits
 * for them before it reads the registry.
 */
export function hubTreeHook(
  db: TreesDb,
  place: HubPlace,
  now: () => Date,
  enqueue: (write: () => Promise<void>) => void,
): TreeRegistryHook {
  const later = (write: () => Promise<void>): Promise<void> => {
    enqueue(write);
    return Promise.resolve();
  };
  return {
    added: (tree) =>
      later(async () => {
        const location = hubLocationOf(place, tree.path);
        if (location === null || !SHA.test(tree.head)) return;
        // A stale row at the same folder (a tree deleted by hand, then made again) is closed first.
        const stale = await liveAt(db, null, realFolder(tree.path));
        if (stale !== null) await markWiped(db, stale.id, now());
        await insertTree(db, {
          projectId: place.projectId,
          machineId: null,
          location,
          path: realFolder(tree.path),
          branch: tree.branch,
          baseCommit: tree.head,
          syncedCommit: tree.head,
          headCommit: tree.head,
          purpose: tree.purpose,
          laneId: tree.laneId,
          sessionId: tree.sessionId,
          now: now(),
        });
      }),
    owned: (dir, owner) =>
      later(async () => {
        const row = await liveAt(db, null, realFolder(dir));
        if (row !== null) await patchTree(db, row.id, { lane_id: owner.laneId, session_id: owner.sessionId });
      }),
    removed: (dir) =>
      later(async () => {
        const row = await liveAt(db, null, realFolder(dir));
        if (row !== null) await markWiped(db, row.id, now());
      }),
  };
}

/** The canonical repository's main branch: the one checked out in its folder (D1), and its commit. */
export async function canonicalOf(git: CuckGitService): Promise<{ branch: string; head: string | null }> {
  const head = await git.resolve('HEAD');
  const branch = (await git.headBranch()) ?? 'main';
  return { branch, head };
}

/** Uncommitted files in a hub tree (modified, staged, untracked, not ignored), or null when git cannot say. */
export async function hubDirtyCount(git: CuckGitService, dir: string): Promise<number | null> {
  const run = await git.runIn(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  if (run.code !== 0) return null;
  return run.stdout.split('\0').filter((line) => line.length > 3).length;
}

/**
 * Catches the registry up with git for one project's hub trees: adopts what git lists and the registry lacks (a tree
 * made before the registry existed), marks `missing` what it no longer lists, and refreshes every live one.
 */
export async function reconcileHub(
  db: TreesDb,
  git: CuckGitService,
  place: HubPlace,
  now: Date,
  /** The project's lane records' trees: folder → lane id (an adopted tree that is a lane's says so). */
  lanes: ReadonlyMap<string, string> = new Map(),
): Promise<void> {
  const listed = await git.listWorktrees();
  const canonical = await canonicalOf(git);
  const known = (await treesOfDevice(db, null)).filter((row) => row.project_id === place.projectId);
  const repoRoot = realFolder(place.repoRoot);
  const laneOf = new Map([...lanes].map(([folder, laneId]) => [realFolder(folder), laneId] as const));
  for (const tree of listed) {
    const dir = realFolder(tree.path);
    if (dir === repoRoot) continue; // the canonical repository: never a working tree (D1)
    const location = hubLocationOf(place, dir);
    if (location === null || !SHA.test(tree.head)) continue;
    if (known.some((row) => realFolder(row.path) === dir)) continue;
    const laneId = laneOf.get(dir) ?? null;
    await insertTree(db, {
      projectId: place.projectId,
      machineId: null,
      location,
      path: dir,
      branch: tree.branch === '' ? `(${tree.head.slice(0, 12)})` : tree.branch,
      baseCommit: tree.head,
      headCommit: tree.head,
      purpose: laneId !== null ? 'lane' : path.basename(dir).startsWith('.snap-') ? 'snapshot' : 'manual',
      laneId,
      now,
    });
  }
  for (const row of (await treesOfDevice(db, null)).filter((entry) => entry.project_id === place.projectId)) {
    const at = realFolder(row.path);
    const tree = listed.find((entry) => realFolder(entry.path) === at);
    const present = tree !== undefined && (await stat(row.path).catch(() => null)) !== null;
    if (!present) {
      if (row.status === 'active') await patchTree(db, row.id, { status: 'missing', last_seen_at: row.last_seen_at });
      continue;
    }
    let behind: number | null = null;
    if (canonical.head !== null && tree.branch !== '') {
      const counts = await git.aheadBehind(tree.branch, canonical.branch).catch(() => null);
      behind = counts?.behind ?? null;
    }
    await patchTree(db, row.id, {
      ...(row.status === 'missing' ? { status: 'active' as const } : {}),
      head_commit: SHA.test(tree.head) ? tree.head : null,
      dirty_files: await hubDirtyCount(git, row.path),
      ahead: 0,
      behind,
      last_seen_at: now,
    });
  }
}
