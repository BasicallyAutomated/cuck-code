/**
 * The verifier's ports (A2b.3, A2b.4): what a host gives the definition-of-done verifier. The verifier itself
 * (./verifier.ts) imports no host code; a server passes a `DoneCommandPort` over its test-job service, a workspace
 * over the lane's worktree and a preview probe over its preview proxy; a test passes fakes.
 */
import type { DoneDefinition } from '../contract/done.ts';
import type { Invariant } from '../invariants/index.ts';
import type { Mutant, Mutator } from './mutants.ts';

/** The task the verifier is asked about: one session's work, in one tree. */
export interface DoneTask {
  /** The task's id (a plan task, or the turn that changed something). */
  readonly id: string;
  readonly sessionId: string;
  readonly projectId: string;
  /** Root-relative files the task changed (tests included). */
  readonly changedPaths: readonly string[];
  /** Root-relative test files the task added or changed: mutation testing runs these. */
  readonly addedTests: readonly string[];
  /** Per changed file, the lines the task changed (1-based); a file missing here is mutated anywhere. */
  readonly changedLines?: Readonly<Record<string, readonly number[]>>;
}

export type DoneCommandStatus = 'passed' | 'failed' | 'error' | 'cancelled' | 'timed_out';

/** What one command run answered. */
export interface DoneCommandOutcome {
  readonly status: DoneCommandStatus;
  /** One line about the run ("3 of 12 failed on 4f2a1c0"); null when there is nothing to say. */
  readonly detail: string | null;
  /** The host's job id (a test job), for the report and the panel. */
  readonly jobId: string | null;
  readonly durationMs: number;
  /**
   * What failed, one stable line each (a test's name, a type error without its position), when the host could read
   * them from the output; absent or empty: it could not. Comparing them with the run before the change tells a red
   * the change made from one that was already there (`runBefore`).
   */
  readonly failures?: readonly string[];
}

/** One command run's request (`run`, `runBefore`). */
export interface DoneCommandRequest {
  readonly task: DoneTask;
  /** Null: the project's own test command (the host knows it, or answers `error`). */
  readonly command: string | null;
  /** Only these files (test files), or everything. */
  readonly files: readonly string[] | null;
  readonly expectExit: number;
  readonly label: string;
  readonly timeoutMs: number | null;
  readonly signal: AbortSignal;
}

/**
 * Runs a command on the task's tree as it is now. A server runs it through its test-job service (a snapshot of the
 * tree, placed on a machine); `expectExit` other than 0 is the command's own business (the host wraps it).
 */
export interface DoneCommandPort {
  run(request: DoneCommandRequest): Promise<DoneCommandOutcome>;
  /**
   * The same command on the task's tree as it was BEFORE the task's change (its changed files put back), or null when
   * the host cannot build that tree. Asked only for a required check that is red, so a red that was already there
   * (a workspace that never typechecked, a test that already failed) is told from one the change made. Absent: the
   * host has no such tree, and every red counts as the change's.
   */
  runBefore?(request: DoneCommandRequest): Promise<DoneCommandOutcome | null>;
}

/** The task's tree: mutation testing writes a mutant in, and always puts the original back. */
export interface VerifierWorkspace {
  read(path: string, signal: AbortSignal): Promise<string | null>;
  write(path: string, content: string, signal: AbortSignal): Promise<void>;
}

/** Asks the task's preview for a path; null when the project has no running preview. */
export interface PreviewProbe {
  probe(
    task: DoneTask,
    path: string,
    signal: AbortSignal,
  ): Promise<{ readonly status: number; readonly screenshot: boolean } | null>;
}

export interface DoneVerifierDeps {
  /** The project's definition of done as it is NOW: read again at every check, so a change mid-task applies next. */
  readonly definition: (projectId: string, signal: AbortSignal) => Promise<DoneDefinition | null>;
  readonly commands: DoneCommandPort;
  /** Null: mutation testing cannot run (it is reported skipped, and a definition that asks for it does not agree). */
  readonly workspace: VerifierWorkspace | null;
  readonly preview: PreviewProbe | null;
  /** The invariants registry's entries for the project (only accepted ones are run). */
  readonly invariants: (projectId: string, signal: AbortSignal) => Promise<readonly Invariant[]>;
  /** Plants mutants; default `textMutator` (./mutants.ts). */
  readonly mutator?: Mutator;
  readonly now: () => number;
}

export type { Mutant, Mutator };
