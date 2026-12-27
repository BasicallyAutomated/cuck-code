/**
 * The merge queue's git primitives (A2.21; DESIGN § Lanes › The merge queue), split out of ./service.ts and reached
 * only through `CuckGitService` (rebaseOnto, prepareMerge, advanceAfterGate): `main` moves here and nowhere else,
 * only to a commit whose gate passed and only from the commit that was tested (a compare-and-swap).
 */
import type { Worktree } from '../../../packages/agent-runtime/src/ports.ts';
import { GitServiceError } from './errors.ts';
import type { GitRunOptions, GitRunResult } from './runner.ts';
import type { Person } from './trailers.ts';

/** A gate's verdict for exactly one commit: what the merge queue hands `advanceAfterGate`. */
export interface GateVerdict {
  readonly status: 'passed' | 'failed';
  readonly testedSha: string;
}

/**
 * Tries to resolve a conflicted merge in `dir` (the integrator, A2b.9: server/features/lanes/integrator): it writes
 * the files it resolves and answers true only when every one of `files` is resolved.
 */
export type ConflictResolver = (conflict: {
  readonly dir: string;
  readonly files: readonly string[];
}) => Promise<boolean>;

/** What the primitives need from the service (its runner, refs, snapshots and trees). */
export interface MergeOps {
  readonly repoRoot: string;
  readonly agent: Person;
  readonly isProtected: (branch: string) => boolean;
  readonly run: (cwd: string, args: readonly string[], options?: GitRunOptions) => Promise<GitRunResult>;
  readonly git: (cwd: string, args: readonly string[]) => Promise<string>;
  readonly resolve: (ref: string) => Promise<string | null>;
  readonly worktree: (dir: string) => Promise<Worktree>;
  readonly listWorktrees: () => Promise<readonly Worktree[]>;
  readonly snapshot: (commit: string) => Promise<string>;
  readonly dropSnapshot: (dir: string) => Promise<void>;
}

const conflicted = async (ops: MergeOps, dir: string): Promise<string[]> =>
  (await ops.git(dir, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean);

/**
 * Rebases the lane in `worktree` onto `onto` when that is clean ("main moved; rebase before your next commit"). A
 * conflict aborts the rebase, leaves the lane exactly as it was and answers `conflict` with the files.
 */
export async function rebaseOnto(ops: MergeOps, worktree: string, onto: string): Promise<{ readonly head: string }> {
  const tree = await ops.worktree(worktree);
  if (tree.branch === '' || ops.isProtected(tree.branch)) {
    throw new GitServiceError('protected_branch', 'only a lane’s own branch is rebased');
  }
  const target = await ops.resolve(onto);
  if (target === null) throw new GitServiceError('invalid_branch', `no such branch: ${onto}`);
  const run = await ops.run(tree.path, ['rebase', '-q', '--no-autostash', target], {
    env: { GIT_COMMITTER_NAME: ops.agent.name, GIT_COMMITTER_EMAIL: ops.agent.email },
  });
  if (run.code !== 0) {
    const files = await conflicted(ops, tree.path);
    await ops.run(tree.path, ['rebase', '--abort']);
    throw new GitServiceError('conflict', `the lane does not rebase cleanly onto ${onto}`, {
      files,
      stderr: run.stderr,
    });
  }
  return { head: (await ops.git(tree.path, ['rev-parse', 'HEAD'])).trim() };
}

/**
 * `branch` merged onto `onto` WITHOUT moving anything: a merge commit on a detached snapshot of `onto`, for the
 * queue to test. Conflicts are written diff3-style; `resolve` (the integrator) may resolve them, and the merge is
 * then committed with its resolutions. Otherwise a conflict answers `conflict` with the files.
 */
export async function prepareMerge(
  ops: MergeOps,
  onto: string,
  branch: string,
  message: string,
  resolve?: ConflictResolver,
): Promise<{ readonly sha: string }> {
  const base = await ops.resolve(onto);
  const head = await ops.resolve(branch);
  if (base === null || head === null)
    throw new GitServiceError('invalid_branch', `no such branch: ${onto} / ${branch}`);
  const dir = await ops.snapshot(base);
  try {
    const env = {
      GIT_AUTHOR_NAME: ops.agent.name,
      GIT_AUTHOR_EMAIL: ops.agent.email,
      GIT_COMMITTER_NAME: ops.agent.name,
      GIT_COMMITTER_EMAIL: ops.agent.email,
    };
    const args = ['-c', 'merge.conflictStyle=diff3', 'merge', '--no-ff', '--no-verify', '-q', '-m', message, head];
    const merge = await ops.run(dir, args, { env });
    if (merge.code !== 0) {
      const files = await conflicted(ops, dir);
      if (resolve === undefined || files.length === 0 || !(await resolve({ dir, files }))) {
        throw new GitServiceError('conflict', `${branch} does not merge cleanly onto ${onto}`, { files });
      }
      await ops.git(dir, ['add', '--', ...files]);
      const done = await ops.run(dir, ['commit', '--no-verify', '-q', '--no-edit'], { env });
      if (done.code !== 0)
        throw new GitServiceError('git_error', 'the resolved merge did not commit', { stderr: done.stderr });
    }
    return { sha: (await ops.git(dir, ['rev-parse', 'HEAD'])).trim() };
  } finally {
    await ops.dropSnapshot(dir);
  }
}

/**
 * Moves a protected branch to `sha`, only with a passed gate FOR THAT COMMIT and only from `expected` (a
 * compare-and-swap: a branch that moved meanwhile answers `stale`).
 */
export async function advanceAfterGate(
  ops: MergeOps,
  branch: string,
  sha: string,
  expected: string,
  gate: GateVerdict,
): Promise<void> {
  if (gate.status !== 'passed' || gate.testedSha !== sha) {
    throw new GitServiceError('protected_branch', `${branch} only moves to a commit whose gate passed`);
  }
  // Checked out somewhere (the person's own tree on `main`): fast-forward THAT tree, so it never sits behind its
  // own branch. Otherwise move the ref alone. Either way only from `expected`.
  const checkedOut = (await ops.listWorktrees()).find((tree) => tree.branch === branch);
  if (checkedOut !== undefined) {
    if (checkedOut.head !== expected) throw new GitServiceError('stale', `${branch} moved since the merge was tested`);
    const merge = await ops.run(checkedOut.path, ['merge', '--ff-only', '-q', sha]);
    if (merge.code !== 0) {
      throw new GitServiceError('conflict', `${branch}'s tree has changes in the way of the merge`, {
        stderr: merge.stderr.trim(),
      });
    }
    return;
  }
  const run = await ops.run(ops.repoRoot, ['update-ref', `refs/heads/${branch}`, sha, expected]);
  if (run.code !== 0) throw new GitServiceError('stale', `${branch} moved since the merge was tested`);
}
