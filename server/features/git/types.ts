/** The git service's own shapes (./service.ts re-exports them). */
import type { WorkingTreePurpose } from '../../../src/api/contract/worktrees.ts';
import type { GitRunner } from './runner.ts';
import type { Person, Provenance } from './trailers.ts';

export interface CuckGitServiceOptions {
  readonly runner: GitRunner;
  /** The repository's own working tree (absolute). */
  readonly repoRoot: string;
  /** Where lane worktrees and test snapshots go (absolute, local disk). */
  readonly worktreesDir: string;
  /** Who the agent's commits are by: the person becomes their co-author. */
  readonly agent?: Person;
  /** The person the work is for (each commit's `Co-authored-by`). */
  readonly person: Person | null;
  /** Branches only the merge queue may move (default `main` and `master`). */
  readonly protectedBranches?: readonly string[];
  /** Run the project's pre-commit hook before every commit (default true; hooks run where git runs). */
  readonly runHooks?: boolean;
  /**
   * The organisation's safety scan (A4b.8, server/features/safety-scans): after the secret scan, over the paths the
   * commit changes; a message refuses the commit (`safety_blocked`), null lets it go on.
   */
  readonly safety?: (input: {
    readonly cwd: string;
    readonly changedPaths: readonly string[];
  }) => Promise<string | null>;
  /**
   * The working-tree registry (devices D2, D5: server/features/machines/trees): told of every tree this service makes
   * and removes, so the hub's trees are listed and wipeable with the devices'. Absent (tests, a removed machines
   * module): nothing is recorded. A failed record never fails the git operation.
   */
  readonly trees?: TreeRegistryHook;
}

/** What a hub tree is for and who holds it, as the registry records it. */
export interface TreeOwnerRefs {
  readonly purpose: WorkingTreePurpose;
  readonly laneId: string | null;
  readonly sessionId: string | null;
}

/** The registry's side of the git service's trees (implemented in server/features/machines/trees/hub.ts). */
export interface TreeRegistryHook {
  added(tree: { readonly path: string; readonly branch: string; readonly head: string } & TreeOwnerRefs): Promise<void>;
  /** The tree's holder is known now (a lane's row exists only after its tree is made). */
  owned(path: string, owner: { readonly laneId: string | null; readonly sessionId: string | null }): Promise<void>;
  removed(path: string): Promise<void>;
}

export interface CommitRequest {
  readonly worktree: string;
  readonly message: string;
  readonly paths: readonly string[] | null;
  readonly trailers: Readonly<Record<string, string>>;
}

export interface BlameLine {
  readonly sha: string;
  readonly provenance: Provenance;
}
