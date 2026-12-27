/** Lanes: the error, limits and options (./service.ts re-exports them). */
import type { PermissionMode } from '../../../src/api/contract/agent-parts.ts';
import type { LaneWorker } from '../../../src/api/contract/agents.ts';
import type { CoordinationService } from '../coordination/service.ts';
import type { CuckGitService } from '../git/service.ts';
import type { GitRunner } from '../git/runner.ts';
import type { MergeNote } from './merge-state.ts';
import type { LaneStore } from './store.ts';

export class LaneError extends Error {
  readonly code: 'not_found' | 'limit' | 'invalid' | 'closed' | 'stale';
  constructor(code: LaneError['code'], message: string) {
    super(message);
    this.name = 'LaneError';
    this.code = code;
  }
}

export interface LaneLimits {
  readonly perSession: number;
  readonly perProject: number;
}

export interface LaneServiceOptions {
  readonly store: LaneStore;
  readonly git: CuckGitService;
  readonly coordination: CoordinationService;
  readonly limits?: LaneLimits;
  readonly cleanupAfterMs?: number;
  readonly now?: () => number;
  /** What the merge back last said of each lane (./merge-state.ts), shown in the lanes view; absent: none. */
  readonly mergeNotes?: ReadonlyMap<string, MergeNote>;
  /** The project's ignored files lent to each lane (setting laneSeedFiles); absent: none. */
  readonly seeds?: LaneSeeds;
}

/** Where a lane's lent ignored files come from (./seed-files.ts): the git to ask what is ignored, and the project's list now. */
export interface LaneSeeds {
  readonly runner: GitRunner;
  readonly patterns: (projectId: string) => readonly string[];
}

export interface OpenLaneRequest {
  readonly projectId: string;
  readonly title: string;
  readonly branch: string;
  readonly base?: string;
  readonly claims: readonly string[];
  readonly mode: PermissionMode;
  readonly workers: readonly LaneWorker[];
  readonly openedBy: string | null;
  readonly dependsOn?: readonly string[];
  /**
   * `worker`: the lane's tree will live on a paired worker (A3.13, server/features/machines/lanes-on-workers.ts), so
   * the hub makes its branch and keeps no worktree of it. Default `hub`.
   */
  readonly placement?: 'hub' | 'worker';
  /** What its tree is for in the working-tree registry (devices D5): default `lane`; best-of-N's attempts say so. */
  readonly purpose?: 'lane' | 'best_of_n';
}

export const DEFAULT_LANE_LIMITS: LaneLimits = { perSession: 4, perProject: 12 };
