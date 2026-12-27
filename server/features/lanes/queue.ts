/**
 * The merge queue (A2.21, A2.23, A2b.9; DESIGN § Merging: a queue and an integrator). A `ready` lane joins it; the
 * queue takes lanes in dependency order (a lane waits for the lanes it depends on), merges each onto the CURRENT
 * head of its base on a snapshot that moves nothing, runs the full gate on that exact commit, and only on green
 * moves the base, with a compare-and-swap (`CuckGitService.advanceAfterGate`). So the base only ever moves to a
 * green state:
 *
 *   conflict  → the integrator's policy (`conflicts`, ./integrator) resolves trivial hunks itself; a real conflict
 *               sends the lane back to `active` and its agent gets the conflicting hunks (or the files, without one)
 *   red gate  → back to `active`, its agent gets the summary; the base did not move
 *   green     → the base moves, the lane is `merged`, and every other open lane hears "main moved to <sha>" through
 *               the coordination log and its inbox (`announce`)
 *   an error  → (git, the gate's machine, anything thrown) back to `active`, its agent told why; never left `merging`
 *
 * A lane is `merging` only while a run holds it. One a run left there (a restart mid-gate, or a throw before that
 * was fixed) is recovered at the start of the next run (`recover`): `ready` again, or `merged` when its
 * base already holds all of it.
 *
 * The integrator (./integrator/integrator.ts) drives this and rebases the other lanes after a move; a person can too.
 */
import type { CoordinationService } from '../coordination/service.ts';
import { GitServiceError } from '../git/errors.ts';
import { renderHunks, type ConflictHunk, type TrivialRule } from './integrator/conflicts.ts';
import type { LaneService } from './service.ts';
import { OPEN_STATUSES, type CuckLane, type LaneStore } from './store.ts';

/**
 * Whether the base may move now (./merge-back.ts: the tree that has it checked out is clean and no turn runs in it):
 * null when it may, else why not. A held lane waits (`waiting`) and moves nothing; it is asked before the merge is
 * prepared and again right before the base moves, so a folder that became busy while the gate ran holds it too.
 */
export type MergeHold = (lane: CuckLane) => Promise<string | null>;

/** The full gate for one commit (the project's test command, on a snapshot of it). */
export type MergeGate = (
  commit: string,
  lane: CuckLane,
) => Promise<{ readonly passed: boolean; readonly summary: string }>;

/** What a conflict policy made of one conflicted merge. */
export type ConflictAttempt =
  | { readonly resolved: true; readonly rules: readonly TrivialRule[] }
  | { readonly resolved: false; readonly hunks: readonly ConflictHunk[] };

/** Resolves what needs no judgement in the conflicted files under `dir` (writing them), or answers the real hunks. */
export interface ConflictPolicy {
  attempt(dir: string, files: readonly string[]): Promise<ConflictAttempt>;
}

export type MergeOutcome =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'merged';
      readonly laneId: string;
      readonly commit: string;
      /** The base's commit before the move. */
      readonly from: string;
      /** The trivial conflicts the policy resolved on the way (none: a clean merge). */
      readonly resolved: readonly TrivialRule[];
    }
  | {
      readonly kind: 'conflict';
      readonly laneId: string;
      readonly files: readonly string[];
      readonly hunks: readonly ConflictHunk[];
    }
  | { readonly kind: 'red'; readonly laneId: string; readonly summary: string }
  /** The merge could not be made or checked (git, the gate's machine): nothing moved, the lane is back to active. */
  | { readonly kind: 'error'; readonly laneId: string; readonly message: string }
  | { readonly kind: 'stale'; readonly laneId: string }
  | { readonly kind: 'held'; readonly laneId: string; readonly why: string };

export interface MergeQueueOptions {
  readonly lanes: LaneService;
  readonly store: LaneStore;
  readonly coordination: CoordinationService;
  readonly gate: MergeGate;
  readonly conflicts?: ConflictPolicy;
  /** What holds the base (absent: nothing does). */
  readonly hold?: MergeHold;
  readonly now?: () => number;
}

type Prepared =
  | { readonly ok: true; readonly sha: string; readonly rules: readonly TrivialRule[] }
  | { readonly ok: false; readonly files: readonly string[]; readonly hunks: readonly ConflictHunk[] };

export class MergeQueue {
  readonly #lanes: LaneService;
  readonly #store: LaneStore;
  readonly #coordination: CoordinationService;
  readonly #gate: MergeGate;
  readonly #conflicts: ConflictPolicy | undefined;
  readonly #hold: MergeHold | undefined;
  readonly #now: () => number;
  /** One merge at a time per project. */
  readonly #running = new Map<string, Promise<MergeOutcome>>();

  constructor(options: MergeQueueOptions) {
    this.#lanes = options.lanes;
    this.#store = options.store;
    this.#coordination = options.coordination;
    this.#gate = options.gate;
    this.#conflicts = options.conflicts;
    this.#hold = options.hold;
    this.#now = options.now ?? Date.now;
  }

  /** Whether a gate verdict lets the base move (only a pass does). */
  protected accept(verdict: { readonly passed: boolean }): boolean {
    return verdict.passed;
  }

  /** The ready lanes in the order the queue takes them: dependencies merged first, then oldest first. */
  async order(projectId: string): Promise<readonly CuckLane[]> {
    const lanes = await this.#store.listByProject(projectId);
    const merged = new Set(lanes.filter((lane) => lane.status === 'merged').map((lane) => lane.id));
    return lanes
      .filter((lane) => lane.status === 'ready' && lane.dependsOn.every((id) => merged.has(id)))
      .sort((a, b) => a.updatedAt - b.updatedAt || a.createdAt - b.createdAt);
  }

  /**
   * The lanes of `projectId` a finished run left `merging` (see the header), taken back: `merged` when the base
   * already holds every commit of the lane, else `ready` (queued again). Nothing while a run of this queue is merging.
   * Answers the lanes it changed.
   */
  async recover(projectId: string): Promise<readonly CuckLane[]> {
    if (this.#running.has(projectId)) return [];
    return this.#recover(projectId);
  }

  async #recover(projectId: string): Promise<readonly CuckLane[]> {
    const stranded = (await this.#store.listByProject(projectId)).filter((lane) => lane.status === 'merging');
    const changed: CuckLane[] = [];
    for (const lane of stranded) {
      const counts = await this.#lanes.git.aheadBehind(lane.branch, lane.base).catch(() => null);
      const landed = counts?.ahead === 0;
      changed.push(
        await this.#lanes.update(lane.id, (current) =>
          current.status !== 'merging'
            ? current
            : landed
              ? { ...current, status: 'merged', endedAt: this.#now() }
              : { ...current, status: 'ready' },
        ),
      );
    }
    return changed;
  }

  /** Merges the next lane of `projectId`, if any. Concurrent calls for one project share one run. */
  mergeNext(projectId: string): Promise<MergeOutcome> {
    const running = this.#running.get(projectId);
    if (running !== undefined) return running;
    const run = this.#recover(projectId)
      .then(() => this.#mergeNext(projectId))
      .finally(() => this.#running.delete(projectId));
    this.#running.set(projectId, run);
    return run;
  }

  /**
   * "main moved": the coordination log's entry, and an event for every other open lane's agents at their next step
   * boundary. The integrator then rebases each lane that rebases cleanly.
   */
  protected async announce(projectId: string, lane: CuckLane, commit: string): Promise<void> {
    const text = `${lane.base} moved to ${commit.slice(0, 7)} (merged "${lane.title}"); rebase before your next commit.`;
    const others = (await this.#store.listByProject(projectId)).filter(
      (other) => other.id !== lane.id && OPEN_STATUSES.has(other.status),
    );
    this.#coordination.post({ projectId, kind: 'main_moved', from: 'system', laneIds: [], text, people: [] });
    for (const other of others) this.#coordination.notifyLane(other.id, 'queue', text);
  }

  /** The lane held by what holds its base (it waits), or null. */
  async #held(lane: CuckLane): Promise<MergeOutcome | null> {
    const why = (await this.#hold?.(lane)) ?? null;
    if (why === null) return null;
    await this.#lanes.update(lane.id, (current) => ({ ...current, status: 'waiting' }));
    return { kind: 'held', laneId: lane.id, why };
  }

  /** The lane merged onto `expected` on a snapshot, trivial conflicts resolved by the policy; or the real ones. */
  async #prepare(lane: CuckLane, expected: string): Promise<Prepared> {
    const policy = this.#conflicts;
    const attempts: ConflictAttempt[] = [];
    const resolve =
      policy === undefined
        ? undefined
        : async (conflict: { readonly dir: string; readonly files: readonly string[] }): Promise<boolean> => {
            const attempt = await policy.attempt(conflict.dir, conflict.files);
            attempts.push(attempt);
            return attempt.resolved;
          };
    const last = (): ConflictAttempt | undefined => attempts.at(-1);
    try {
      const made = await this.#lanes.git.prepareMerge(
        expected,
        lane.branch,
        `chore(merge): ${lane.title} (${lane.branch})`,
        resolve,
      );
      const attempt = last();
      return { ok: true, sha: made.sha, rules: attempt?.resolved === true ? attempt.rules : [] };
    } catch (error) {
      if (!(error instanceof GitServiceError) || error.code !== 'conflict') throw error;
      const attempt = last();
      return { ok: false, files: error.details.files ?? [], hunks: attempt?.resolved === false ? attempt.hunks : [] };
    }
  }

  async #mergeNext(projectId: string): Promise<MergeOutcome> {
    const next = (await this.order(projectId))[0];
    if (next === undefined) return { kind: 'idle' };
    const held = await this.#held(next);
    if (held !== null) return held;
    const lane = await this.#lanes.update(next.id, (current) => ({ ...current, status: 'merging' }));
    const back = async (): Promise<void> => {
      await this.#lanes.update(lane.id, (current) => ({ ...current, status: 'active' }));
    };
    try {
      return await this.#merge(projectId, lane, back);
    } catch (error) {
      // Never left `merging` (one issue): back to its agent with what went wrong; the base did not move.
      const message = error instanceof Error ? error.message : String(error);
      await back();
      this.#coordination.notifyLane(
        lane.id,
        'queue',
        `"${lane.title}" could not be merged onto ${lane.base}: ${message}. ${lane.base} did not move; mark it ready again to retry.`,
      );
      return { kind: 'error', laneId: lane.id, message };
    }
  }

  /** The merge of `lane` (already `merging`): prepared, gated and landed, or sent `back`. */
  async #merge(projectId: string, lane: CuckLane, back: () => Promise<void>): Promise<MergeOutcome> {
    const git = this.#lanes.git;
    const expected = await git.resolve(lane.base);
    if (expected === null) {
      await back();
      return { kind: 'stale', laneId: lane.id };
    }
    const prepared = await this.#prepare(lane, expected);
    if (!prepared.ok) {
      await back();
      const { files, hunks } = prepared;
      const detail = hunks.length > 0 ? `:\n${renderHunks(hunks, lane.base)}\n` : ` in ${files.join(', ')}. `;
      this.#coordination.notifyLane(
        lane.id,
        'queue',
        `"${lane.title}" does not merge onto ${lane.base}; real conflicts${detail}Rebase and resolve them, then mark it ready again.`,
      );
      return { kind: 'conflict', laneId: lane.id, files, hunks };
    }
    const commit = prepared.sha;
    const verdict = await this.#gate(commit, lane);
    if (!this.accept(verdict)) {
      await back();
      this.#coordination.notifyLane(
        lane.id,
        'queue',
        `The merge gate failed for "${lane.title}" on ${commit.slice(0, 7)}: ${verdict.summary}. ${lane.base} did not move.`,
      );
      return { kind: 'red', laneId: lane.id, summary: verdict.summary };
    }
    // The base's tree may have become busy while the gate ran: then it waits, and nothing moves.
    const late = await this.#held(lane);
    if (late !== null) return late;
    try {
      await git.advanceAfterGate(lane.base, commit, expected, { status: 'passed', testedSha: commit });
    } catch (error) {
      if (!(error instanceof GitServiceError) || (error.code !== 'stale' && error.code !== 'conflict')) throw error;
      // The base moved while the gate ran: the tested commit is no longer the one that would land. Try again later.
      await this.#lanes.update(lane.id, (current) => ({ ...current, status: 'ready' }));
      return { kind: 'stale', laneId: lane.id };
    }
    await this.#lanes.update(lane.id, (current) => ({ ...current, status: 'merged', endedAt: this.#now() }));
    await this.announce(projectId, lane, commit);
    return { kind: 'merged', laneId: lane.id, commit, from: expected, resolved: prepared.rules };
  }
}
