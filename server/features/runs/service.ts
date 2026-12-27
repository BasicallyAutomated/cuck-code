/**
 * The runs of this server (ledger A4.1): start one (checked first: ./spec.ts), read one, list a project's, stop one,
 * read an artifact. Runs live in memory, like background test jobs (../test-runs/service.ts): a restart forgets them,
 * and `close` (the server shutting down) stops each one and waits for its teardown, so no run outlives the server
 * with a sandbox, a lease or a process left behind.
 */
import { randomUUID } from 'node:crypto';
import type { Run, RunArtifactContent, StartRunRequest } from '../../../src/api/contract/runs.ts';
import { HttpError } from '../../core/errors.ts';
import type { RunOrchestrator } from './orchestrator.ts';
import { addEvent, newRunRecord, runView, type RunRecord } from './record.ts';
import { runProblem } from './spec.ts';

export { RunOrchestrator } from './orchestrator.ts';
export type { RoleHost, RoleHostProvider } from './types.ts';

/** How many runs one server keeps (oldest finished ones are forgotten first). */
const KEEP = 200;
/** Runs one person may have going at once. */
export const MAX_ACTIVE_PER_PERSON = 4;

const ACTIVE = new Set<Run['state']>(['starting', 'running', 'collecting']);

export class RunsService {
  readonly #orchestrator: RunOrchestrator;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #runs = new Map<string, RunRecord>();

  constructor(options: {
    readonly orchestrator: RunOrchestrator;
    readonly now?: () => number;
    readonly newId?: () => string;
  }) {
    this.#orchestrator = options.orchestrator;
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? randomUUID;
  }

  /** Starts a run in the background; answers at once (its roles are still `waiting`). */
  start(input: {
    readonly projectId: string;
    readonly userId: string;
    readonly serverAdmin: boolean;
    readonly sourceDir: string | null;
    readonly request: StartRunRequest;
  }): Run {
    const problem = runProblem(input.request);
    if (problem !== null) throw new HttpError('validation', problem);
    const active = [...this.#runs.values()].filter((run) => run.userId === input.userId && ACTIVE.has(run.state));
    if (active.length >= MAX_ACTIVE_PER_PERSON)
      throw new HttpError('conflict', `At most ${String(MAX_ACTIVE_PER_PERSON)} of your runs go at once.`);
    const run = newRunRecord({ id: this.#newId(), ...input, now: this.#now() });
    this.#runs.set(run.id, run);
    this.#forgetOld();
    run.done = this.#orchestrator.execute(run);
    return runView(run);
  }

  record(runId: string): RunRecord | undefined {
    return this.#runs.get(runId);
  }

  view(runId: string): Run {
    const run = this.#runs.get(runId);
    if (run === undefined) throw new HttpError('not_found', 'No such run.');
    return runView(run);
  }

  /** A project's runs, newest first. */
  list(projectId: string): readonly Run[] {
    return [...this.#runs.values()]
      .filter((run) => run.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(runView);
  }

  /** Stops a run: its teardown runs as for any end. Answers once it is torn down. */
  async stop(runId: string): Promise<Run> {
    const run = this.#runs.get(runId);
    if (run === undefined) throw new HttpError('not_found', 'No such run.');
    if (ACTIVE.has(run.state) && run.endCause === null) {
      run.endCause = 'stopped';
      addEvent(run, this.#now(), 'stopped', null, 'Stopped.');
      run.abort.abort();
    }
    await run.done;
    return runView(run);
  }

  /** Waits for a run's end (tests and the verify). */
  async settled(runId: string): Promise<Run> {
    const run = this.#runs.get(runId);
    if (run === undefined) throw new HttpError('not_found', 'No such run.');
    await run.done;
    return runView(run);
  }

  artifact(runId: string, artifactId: string): RunArtifactContent {
    const run = this.#runs.get(runId);
    const artifact = run?.artifacts.find((candidate) => candidate.id === artifactId);
    if (artifact === undefined) throw new HttpError('not_found', 'No such artifact.');
    if (artifact.content === null)
      throw new HttpError('not_found', artifact.reason ?? 'That artifact was not read back.');
    const { id, role, path, sizeBytes, reason } = artifact;
    return {
      artifact: { id, role, path, sizeBytes, reason },
      content: artifact.content,
      truncated: artifact.truncated,
    };
  }

  /** Stops every run still going and waits for their teardowns (the server shutting down). */
  async close(): Promise<void> {
    await Promise.all([...this.#runs.values()].filter((run) => ACTIVE.has(run.state)).map((run) => this.stop(run.id)));
  }

  #forgetOld(): void {
    const finished = [...this.#runs.values()]
      .filter((run) => !ACTIVE.has(run.state))
      .sort((a, b) => a.createdAt - b.createdAt);
    while (this.#runs.size > KEEP && finished.length > 0) {
      const oldest = finished.shift();
      if (oldest !== undefined) this.#runs.delete(oldest.id);
    }
  }
}
