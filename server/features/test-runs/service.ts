/**
 * Background tests on snapshots (A2.22; DESIGN § Tests that never block the agent):
 *
 *  - BACKGROUND: `start` answers at once with a job id (`run_tests`); the agent carries on. The result reaches the
 *    session at its next step boundary as an event naming the commit ("lane auth: 3 of 212 failed on 4f2a…").
 *  - ON A SNAPSHOT: the lane's tree is checkpointed (a hidden-ref commit of the whole tree, the tool host's
 *    `checkpoint.create`) or, when clean, its HEAD; that commit is checked out in a worktree of its own and tested
 *    there, so the agent keeps editing. A result for a commit older than the lane's head is STALE.
 *  - TARGETED: changes since the lane's base pick the affected tests from the import graph (./selection.ts); a change
 *    the graph cannot place runs everything, and the job says so (`note`). The merge queue's full gate is
 *    `targeted: false`.
 *  - THE TREE'S OWN RUNNER (./commands.ts): the project's test command, else what the tree's packages use (vitest from
 *    its config's folder, a package's own `node --import tsx --test` script, …), the selected files in place of its
 *    file patterns. A runner that could not load the test files (a tree with nothing installed, a vitest file under
 *    plain node) ends as an ERROR that says the runner could not start, never as failed tests (./outcome.ts), and names
 *    a tree with nothing installed.
 *  - CACHED by tree and command: an unchanged tree is never tested twice (a job in flight for the same key is shared).
 *  - PLACED: each run waits for its share of a machine (`PlacementPort`, the hub's admission queue today), and
 *    "waiting for a machine" is visible on the job.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { TestRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { TestJobStatus } from '../../../src/api/contract/agents.ts';
import { testRunPlan } from './commands.ts';
import { classifyOutput, errorOutput, mergeOutputs, missingInstall } from './outcome.ts';
import { affectedTests, importGraph, isTestFile } from './selection.ts';
import { type Job, type StartTestsRequest, type TestJobServiceOptions, type TestJobView } from './types.ts';

export type { StartTestsRequest, TestExecutor, TestJobServiceOptions, TestJobView, TestResultEvent } from './types.ts';

const statusOf = (output: TestRunOutput): TestJobStatus =>
  output.status === 'passed'
    ? 'passed'
    : output.status === 'failed'
      ? 'failed'
      : output.status === 'cancelled'
        ? 'cancelled'
        : 'error';

export class TestJobService {
  readonly #options: TestJobServiceOptions;
  readonly #now: () => number;
  readonly #jobs = new Map<string, Job>();
  /** key (tree + command + selection) → the finished output. */
  readonly #cache = new Map<string, TestRunOutput>();
  /** key → the job running it now. */
  readonly #inFlight = new Map<string, Job>();
  /** How many runs really executed (the cache's proof reads it). */
  executed = 0;

  constructor(options: TestJobServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  async #snapshot(request: StartTestsRequest): Promise<{ snapshot: string; head: string }> {
    const git = this.#options.git;
    const head = await git.resolve('HEAD', request.worktree);
    if (head === null) throw new Error('the lane has no commit to test');
    if (request.at !== undefined) return { snapshot: request.at, head };
    if (this.#options.checkpoint === null) return { snapshot: head, head };
    const snapshot = await this.#options.checkpoint(request.worktree, `test snapshot: ${request.label}`);
    // A clean tree's checkpoint has HEAD's tree: test HEAD itself, so the result can name the lane's real commit.
    const same = (await git.treeOf(snapshot)) === (await git.treeOf(head));
    return { snapshot: same ? head : snapshot, head };
  }

  /** A finished output for exactly this tree, command and selection, if one exists. */
  protected cacheLookup(key: string): TestRunOutput | undefined {
    return this.#cache.get(key);
  }

  /** A result is stale once the branch's head is no longer the head it was taken from. */
  protected isStale(headAtSnapshot: string, currentHead: string | null): boolean {
    return currentHead !== null && currentHead !== headAtSnapshot;
  }

  /** Starts a run in the background; answers at once. */
  async start(request: StartTestsRequest): Promise<TestJobView> {
    const git = this.#options.git;
    const { snapshot, head } = await this.#snapshot(request);
    const tree = await git.treeOf(snapshot);
    // A run that is not targeted: the files the caller named (none: the whole suite).
    let files: readonly string[] | null =
      !request.targeted && request.files !== undefined && request.files.length > 0 ? request.files : null;
    let note: string | null = request.note ?? null;
    if (request.targeted) {
      const base = await git.resolve(request.base);
      if (base === null) note = `Every test runs: the base to compare with (${request.base}) could not be found.`;
      else {
        const changed = await git.changedFiles(base, snapshot);
        const dir = await git.snapshot(snapshot);
        try {
          const graph = await importGraph(dir, this.#options.dataFolder);
          files = affectedTests(graph, changed);
          if (files === null) {
            const unplaced = changed.filter((file) => !graph.has(file) && !isTestFile(file)).slice(0, 5);
            note = `Every test runs: the change touched ${unplaced.join(', ')}, which no test imports by a relative path, so the tests it affects cannot be told.`;
          } else if (files.length === 0)
            note =
              changed.length === 0
                ? `No test runs: nothing changed since ${base.slice(0, 12)}.`
                : `No test runs: no test reaches the ${String(changed.length)} changed files.`;
        } finally {
          await git.dropSnapshot(dir);
        }
      }
    }
    const key = createHash('sha256')
      .update(`${tree}\0${request.command ?? ''}\0${files === null ? '*' : files.join('\n')}`)
      .digest('hex');
    const job: Job = {
      id: randomUUID(),
      request,
      snapshot,
      head,
      key,
      files,
      note,
      commands: [],
      status: 'queued',
      cached: false,
      output: null,
      machineId: null,
      waitingFor: null,
      startedAt: null,
      finishedAt: null,
      done: Promise.resolve(),
    };
    this.#jobs.set(job.id, job);
    const cached = this.cacheLookup(key);
    const shared = this.#inFlight.get(key);
    if (cached !== undefined) {
      this.#finish(job, cached, true);
    } else if (files !== null && files.length === 0) {
      this.#finish(
        job,
        { ...errorOutput(note ?? 'No test reaches the changed files.'), status: 'passed', exitCode: 0 },
        false,
      );
    } else if (shared !== undefined) {
      job.done = shared.done.then(() => {
        if (shared.output !== null) this.#finish(job, shared.output, true);
      });
    } else {
      this.#inFlight.set(key, job);
      job.done = this.#run(job).finally(() => this.#inFlight.delete(key));
    }
    return this.view(job.id);
  }

  async #run(job: Job): Promise<void> {
    const git = this.#options.git;
    const placement = this.#options.placement;
    let ticket = await placement.place(
      {
        kind: 'test',
        ledger:
          job.request.sessionId === null
            ? { kind: 'project', projectId: job.request.projectId }
            : { kind: 'session', projectId: job.request.projectId, sessionId: job.request.sessionId },
        // One core by default: a hub's own reservation is half its cores, so a 2-core host (apphost's container)
        // reserves 1, and a 2-core ask could never be placed: every done-check test there ended "No machine's
        // reservation could ever fit this request" (ideal local test 1, 2026-11-26). The ask is admission's count,
        // not a cap on the run.
        resources: { ...(this.#options.resources ?? { memoryBytes: 2 * 1024 ** 3, cpus: 1 }), gpu: false },
        machineId: null,
        label: `tests · ${job.request.label}`,
      },
      new AbortController().signal,
    );
    if (ticket.status.state === 'queued') {
      job.waitingFor = `waiting for a machine (position ${String(ticket.status.position)})`;
      ticket = placement.placed === undefined ? ticket : await placement.placed(ticket.ticketId);
    }
    if (ticket.status.state !== 'placed') {
      const reason = ticket.status.state === 'refused' ? ticket.status.reason : 'not placed';
      this.#finish(job, errorOutput(reason), false);
      return;
    }
    job.waitingFor = null;
    job.machineId = ticket.status.machineId;
    job.status = 'running';
    job.startedAt = this.#now();
    let dir: string | null = null;
    try {
      // Inside the try: a checkout git refuses ends the job as an error and frees the machine, never a lost rejection.
      dir = await git.snapshot(job.snapshot);
      const plan = await testRunPlan(dir, job.request.command, job.files);
      job.commands = plan.steps.map((step) => step.command);
      if (plan.uncovered.length > 0) {
        const listed = `Not run (no runner is known for them): ${plan.uncovered.join('; ')}`;
        job.note = job.note === null ? listed : `${job.note} ${listed}`;
      }
      let output: TestRunOutput;
      if (plan.steps.length === 0)
        output = errorOutput(`The test runner could not start: ${plan.uncovered.join('; ')}`);
      else {
        this.executed += 1;
        const outputs: TestRunOutput[] = [];
        for (const step of plan.steps) {
          outputs.push(
            await this.#options.executor.run({
              cwd: dir,
              command: step.command,
              files: null,
              signal: new AbortController().signal,
              source: job.request.worktree,
            }),
          );
        }
        output = classifyOutput(mergeOutputs(outputs));
        // A runner that could not start in a tree with nothing installed: say what to do about it.
        if (output.status === 'error' && output.summary.total === 0) {
          for (const step of plan.steps) {
            const missing = await missingInstall(job.request.worktree, step.dir);
            if (missing !== null) {
              output = { ...output, output: `${missing}\n\n${output.output}` };
              break;
            }
          }
        }
      }
      if (output.status === 'passed' || output.status === 'failed') this.#cache.set(job.key, output);
      this.#finish(job, output, false);
    } catch (error) {
      this.#finish(job, errorOutput(error instanceof Error ? error.message : 'failed'), false);
    } finally {
      try {
        if (dir !== null) await git.dropSnapshot(dir);
      } finally {
        await placement.release(ticket.ticketId);
      }
    }
  }

  #finish(job: Job, output: TestRunOutput, cached: boolean): void {
    job.output = output;
    job.cached = cached;
    job.status = statusOf(output);
    job.finishedAt = this.#now();
    job.startedAt ??= job.finishedAt;
    const summary = output.summary;
    const counts =
      job.status === 'error' || job.status === 'cancelled'
        ? `${job.status} (${output.output.slice(0, 200)})`
        : summary.failed > 0
          ? `${String(summary.failed)} of ${String(summary.total)} failed`
          : `${String(summary.passed)} of ${String(summary.total)} passed`;
    const where = job.request.laneId === null ? job.request.branch : `lane ${job.request.label}`;
    this.#options.onResult?.({
      jobId: job.id,
      sessionId: job.request.sessionId,
      laneId: job.request.laneId,
      status: job.status,
      commit: job.snapshot,
      text: `${where}: ${counts} on ${job.snapshot.slice(0, 7)}${cached ? ' (cached: this tree was tested already)' : ''}.`,
    });
  }

  /** Waits for a job to settle (tests and the merge gate). */
  async settled(jobId: string): Promise<TestJobView> {
    const job = this.#jobs.get(jobId);
    if (job === undefined) throw new Error('no such test job');
    await job.done;
    return this.view(jobId);
  }

  /** A job as `get_test_job` and the lanes view read it; `stale` is decided now, against the branch's head. */
  async view(jobId: string): Promise<TestJobView> {
    const job = this.#jobs.get(jobId);
    if (job === undefined) throw new Error('no such test job');
    const current = await this.#options.git.resolve(job.request.branch);
    const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());
    return {
      id: job.id,
      projectId: job.request.projectId,
      sessionId: job.request.sessionId,
      laneId: job.request.laneId,
      command: job.commands.length > 0 ? job.commands.join(' ; ') : (job.request.command ?? ''),
      snapshot: job.snapshot,
      status: job.status,
      stale: this.isStale(job.head, current),
      cached: job.cached,
      summary: job.output === null || job.status === 'error' ? null : job.output.summary,
      machineId: job.machineId,
      startedAt: iso(job.startedAt),
      finishedAt: iso(job.finishedAt),
      files: job.files,
      note: job.note,
      waitingFor: job.waitingFor,
      output: job.output === null ? null : job.output.output.slice(-8000),
    };
  }

  /** A project's (or one lane's) jobs, newest first. */
  async list(projectId: string, laneId?: string): Promise<readonly TestJobView[]> {
    const jobs = [...this.#jobs.values()]
      .filter((job) => job.request.projectId === projectId && (laneId === undefined || job.request.laneId === laneId))
      .reverse();
    return Promise.all(jobs.map((job) => this.view(job.id)));
  }
}
