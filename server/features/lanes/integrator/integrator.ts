/**
 * The integrator (A2b.9; DESIGN § Merging: a queue and an integrator): a subagent role, started once a project has
 * more than one open lane (`IntegratorSupervisor.ensure`), that runs the project's merge queue.
 *
 *  - It joins the coordination directory as `integrator` (so `list_agents` names it and lanes can message it), and
 *    says what it is doing now.
 *  - A trivial conflict it resolves itself (./policy.ts, through the queue's `conflicts`); the gate still decides.
 *  - A real conflict goes back to the lane's agent with the hunks (the queue's notice). When the same lane comes back
 *    conflicted again, or has no agent to send it to, it goes to a person: a `question` in the coordination log and
 *    `onEscalate` (the attention inbox).
 *  - When main moves, every open lane has been told (the queue's `announce`); the integrator then rebases each lane
 *    whose rebase is clean and says so, and tells the others what is in the way. A dirty tree or a worker's clone is
 *    left alone: its agent rebases before its next commit.
 *
 * Its role name is lane-local until the runtime's `SUBAGENT_ROLES` carries it (the contract lane's file).
 */
import type { CoordinationService } from '../../coordination/service.ts';
import { GitServiceError } from '../../git/errors.ts';
import type { MergeOutcome, MergeQueue } from '../queue.ts';
import type { LaneService } from '../service.ts';
import { OPEN_STATUSES, type CuckLane, type LaneStore } from '../store.ts';
import { renderHunks, type ConflictHunk } from './conflicts.ts';

export const INTEGRATOR_ROLE = 'integrator';

export interface Escalation {
  readonly projectId: string;
  readonly laneId: string;
  readonly title: string;
  /** How many times the queue has sent this lane back conflicted. */
  readonly returns: number;
  readonly hunks: readonly ConflictHunk[];
  readonly text: string;
}

export type RebaseResult =
  | { readonly laneId: string; readonly kind: 'rebased'; readonly head: string }
  | { readonly laneId: string; readonly kind: 'conflict'; readonly files: readonly string[] }
  | { readonly laneId: string; readonly kind: 'skipped'; readonly reason: 'dirty' | 'worker' | 'no_tree' | 'busy' };

export interface IntegratorRun {
  readonly outcomes: readonly MergeOutcome[];
  readonly rebases: readonly RebaseResult[];
  readonly escalations: readonly Escalation[];
}

export interface IntegratorOptions {
  readonly projectId: string;
  readonly lanes: LaneService;
  readonly store: LaneStore;
  readonly coordination: CoordinationService;
  readonly queue: MergeQueue;
  /** The person the integrator works for (the project's owner): its directory entry names them. */
  readonly personId: string;
  /** Times a lane may come back conflicted before a person is asked (default 2). */
  readonly returnsBeforePerson?: number;
  readonly onEscalate?: (escalation: Escalation) => void;
  /** Whether a lane's session is working in its tree now: it is not rebased under it (told instead). Absent: never. */
  readonly busy?: (lane: CuckLane) => boolean;
}

export class Integrator {
  readonly #options: IntegratorOptions;
  readonly #returns = new Map<string, number>();
  readonly sessionId: string;

  constructor(options: IntegratorOptions) {
    this.#options = options;
    this.sessionId = `integrator:${options.projectId}`;
  }

  start(): void {
    this.#options.coordination.register({
      sessionId: this.sessionId,
      name: INTEGRATOR_ROLE,
      projectId: this.#options.projectId,
      laneId: null,
      machineId: null,
      doingNow: 'waiting for a lane to be ready',
      personId: this.#options.personId,
    });
  }

  stop(): void {
    this.#options.coordination.unregister(this.sessionId);
  }

  #doing(text: string): void {
    if (this.#options.coordination.agent(this.sessionId) !== undefined) {
      this.#options.coordination.update(this.sessionId, { doingNow: text });
    }
  }

  /** Runs the queue until nothing is ready (each lane at most once per run), rebasing the lanes after each move. */
  async run(): Promise<IntegratorRun> {
    const { projectId, queue } = this.#options;
    const outcomes: MergeOutcome[] = [];
    const rebases: RebaseResult[] = [];
    const escalations: Escalation[] = [];
    const tried = new Set<string>();
    // Lanes a finished run left merging (a restart mid-gate) are queued again first (the queue’s `recover`).
    await queue.recover(projectId);
    for (;;) {
      const next = (await queue.order(projectId))[0];
      if (next === undefined || tried.has(next.id)) break;
      tried.add(next.id);
      this.#doing(`merging "${next.title}"`);
      const outcome = await queue.mergeNext(projectId);
      outcomes.push(outcome);
      if (outcome.kind === 'merged') rebases.push(...(await this.rebaseLanes(outcome.laneId)));
      if (outcome.kind === 'conflict') {
        const escalation = await this.#returned(outcome.laneId, outcome.hunks, outcome.files);
        if (escalation !== null) escalations.push(escalation);
      }
    }
    this.#doing('waiting for a lane to be ready');
    return { outcomes, rebases, escalations };
  }

  /** After main moved: every other open lane rebased when that is clean, and told either way. */
  async rebaseLanes(mergedLaneId: string): Promise<readonly RebaseResult[]> {
    const { lanes, store, coordination, projectId } = this.#options;
    const results: RebaseResult[] = [];
    for (const lane of await store.listByProject(projectId)) {
      if (lane.id === mergedLaneId || !OPEN_STATUSES.has(lane.status) || lane.status === 'merging') continue;
      const result = await this.#rebase(lane);
      results.push(result);
      if (result.kind === 'rebased') {
        const onto = (await lanes.git.resolve(lane.base)) ?? lane.baseCommit;
        await lanes.update(lane.id, (current) => ({ ...current, baseCommit: onto }));
        coordination.notifyLane(
          lane.id,
          'queue',
          `Rebased "${lane.title}" cleanly onto ${lane.base}; your head is now ${result.head.slice(0, 7)}.`,
        );
      } else if (result.kind === 'conflict') {
        coordination.notifyLane(
          lane.id,
          'queue',
          `"${lane.title}" does not rebase cleanly onto ${lane.base} (conflicts in ${result.files.join(', ')}); rebase it yourself before your next commit.`,
        );
      } else if (result.reason === 'busy') {
        coordination.notifyLane(
          lane.id,
          'queue',
          `"${lane.title}" was not rebased while you work in it; rebase onto ${lane.base} before your next commit.`,
        );
      } else if (result.reason === 'dirty') {
        coordination.notifyLane(
          lane.id,
          'queue',
          `"${lane.title}" has uncommitted changes, so it was not rebased; rebase onto ${lane.base} before your next commit.`,
        );
      }
    }
    return results;
  }

  async #rebase(lane: CuckLane): Promise<RebaseResult> {
    if (lane.treeRemoved) return { laneId: lane.id, kind: 'skipped', reason: 'no_tree' };
    if (lane.tree.machineId !== null) return { laneId: lane.id, kind: 'skipped', reason: 'worker' };
    if (this.#options.busy?.(lane) === true) return { laneId: lane.id, kind: 'skipped', reason: 'busy' };
    try {
      const { head } = await this.#options.lanes.git.rebaseOnto(lane.tree.path, lane.base);
      return { laneId: lane.id, kind: 'rebased', head };
    } catch (error) {
      if (!(error instanceof GitServiceError) || error.code !== 'conflict') throw error;
      const files = error.details.files ?? [];
      // No conflicted files: git refused to start (uncommitted changes in the way).
      return files.length === 0
        ? { laneId: lane.id, kind: 'skipped', reason: 'dirty' }
        : { laneId: lane.id, kind: 'conflict', files };
    }
  }

  /** A lane came back conflicted: to a person when it is the threshold-th time, or nobody's agent is on it. */
  async #returned(
    laneId: string,
    hunks: readonly ConflictHunk[],
    files: readonly string[],
  ): Promise<Escalation | null> {
    const { lanes, coordination, projectId } = this.#options;
    const returns = (this.#returns.get(laneId) ?? 0) + 1;
    this.#returns.set(laneId, returns);
    const lane = await lanes.get(laneId);
    const agents = lane.workers.filter((worker) => worker.kind !== 'person');
    if (agents.length > 0 && returns < (this.#options.returnsBeforePerson ?? 2)) return null;
    const why = agents.length === 0 ? 'no agent works it' : `its agent sent it back ${String(returns)} times`;
    const body = hunks.length > 0 ? renderHunks(hunks, lane.base) : `  in ${files.join(', ')}`;
    const text = `"${lane.title}" (${lane.branch}) still has real conflicts with ${lane.base} and ${why}; a person needs to resolve:\n${body}`;
    coordination.post({ projectId, kind: 'question', from: INTEGRATOR_ROLE, laneIds: [laneId], text, people: [] });
    const escalation: Escalation = { projectId, laneId, title: lane.title, returns, hunks, text };
    this.#options.onEscalate?.(escalation);
    return escalation;
  }
}

/** Starts a project's integrator once it has more than one open lane, and stops it when it has one or none. */
export class IntegratorSupervisor {
  readonly #running = new Map<string, Integrator>();
  readonly #make: (projectId: string) => Integrator;
  readonly #lanes: (projectId: string) => LaneService;

  constructor(options: {
    readonly lanesOf: (projectId: string) => LaneService;
    readonly make: (projectId: string) => Integrator;
  }) {
    this.#lanes = options.lanesOf;
    this.#make = options.make;
  }

  running(projectId: string): Integrator | null {
    return this.#running.get(projectId) ?? null;
  }

  async ensure(projectId: string): Promise<Integrator | null> {
    const needed = await this.#lanes(projectId).needsIntegrator(projectId);
    const current = this.#running.get(projectId);
    if (!needed) {
      current?.stop();
      this.#running.delete(projectId);
      return null;
    }
    if (current !== undefined) return current;
    const made = this.#make(projectId);
    made.start();
    this.#running.set(projectId, made);
    return made;
  }
}
