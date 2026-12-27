/**
 * Lanes (A2.21; DESIGN § Lanes): a branch, a working tree and whoever works on it. One worktree per lane through
 * the git service (the single sink), so two lanes committing at once never touch each other's tree or index.
 *
 *  - PATH CLAIMS warn, never block (./claims.ts): an overlap is shown when a lane opens or claims more, and an edit
 *    into another lane's claim is flagged to both lanes' agents through the coordination log (once per path).
 *  - LIMITS: at most `limits.perSession` open lanes per session and `limits.perProject` per project.
 *  - CLEANUP: the tree of a merged or abandoned lane is removed `cleanupAfterMs` after it ended; the branch stays.
 *  - The lanes VIEW (`list`): each lane's branch, who is on it, ahead/behind its base, test state, overlaps and merge
 *    readiness.
 *  - The MERGE QUEUE (./queue.ts) takes `ready` lanes and moves the base only to a green state.
 */
import { randomUUID } from 'node:crypto';
import type { LaneOverlap, LaneSummary, TestJobStatus } from '../../../src/api/contract/agents.ts';
import type { CoordinationService } from '../coordination/service.ts';
import { GitServiceError } from '../git/errors.ts';
import type { CuckGitService } from '../git/service.ts';
import { claimCovers, normalizeClaim, overlapping } from './claims.ts';
import { laneMergeOf } from './merge-state.ts';
import { seedLane } from './seed-files.ts';
import { lendDependencies } from './snapshot-trees.ts';
import { mergesItself, OPEN_STATUSES, type CuckLane } from './store.ts';
import { DEFAULT_LANE_LIMITS, LaneError, type LaneServiceOptions, type OpenLaneRequest } from './options.ts';

export type { LaneLimits, LaneServiceOptions, OpenLaneRequest } from './options.ts';
export { DEFAULT_LANE_LIMITS, LaneError } from './options.ts';

const DAY = 24 * 60 * 60 * 1000;

/** The longest lane title the lane table keeps (`cuck_lanes`' check, in characters). */
export const LANE_TITLE_MAX = 200;

/**
 * A title the table accepts: one longer than LANE_TITLE_MAX (a Best-of-N attempt's task title and approach, say) is
 * cut, never refused by the database's write-behind, which would keep the lane in memory only until a restart.
 */
export const clipTitle = (title: string): string => {
  const chars = Array.from(title);
  return chars.length <= LANE_TITLE_MAX ? title : `${chars.slice(0, LANE_TITLE_MAX - 1).join('')}…`;
};

export class LaneService {
  readonly #options: LaneServiceOptions;
  readonly #now: () => number;
  /** `lane\npath\nother` flagged already. */
  readonly #flagged = new Set<string>();

  constructor(options: LaneServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  get git(): CuckGitService {
    return this.#options.git;
  }

  async get(laneId: string): Promise<CuckLane> {
    const lane = await this.#options.store.get(laneId);
    if (lane === null) throw new LaneError('not_found', 'no such lane');
    return lane;
  }

  async #open(projectId: string): Promise<readonly CuckLane[]> {
    return (await this.#options.store.listByProject(projectId)).filter((lane) => OPEN_STATUSES.has(lane.status));
  }

  /** Writes `change(lane)` with a compare-and-swap, retrying on a lost race. */
  async update(laneId: string, change: (lane: CuckLane) => CuckLane): Promise<CuckLane> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const lane = await this.get(laneId);
      const next = { ...change(lane), updatedAt: this.#now() };
      if (await this.#options.store.replace(next, lane.version)) return { ...next, version: lane.version + 1 };
    }
    throw new LaneError('stale', 'the lane kept changing; try again');
  }

  #overlapsOf(lane: Pick<CuckLane, 'id' | 'claims'>, others: readonly CuckLane[]): LaneOverlap[] {
    return others
      .filter((other) => other.id !== lane.id)
      .flatMap((other) => {
        const paths = overlapping(lane.claims, other.claims);
        return paths.length === 0 ? [] : [{ laneId: other.id, title: other.title, paths }];
      });
  }

  #postOverlaps(lane: CuckLane, overlaps: readonly LaneOverlap[]): void {
    for (const overlap of overlaps) {
      this.#options.coordination.post({
        projectId: lane.projectId,
        kind: 'overlap',
        from: 'system',
        laneIds: [lane.id, overlap.laneId],
        text: `Lanes "${lane.title}" and "${overlap.title}" both claim ${overlap.paths.join(', ')}.`,
        people: [],
      });
    }
  }

  async open(
    request: OpenLaneRequest,
  ): Promise<{ readonly lane: CuckLane; readonly overlaps: readonly LaneOverlap[] }> {
    const limits = this.#options.limits ?? DEFAULT_LANE_LIMITS;
    const claims = [...new Set(request.claims.map(normalizeClaim))].sort();
    if (request.title.trim() === '') throw new LaneError('invalid', 'a lane needs a title');
    const open = await this.#open(request.projectId);
    if (open.length >= limits.perProject) {
      throw new LaneError('limit', `this project already has ${String(limits.perProject)} open lanes`);
    }
    if (
      request.openedBy !== null &&
      open.filter((lane) => lane.openedBy === request.openedBy).length >= limits.perSession
    ) {
      throw new LaneError('limit', `this session already has ${String(limits.perSession)} open lanes`);
    }
    const base = request.base ?? 'main';
    const id = randomUUID();
    const baseCommit = await this.#options.git.resolve(base);
    if (baseCommit === null) throw new LaneError('invalid', `no such base branch: ${base}`);
    // A lane for a worker (A3.13): the branch is made through the git service (its only writer) and the hub's tree
    // of it removed at once, so the worker's push can move the branch; its tree is placed later.
    const onWorker = request.placement === 'worker';
    const tree = await this.#options.git.addWorktree({
      branch: request.branch,
      base: baseCommit,
      ledger: { kind: 'project', projectId: request.projectId },
      purpose: request.purpose ?? 'lane',
      transient: onWorker,
    });
    if (onWorker) await this.#options.git.removeWorktree(tree.path, { force: true });
    // A fresh checkout has no installed dependencies: lend the project's (links, never copies; a failure is no refusal).
    else await lendDependencies(this.#options.git.repoRoot, tree.path).catch(() => []);
    if (!onWorker)
      await this.seedFiles({ id, projectId: request.projectId, tree: { path: tree.path }, treeRemoved: false });
    const now = this.#now();
    const lane: CuckLane = {
      id,
      projectId: request.projectId,
      title: clipTitle(request.title.trim()),
      branch: request.branch,
      base,
      baseCommit,
      tree: { path: onWorker ? '' : tree.path, machineId: null },
      workers: request.workers,
      openedBy: request.openedBy,
      mode: request.mode,
      claims,
      status: 'active',
      dependsOn: request.dependsOn ?? [],
      lastTest: null,
      createdAt: now,
      updatedAt: now,
      endedAt: null,
      treeRemoved: false,
      version: 0,
    };
    await this.#options.store.insert(lane);
    // The registry's row of the tree names its lane now that the lane's record exists (devices D5).
    if (!onWorker) await this.#options.git.ownTree(tree.path, { laneId: id, sessionId: null });
    const overlaps = this.#overlapsOf(lane, open);
    this.#options.coordination.post({
      projectId: lane.projectId,
      kind: 'claim',
      from: 'system',
      laneIds: [lane.id],
      text: `Lane "${lane.title}" (${lane.branch}) opened, claiming ${claims.length === 0 ? 'nothing yet' : claims.join(', ')}.`,
      people: [],
    });
    this.#postOverlaps(lane, overlaps);
    return { lane, overlaps };
  }

  /**
   * Lends the project's listed ignored files to the lane's tree (the setting laneSeedFiles; see ./seed-files.ts), at its
   * opening and at each sync. Answers what the lane has from the project. Never fails.
   */
  async seedFiles(
    lane: Pick<CuckLane, 'id' | 'projectId' | 'treeRemoved'> & { readonly tree: { readonly path: string } },
  ): Promise<readonly string[]> {
    const seeds = this.#options.seeds;
    if (seeds === undefined || lane.treeRemoved || lane.tree.path === '') return [];
    return seedLane(seeds.runner, this.#options.git.repoRoot, lane.tree.path, seeds.patterns(lane.projectId), lane.id);
  }

  async addClaims(laneId: string, claims: readonly string[]): Promise<readonly LaneOverlap[]> {
    const added = claims.map(normalizeClaim);
    const lane = await this.update(laneId, (current) => {
      if (!OPEN_STATUSES.has(current.status)) throw new LaneError('closed', 'the lane is closed');
      return { ...current, claims: [...new Set([...current.claims, ...added])].sort() };
    });
    const overlaps = this.#overlapsOf({ id: lane.id, claims: added }, await this.#open(lane.projectId));
    this.#postOverlaps(lane, overlaps);
    return overlaps;
  }

  /**
   * A lane's agent edited `path`. When another open lane claims it, both lanes' agents are told (at their next step
   * boundary) and the log records it, once per path and pair. Nothing is refused.
   */
  async noteEdit(laneId: string, path: string): Promise<readonly string[]> {
    const lane = await this.get(laneId);
    const file = normalizeClaim(path);
    const owners = (await this.#open(lane.projectId)).filter(
      (other) => other.id !== lane.id && other.claims.some((claim) => claimCovers(claim, file)),
    );
    for (const other of owners) {
      const key = `${lane.id}\n${file}\n${other.id}`;
      if (this.#flagged.has(key)) continue;
      this.#flagged.add(key);
      this.flag(lane, other, file);
    }
    return owners.map((other) => other.id);
  }

  /** Tells BOTH lanes' agents (at their next step boundary) and the log that `editor` edited `other`'s claim. */
  protected flag(editor: CuckLane, other: CuckLane, file: string): void {
    const text = `Lane "${editor.title}" edited ${file}, which lane "${other.title}" claims.`;
    this.coordination.post({
      projectId: editor.projectId,
      kind: 'edit_in_claim',
      from: 'system',
      laneIds: [editor.id, other.id],
      text,
      people: [],
    });
    this.coordination.notifyLane(editor.id, 'lanes', text);
    this.coordination.notifyLane(other.id, 'lanes', text);
  }

  protected get coordination(): CoordinationService {
    return this.#options.coordination;
  }

  async recordTest(laneId: string, test: { readonly status: TestJobStatus; readonly commit: string }): Promise<void> {
    await this.update(laneId, (lane) => ({ ...lane, lastTest: test }));
  }

  async markReady(laneId: string): Promise<CuckLane> {
    return this.update(laneId, (lane) => {
      if (!OPEN_STATUSES.has(lane.status)) throw new LaneError('closed', 'the lane is closed');
      return { ...lane, status: 'ready' };
    });
  }

  async abandon(laneId: string): Promise<CuckLane> {
    return this.update(laneId, (lane) => {
      if (lane.status === 'merged') throw new LaneError('closed', 'a merged lane is not abandoned');
      return { ...lane, status: 'abandoned', endedAt: lane.endedAt ?? this.#now() };
    });
  }

  /** Removes the trees of lanes that ended more than `cleanupAfterMs` ago (default a day). Answers their ids. */
  async cleanup(projectId: string): Promise<readonly string[]> {
    const after = this.#options.cleanupAfterMs ?? DAY;
    const removed: string[] = [];
    for (const lane of await this.#options.store.listByProject(projectId)) {
      if (lane.treeRemoved || lane.endedAt === null || this.#now() - lane.endedAt < after) continue;
      // A worker's folder ends with its lease; only a hub tree is removed here.
      // A tree already gone (wiped from the working-tree registry, devices D6, or removed by hand) is removed: the
      // lane says so instead of failing here every hour and holding back every later lane of the project.
      if (lane.tree.machineId === null && lane.tree.path !== '')
        await this.#options.git.removeWorktree(lane.tree.path, { force: true }).catch((error: unknown) => {
          if (!(error instanceof GitServiceError) || error.code !== 'not_a_worktree') throw error;
        });
      await this.update(lane.id, (current) => ({ ...current, treeRemoved: true }));
      removed.push(lane.id);
    }
    return removed;
  }

  /** Whether the project needs its integrator (a subagent role, A2.6): more than one open lane. */
  async needsIntegrator(projectId: string): Promise<boolean> {
    return (await this.#open(projectId)).length > 1;
  }

  /** The lanes view. */
  async list(projectId: string): Promise<readonly LaneSummary[]> {
    const lanes = await this.#options.store.listByProject(projectId);
    const open = lanes.filter((lane) => OPEN_STATUSES.has(lane.status));
    return Promise.all(
      lanes.map(async (lane): Promise<LaneSummary> => {
        let counts: { ahead: number; behind: number } | null;
        try {
          counts = await this.#options.git.aheadBehind(lane.branch, lane.base);
        } catch {
          counts = null;
        }
        const overlaps = OPEN_STATUSES.has(lane.status) ? this.#overlapsOf(lane, open) : [];
        const head = await this.#options.git.resolve(lane.branch);
        return {
          id: lane.id,
          projectId: lane.projectId,
          title: lane.title,
          branch: lane.branch,
          base: lane.base,
          mode: lane.mode,
          claims: lane.claims,
          status: lane.status,
          ahead: counts?.ahead ?? null,
          behind: counts?.behind ?? null,
          workers: lane.workers,
          sessionIds: lane.workers.filter((worker) => worker.kind !== 'person').map((worker) => worker.id),
          testState: lane.lastTest?.status ?? null,
          overlaps,
          mergeReady:
            lane.status === 'ready' &&
            overlaps.length === 0 &&
            lane.lastTest?.status === 'passed' &&
            head !== null &&
            lane.lastTest.commit === head,
          machineId: lane.tree.machineId,
          mergesItself: mergesItself(lane),
          merge: laneMergeOf(lane, this.#options.mergeNotes?.get(lane.id) ?? null),
          updatedAt: new Date(lane.updatedAt).toISOString(),
        };
      }),
    );
  }
}
