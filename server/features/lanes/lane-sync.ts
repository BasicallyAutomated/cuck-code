/**
 * A lane keeps up with its base (2026-11-30: a chat in a lane answered). At the
 * start of each turn of a chat's lane (../sessions/own-lane.ts) the base's new commits come into the lane when that is
 * clean, so work that is on `main` is in the lane too:
 *
 *  - nothing new on the base: nothing happens (`current`);
 *  - the lane has no commits of its own: its tree is fast-forwarded to the base (its uncommitted files stay, unless
 *    the base changes one of them: then it stays behind and says so);
 *  - it has commits of its own and a clean tree: it is rebased onto the base (`rebaseOnto`, the git service's single
 *    sink), and a rebase that would conflict is aborted, leaving the lane exactly as it was;
 *  - otherwise (uncommitted changes, a conflict, a lane being merged, a tree on a worker) it stays behind, and the turn
 *    is told how far and why, so the agent never takes a missing file for a missing feature.
 *
 * A synced lane's `baseCommit` is the base's head it now starts from. Nothing here ever fails a turn.
 */
import type { AppServices } from '../../core/module.ts';
import { GitServiceError } from '../git/errors.ts';
import { treeDirty } from './merge-back.ts';
import type { LaneService } from './service.ts';
import type { CuckLane } from './store.ts';

export type LaneSync =
  /** The lane has everything its base has. */
  | { readonly kind: 'current' }
  /** The base's `commits` new commits are in the lane now (`head`: the lane's head after). */
  | { readonly kind: 'synced'; readonly commits: number; readonly head: string }
  /** The lane is `commits` behind its base and was left as it is: `why`, and the files when it is a conflict. */
  | {
      readonly kind: 'behind';
      readonly commits: number;
      readonly why: 'uncommitted' | 'conflict' | 'merging' | 'elsewhere' | 'unreadable';
      readonly files: readonly string[];
    };

/** Brings `lane`'s base into it when that is clean (see the header). */
export async function syncLaneWithBase(services: AppServices, lanes: LaneService, lane: CuckLane): Promise<LaneSync> {
  const git = lanes.git;
  // Files the project lends its lanes (its setting laneSeedFiles) that appeared since the last turn.
  await lanes.seedFiles(lane);
  const counts = await git.aheadBehind(lane.branch, lane.base).catch(() => null);
  if (counts === null) return { kind: 'behind', commits: 0, why: 'unreadable', files: [] };
  if (counts.behind === 0) return { kind: 'current' };
  const behind = (why: Extract<LaneSync, { kind: 'behind' }>['why'], files: readonly string[] = []): LaneSync => ({
    kind: 'behind',
    commits: counts.behind,
    why,
    files,
  });
  if (lane.tree.machineId !== null || lane.treeRemoved || lane.tree.path === '') return behind('elsewhere');
  if (lane.status === 'merging') return behind('merging');
  const synced = async (): Promise<LaneSync> => {
    const head = (await git.resolve(lane.branch)) ?? '';
    const onto = (await git.resolve(lane.base)) ?? lane.baseCommit;
    await lanes.update(lane.id, (current) => ({ ...current, baseCommit: onto })).catch(() => undefined);
    return { kind: 'synced', commits: counts.behind, head };
  };
  try {
    if (counts.ahead === 0) {
      // Nothing of its own: a fast-forward, which git refuses when an uncommitted file is in the way.
      return (await git.fastForwardTree(lane.tree.path, lane.base)) ? await synced() : behind('uncommitted');
    }
    const dirty = await treeDirty(services, git, lane.tree.path);
    if (dirty === null) return behind('unreadable');
    if (dirty) return behind('uncommitted');
    await git.rebaseOnto(lane.tree.path, lane.base);
    return await synced();
  } catch (error) {
    if (error instanceof GitServiceError && error.code === 'conflict') {
      const files = error.details.files ?? [];
      return files.length === 0 ? behind('uncommitted') : behind('conflict', files);
    }
    services.log.warn({ err: error, laneId: lane.id }, 'lanes: a lane was not brought up to its base');
    return behind('unreadable');
  }
}

/** What the turn is told about its lane and its base (null: nothing to say). */
export function laneSyncNote(lane: Pick<CuckLane, 'base' | 'branch'>, sync: LaneSync | null): string | null {
  if (sync === null || sync.kind === 'current') return null;
  const commits = `${String(sync.commits)} commit${sync.commits === 1 ? '' : 's'}`;
  if (sync.kind === 'synced')
    return `${lane.base} had moved since your last turn: its ${commits} ${sync.commits === 1 ? 'is' : 'are'} now in ${lane.branch} (your lane was brought up to ${lane.base} before this turn).`;
  const why = {
    uncommitted: `your worktree has uncommitted changes in the way; commit them, then run \`git rebase ${lane.base}\` in your worktree`,
    conflict: `bringing it in would conflict in ${sync.files.join(', ')}; run \`git rebase ${lane.base}\` in your worktree and resolve them when you need its work`,
    merging: 'your lane is being merged back right now',
    elsewhere: 'your lane’s tree is not on this machine',
    unreadable: 'git could not say',
  }[sync.why];
  return `${lane.base} has ${commits} your lane does not have yet, and they were not brought in: ${why}. A file you expected and do not find may be one of them (look with \`git log ${lane.branch}..${lane.base}\`).`;
}
