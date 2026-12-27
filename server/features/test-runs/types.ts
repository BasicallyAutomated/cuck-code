/** Background tests: the shapes (./service.ts re-exports them). */
import type { PlacementPort, PlacementTicket } from '../../../packages/agent-runtime/src/ports.ts';
import type { TestRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { TestJobStatus, TestJobSummary } from '../../../src/api/contract/agents.ts';
import type { CuckGitService } from '../git/service.ts';

export interface TestExecutor {
  /** Runs `command` (plus `files`, when targeted) in `cwd`; never throws for a failing test. */
  run(request: {
    readonly cwd: string;
    readonly command: string;
    readonly files: readonly string[] | null;
    readonly signal: AbortSignal;
    /**
     * The tree the snapshot in `cwd` was taken from (a checkout has no installed dependencies: an executor may lend
     * the source's, ../lanes/tool-ports.ts › projectExecutor).
     */
    readonly source?: string;
  }): Promise<TestRunOutput>;
}

export interface StartTestsRequest {
  readonly projectId: string;
  readonly sessionId: string | null;
  readonly laneId: string | null;
  /** The worktree to snapshot (the lane's). */
  readonly worktree: string;
  /** The branch whose head decides staleness (the lane's), and the base targeted selection compares with. */
  readonly branch: string;
  readonly base: string;
  /**
   * The project's test command; null when it names none: the tree's own runner (./commands.ts › testRunPlan) runs
   * instead, never a guessed `node --test` over every file.
   */
  readonly command: string | null;
  readonly targeted: boolean;
  /**
   * A run that is not targeted runs exactly these test files (root-relative): the command's file patterns replaced by
   * them, or each file's own runner when there is no command (./commands.ts). Unset: the whole suite.
   */
  readonly files?: readonly string[];
  /** Why the selection is what it is, when the caller decided it (a clean tree run in full): shown on the job. */
  readonly note?: string;
  readonly label: string;
  /**
   * Test this commit instead of the worktree as it is now (the tree before a task's change, for the definition of
   * done: ../done-definitions/runner.ts › runBefore). Cached by tree and command like any other run.
   */
  readonly at?: string;
}

/** One test job as the service keeps it (internal: ./service.ts). */
export interface Job {
  readonly id: string;
  readonly request: StartTestsRequest;
  /** The commit tested (a checkpoint or the head). */
  readonly snapshot: string;
  /** The branch head when it was taken. */
  readonly head: string;
  readonly key: string;
  readonly files: readonly string[] | null;
  /** Why the selection is what it is (every test, none), or what was left out; null when it is plainly targeted. */
  note: string | null;
  /** The command lines the run ran (./commands.ts), once it started. */
  commands: readonly string[];
  status: TestJobStatus;
  cached: boolean;
  output: TestRunOutput | null;
  machineId: string | null;
  waitingFor: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  done: Promise<void>;
}

export interface TestJobView extends TestJobSummary {
  /** The test files a targeted run selected (null: everything). */
  readonly files: readonly string[] | null;
  /** Why the selection is what it is: a targeted run that runs every test or none says why, here. */
  readonly note: string | null;
  /** "waiting for a machine (position 2)", while queued. */
  readonly waitingFor: string | null;
  readonly output: string | null;
}

/** What a finished run tells the session (and the lane). */
export interface TestResultEvent {
  readonly jobId: string;
  readonly sessionId: string | null;
  readonly laneId: string | null;
  readonly status: TestJobStatus;
  readonly commit: string;
  readonly text: string;
}

export interface TestJobServiceOptions {
  readonly git: CuckGitService;
  /** The project data folder (the config's PROJECT_FOLDER): never part of the import graph a targeted run reads. */
  readonly dataFolder: string;
  readonly placement: PlacementPort & { placed?(ticketId: string): Promise<PlacementTicket> };
  readonly executor: TestExecutor;
  /** Makes the snapshot commit of a dirty tree (a checkpoint); null: only clean trees are tested (their HEAD). */
  readonly checkpoint: ((worktree: string, label: string) => Promise<string>) | null;
  readonly onResult?: (event: TestResultEvent) => void;
  readonly now?: () => number;
  readonly resources?: { readonly memoryBytes: number; readonly cpus: number };
}
