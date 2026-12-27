/**
 * Best-of-N (A5.9; DESIGN § Harness ideas › Getting it right item 4): for a task marked hard, or after a failed
 * attempt, two or three agents (different models or approaches) work it in parallel LANES, each on its own branch.
 *
 *  - Each attempt is a lane opened through the lanes service's public API (one worktree and branch per attempt), so
 *    two attempts never touch each other's tree or index. This feature edits no lane internals.
 *  - The VERIFIER scores each attempt against the definition of done (`AttemptVerifierPort`); only an attempt the
 *    verifier agreed with may be picked, by the reviewer or a person. `recommend` ranks the passing ones; speed
 *    never decides.
 *  - SPEND is read per attempt and capped by the project's check budget (`CheckBudgetPort`, a default until A2b.16's
 *    switch drops in): at the cap a further attempt is refused and the ones still working stop (`capped`).
 *  - CLEANUP: a picked attempt's lane goes ready for the merge queue; the others' lanes are abandoned, kept for
 *    `graceMs` (their branches and trees stay readable), then their trees and branches are removed.
 */
import { randomUUID } from 'node:crypto';
import type { BestOfNRunCard } from '../../../src/api/contract/best-of-n.ts';
import type { PermissionMode } from '../../../src/api/contract/agent-parts.ts';
import { LANE_TITLE_MAX, type LaneService } from '../lanes/service.ts';
import { cardOf, passing, recommend, totalSpend } from './rules.ts';
import {
  BestOfNError,
  defaultCheckBudget,
  type Approach,
  type Attempt,
  type AttemptAgentPort,
  type AttemptVerifierPort,
  type BestOfNRun,
  type BestOfNStore,
  type BranchRemoverPort,
  type CheckBudgetPort,
} from './types.ts';

const HOUR = 60 * 60 * 1000;
const LIVE = new Set<Attempt['status']>(['working', 'verifying']);

export interface BestOfNOptions {
  readonly store: BestOfNStore;
  readonly lanes: LaneService;
  readonly agents: AttemptAgentPort;
  readonly verifier: AttemptVerifierPort;
  readonly branches: BranchRemoverPort;
  /** Default: `defaultCheckBudget`. */
  readonly budget?: CheckBudgetPort;
  /** How long the attempts that were not picked are kept (default an hour). */
  readonly graceMs?: number;
  readonly now?: () => number;
}

export interface OpenRunRequest {
  readonly projectId: string;
  readonly task: BestOfNRun['task'];
  readonly reason: BestOfNRun['reason'];
  readonly approaches: readonly Approach[];
  readonly base?: string;
  readonly mode: PermissionMode;
  readonly openedBy: string | null;
}

/** `<task> · <approach>`, the task title cut first when the two pass the lane table's limit (the approach stays readable). */
export function attemptTitle(task: string, label: string): string {
  const tail = ` · ${label}`;
  const room = LANE_TITLE_MAX - Array.from(tail).length;
  const head = Array.from(task);
  return head.length <= room ? task + tail : `${head.slice(0, Math.max(1, room - 1)).join('')}…${tail}`;
}

export class BestOfNService {
  readonly #o: BestOfNOptions;
  readonly #now: () => number;
  readonly #grace: number;

  constructor(options: BestOfNOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#grace = options.graceMs ?? HOUR;
  }

  async get(runId: string): Promise<BestOfNRun> {
    const run = await this.#o.store.get(runId);
    if (run === null) throw new BestOfNError('not_found', 'no such run');
    return run;
  }

  async #update(runId: string, change: (run: BestOfNRun) => BestOfNRun): Promise<BestOfNRun> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const run = await this.get(runId);
      if (await this.#o.store.replace(change(run), run.version)) return { ...change(run), version: run.version + 1 };
    }
    throw new BestOfNError('stale', 'the run kept changing; try again');
  }

  #patch(run: BestOfNRun, attemptId: string, change: Partial<Attempt>): BestOfNRun {
    return { ...run, attempts: run.attempts.map((a) => (a.id === attemptId ? { ...a, ...change } : a)) };
  }

  /** Opens a run and starts its attempts, each on its own branch. Two or three approaches, within the budget. */
  async open(request: OpenRunRequest): Promise<BestOfNRun> {
    const budget = await (this.#o.budget ?? defaultCheckBudget).forProject(request.projectId);
    if (request.approaches.length < 2) throw new BestOfNError('invalid', 'best-of-n needs at least two approaches');
    if (request.approaches.length > budget.maxAttempts) {
      throw new BestOfNError('limit', `this project allows ${String(budget.maxAttempts)} attempts at once`);
    }
    if (request.task.title.trim() === '') throw new BestOfNError('invalid', 'a run needs a task title');
    const run: BestOfNRun = {
      id: randomUUID(),
      projectId: request.projectId,
      task: request.task,
      reason: request.reason,
      base: request.base ?? 'main',
      mode: request.mode,
      openedBy: request.openedBy,
      attempts: [],
      status: 'running',
      pickedAttemptId: null,
      pickedBy: null,
      pickedAt: null,
      capUsd: budget.capUsd,
      maxAttempts: budget.maxAttempts,
      cleanupAt: null,
      cleanedAt: null,
      createdAt: this.#now(),
      version: 0,
    };
    await this.#o.store.insert(run);
    for (const approach of request.approaches) await this.addAttempt(run.id, approach);
    return this.get(run.id);
  }

  /** Starts one more attempt. Refused past the attempt limit, once the run's spend has reached its cap, or when closed. */
  async addAttempt(runId: string, approach: Approach): Promise<Attempt> {
    const before = await this.refreshSpend(runId);
    if (before.status === 'picked' || before.status === 'closed') throw new BestOfNError('closed', 'a pick was made');
    if (before.attempts.length >= before.maxAttempts) {
      throw new BestOfNError('limit', `a run holds at most ${String(before.maxAttempts)} attempts`);
    }
    if (totalSpend(before.attempts) >= before.capUsd) {
      throw new BestOfNError('budget', 'the run has spent its check budget');
    }
    const id = randomUUID();
    const branch = `best-of-n/${before.id.slice(0, 8)}/${String(before.attempts.length + 1)}`;
    const { lane } = await this.#o.lanes.open({
      projectId: before.projectId,
      title: attemptTitle(before.task.title, approach.label),
      branch,
      base: before.base,
      claims: [],
      mode: before.mode,
      workers: [{ kind: 'session', id, name: approach.label }],
      openedBy: before.openedBy,
      purpose: 'best_of_n',
    });
    const started = await this.#o.agents.start({ runId, attemptId: id, task: before.task, approach, lane });
    const attempt: Attempt = {
      id,
      approach,
      laneId: lane.id,
      branch,
      sessionId: started.sessionId,
      status: 'working',
      spentUsd: 0,
      verdict: null,
      finishedAt: null,
    };
    await this.#update(runId, (run) => ({ ...run, attempts: [...run.attempts, attempt] }));
    return attempt;
  }

  /** Reads each live attempt's spend; at the cap, stops the ones still working (`capped`). */
  async refreshSpend(runId: string): Promise<BestOfNRun> {
    const run = await this.get(runId);
    const spent = new Map<string, number>();
    for (const attempt of run.attempts) {
      if (attempt.sessionId !== null && LIVE.has(attempt.status)) {
        spent.set(attempt.id, await this.#o.agents.spentUsd(attempt.sessionId));
      }
    }
    const total = run.attempts.reduce((sum, a) => sum + (spent.get(a.id) ?? a.spentUsd), 0);
    const capped = total >= run.capUsd && run.status !== 'picked' && run.status !== 'closed';
    const stopping = capped ? run.attempts.filter((a) => a.status === 'working' && a.sessionId !== null) : [];
    for (const attempt of stopping) await this.#o.agents.stop(attempt.sessionId ?? '');
    return this.#update(runId, (current) => ({
      ...current,
      attempts: current.attempts.map((a) => ({
        ...a,
        spentUsd: spent.get(a.id) ?? a.spentUsd,
        status: stopping.some((s) => s.id === a.id) && a.status === 'working' ? 'capped' : a.status,
      })),
    }));
  }

  /** Scores an attempt whose agent has stopped: the verifier over the definition of done, on the branch's head. */
  async verify(runId: string, attemptId: string, signal: AbortSignal): Promise<BestOfNRun> {
    const run = await this.get(runId);
    const attempt = run.attempts.find((a) => a.id === attemptId);
    if (attempt === undefined) throw new BestOfNError('not_found', 'no such attempt');
    if (attempt.status !== 'working' && attempt.status !== 'failed') {
      throw new BestOfNError('invalid', `an attempt that is ${attempt.status} is not scored`);
    }
    // Scored on what its agent committed: wait until the session's turn is over and its work is on the branch.
    if (attempt.sessionId !== null) await this.#o.agents.finished?.(attempt.sessionId, signal);
    await this.#update(runId, (r) => this.#patch(r, attemptId, { status: 'verifying' }));
    const lane = await this.#o.lanes.get(attempt.laneId);
    const commit = await this.#o.lanes.git.resolve(lane.branch);
    if (commit === null) throw new BestOfNError('invalid', 'the attempt has no commit');
    const answer = await this.#o.verifier.verify(
      { runId, attemptId, sessionId: attempt.sessionId, task: run.task, lane, commit },
      signal,
    );
    await this.#o.lanes.recordTest(lane.id, { status: answer.agrees ? 'passed' : 'failed', commit });
    const now = this.#now();
    const spent = attempt.sessionId === null ? attempt.spentUsd : await this.#o.agents.spentUsd(attempt.sessionId);
    const done = await this.#update(runId, (r) => ({
      ...this.#patch(r, attemptId, {
        status: answer.agrees ? 'passed' : 'failed',
        verdict: { agrees: answer.agrees, reasons: answer.reasons, commit, at: now },
        finishedAt: now,
        spentUsd: spent,
      }),
    }));
    const settled = !done.attempts.some((a) => LIVE.has(a.status));
    if (settled && passing(done.attempts).length > 0 && done.status === 'running') {
      return this.#update(runId, (r) => ({ ...r, status: 'awaiting_pick' }));
    }
    return done;
  }

  /** The verifier's own pick among the passing attempts (null when none passed). */
  async recommended(runId: string): Promise<Attempt | null> {
    return recommend((await this.get(runId)).attempts);
  }

  /** The reviewer's pick: the verifier's recommendation, refused when the verifier agreed with none. */
  async pickRecommended(runId: string, by: string): Promise<BestOfNRun> {
    const run = await this.get(runId);
    const choice = recommend(run.attempts);
    if (choice === null) throw new BestOfNError('not_verified', 'the verifier agreed with no attempt yet');
    return this.pick(runId, choice.id, by);
  }

  /** The project's runs, oldest first. */
  list(projectId: string): Promise<readonly BestOfNRun[]> {
    return this.#o.store.listByProject(projectId);
  }

  /** Cleans every picked run of the project whose grace period is over (a read of the runs calls it). */
  async cleanupDue(projectId: string): Promise<number> {
    let cleaned = 0;
    for (const run of await this.#o.store.listByProject(projectId)) {
      if (run.status !== 'picked' || run.cleanupAt === null || this.#now() < run.cleanupAt) continue;
      cleaned += (await this.cleanup(run.id)).removed.length;
    }
    return cleaned;
  }

  /**
   * The reviewer's or a person's pick. Only an attempt the verifier agreed with may be picked; its lane goes ready
   * for the merge queue, the others stop and their lanes are abandoned and kept for the grace period.
   */
  async pick(runId: string, attemptId: string, by: string): Promise<BestOfNRun> {
    const run = await this.get(runId);
    if (run.status === 'picked' || run.status === 'closed') throw new BestOfNError('closed', 'a pick was made');
    const chosen = run.attempts.find((a) => a.id === attemptId);
    if (chosen === undefined) throw new BestOfNError('not_found', 'no such attempt');
    if (chosen.verdict?.agrees !== true) {
      throw new BestOfNError('not_verified', 'only an attempt the verifier agreed with can be picked');
    }
    const now = this.#now();
    for (const other of run.attempts.filter((a) => a.id !== attemptId)) {
      if (other.status === 'working' && other.sessionId !== null) await this.#o.agents.stop(other.sessionId);
      await this.#o.lanes.abandon(other.laneId);
    }
    await this.#o.lanes.markReady(chosen.laneId);
    return this.#update(runId, (r) => ({
      ...r,
      attempts: r.attempts.map((a) => ({
        ...a,
        status: a.id === attemptId ? 'picked' : a.status === 'working' ? 'stopped' : 'not_picked',
      })),
      status: 'picked',
      pickedAttemptId: attemptId,
      pickedBy: by,
      pickedAt: now,
      cleanupAt: now + this.#grace,
    }));
  }

  /** After the grace period: removes the losers' trees and branches. Answers the branches removed and those kept. */
  async cleanup(runId: string): Promise<{ readonly removed: readonly string[]; readonly kept: readonly string[] }> {
    const run = await this.get(runId);
    if (run.status !== 'picked' || run.cleanupAt === null || this.#now() < run.cleanupAt) {
      return { removed: [], kept: run.attempts.filter((a) => a.id !== run.pickedAttemptId).map((a) => a.branch) };
    }
    await this.#o.lanes.cleanup(run.projectId);
    const removed: string[] = [];
    const kept: string[] = [];
    for (const attempt of run.attempts.filter((a) => a.id !== run.pickedAttemptId)) {
      const lane = await this.#o.lanes.get(attempt.laneId);
      if (!lane.treeRemoved) {
        kept.push(attempt.branch);
        continue;
      }
      await this.#o.branches.remove(attempt.branch);
      removed.push(attempt.branch);
    }
    if (kept.length === 0) await this.#update(runId, (r) => ({ ...r, status: 'closed', cleanedAt: this.#now() }));
    return { removed, kept };
  }

  /** What the attempt cards show. */
  async card(runId: string): Promise<BestOfNRunCard> {
    return cardOf(await this.get(runId));
  }
}
