/**
 * `CuckLane` records (A2.21; § Lanes: a branch, a working tree and whoever works on it) and where they are kept.
 * `LaneStore` is the one place a lane is read or written; `MemoryLaneStore` keeps them for one process (the tests);
 * the app keeps them in the `cuck_lanes` table (./store-db.ts). Every write is a whole-record compare-and-swap on
 * `version`, so two writers
 * (a person closing a lane while the queue merges it) never both win.
 */
import type { PermissionMode } from '../../../src/api/contract/agent-parts.ts';
import type { LaneStatus, LaneWorker, TestJobStatus } from '../../../src/api/contract/agents.ts';

export interface CuckLane {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly branch: string;
  /** The branch it merges into. */
  readonly base: string;
  /** `base`'s commit when the lane started. */
  readonly baseCommit: string;
  /**
   * Where its tree lives: a worktree on the hub (`machineId` null), or a folder on a worker (A3.13: `path` is the
   * folder's name there, `leaseId` the lease that holds it).
   */
  readonly tree: { readonly path: string; readonly machineId: string | null; readonly leaseId?: string | null };
  readonly workers: readonly LaneWorker[];
  /** The session that opened it (counts against that session's lane limit). */
  readonly openedBy: string | null;
  readonly mode: PermissionMode;
  readonly claims: readonly string[];
  readonly status: LaneStatus;
  /** Lanes that must merge first (the queue takes lanes in this order). */
  readonly dependsOn: readonly string[];
  readonly lastTest: { readonly status: TestJobStatus; readonly commit: string } | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** When it was merged or abandoned (its tree is cleaned up a set time after). */
  readonly endedAt: number | null;
  /** Its tree was removed (the branch stays until it is merged or deleted). */
  readonly treeRemoved: boolean;
  readonly version: number;
}

export interface LaneStore {
  insert(lane: CuckLane): Promise<void>;
  get(laneId: string): Promise<CuckLane | null>;
  listByProject(projectId: string): Promise<readonly CuckLane[]>;
  /** Replaces the lane when its stored `version` is `expected`; answers false when someone else wrote first. */
  replace(lane: CuckLane, expected: number): Promise<boolean>;
}

export class MemoryLaneStore implements LaneStore {
  readonly #lanes = new Map<string, CuckLane>();
  readonly #onMerged: ((lane: CuckLane) => void) | undefined;

  /** `onMerged`: told once, right after a write that makes a lane `merged` (C4d.2 keeps the merge time past a relaunch). */
  constructor(onMerged?: (lane: CuckLane) => void) {
    this.#onMerged = onMerged;
  }

  insert(lane: CuckLane): Promise<void> {
    if (this.#lanes.has(lane.id)) return Promise.reject(new Error(`lane ${lane.id} exists`));
    this.#lanes.set(lane.id, lane);
    return Promise.resolve();
  }

  get(laneId: string): Promise<CuckLane | null> {
    return Promise.resolve(this.#lanes.get(laneId) ?? null);
  }

  listByProject(projectId: string): Promise<readonly CuckLane[]> {
    return Promise.resolve(
      [...this.#lanes.values()]
        .filter((lane) => lane.projectId === projectId)
        .sort((a, b) => a.createdAt - b.createdAt),
    );
  }

  replace(lane: CuckLane, expected: number): Promise<boolean> {
    const current = this.#lanes.get(lane.id);
    if (current?.version !== expected) return Promise.resolve(false);
    const written = { ...lane, version: expected + 1 };
    this.#lanes.set(lane.id, written);
    if (written.status === 'merged' && current.status !== 'merged') {
      try {
        this.#onMerged?.(written);
      } catch {
        // An observer never breaks a merge.
      }
    }
    return Promise.resolve(true);
  }
}

export const OPEN_STATUSES: ReadonlySet<LaneStatus> = new Set(['active', 'testing', 'waiting', 'ready', 'merging']);

/** The branch prefix of a chat's own lane (../sessions/own-lane.ts): `session/<title>-<id>`. */
export const OWN_LANE_PREFIX = 'session/';

/**
 * Whether `lane` is a chat's own lane, which merges itself back (./merge-back.ts › `turnEnded`) when a turn of its
 * chat ends with committed work and a clean tree (2026-11-30). A task branch, a Best-of-N attempt or a lane a crew opened goes back only when asked.
 */
export const mergesItself = (lane: Pick<CuckLane, 'branch' | 'workers'>): boolean =>
  lane.branch.startsWith(OWN_LANE_PREFIX) && lane.workers.some((worker) => worker.kind === 'session');
