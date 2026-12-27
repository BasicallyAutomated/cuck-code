/** Best-of-N (A5.9): the records, the errors and the ports a host gives the service (./service.ts). */
import type { BestOfNAttemptStatus, BestOfNReason, BestOfNRunStatus } from '../../../src/api/contract/best-of-n.ts';
import type { PermissionMode } from '../../../src/api/contract/agent-parts.ts';
import type { CuckLane } from '../lanes/store.ts';

/** One way of working the task: a name, optionally a model, and what to tell the agent. */
export interface Approach {
  readonly label: string;
  readonly model: string | null;
  readonly instructions: string;
}

export interface AttemptVerdict {
  readonly agrees: boolean;
  readonly reasons: readonly string[];
  /** The commit the verifier ran on. */
  readonly commit: string;
  readonly at: number;
}

export interface Attempt {
  readonly id: string;
  readonly approach: Approach;
  readonly laneId: string;
  readonly branch: string;
  readonly sessionId: string | null;
  readonly status: BestOfNAttemptStatus;
  readonly spentUsd: number;
  readonly verdict: AttemptVerdict | null;
  /** When its agent stopped and it was scored; the order a SPEED pick would use, which nothing here does. */
  readonly finishedAt: number | null;
}

export interface BestOfNRun {
  readonly id: string;
  readonly projectId: string;
  readonly task: { readonly id: string; readonly title: string; readonly instructions: string };
  readonly reason: BestOfNReason;
  readonly base: string;
  readonly mode: PermissionMode;
  readonly openedBy: string | null;
  readonly attempts: readonly Attempt[];
  readonly status: BestOfNRunStatus;
  readonly pickedAttemptId: string | null;
  /** A person's id, or `reviewer` for the reviewer subagent. */
  readonly pickedBy: string | null;
  readonly pickedAt: number | null;
  /** What the check budget gave this run when it opened: its spend cap and how many attempts it may hold. */
  readonly capUsd: number;
  readonly maxAttempts: number;
  /** When the losers' branches may be cleaned (the pick plus the grace period). */
  readonly cleanupAt: number | null;
  readonly cleanedAt: number | null;
  readonly createdAt: number;
  readonly version: number;
}

export class BestOfNError extends Error {
  readonly code: 'not_found' | 'invalid' | 'limit' | 'budget' | 'closed' | 'not_verified' | 'stale' | 'open';
  constructor(code: BestOfNError['code'], message: string) {
    super(message);
    this.name = 'BestOfNError';
    this.code = code;
  }
}

/** The project's check budget for Best-of-N: what one run may spend and how many attempts it may hold. */
export interface BestOfNBudget {
  readonly capUsd: number;
  readonly maxAttempts: number;
}

/**
 * Where the budget comes from: A2b.16's check budget (./budget.ts › `checkBudgetBestOfN`, the project's resolved
 * preset); `defaultCheckBudget` (Balanced's numbers) where no check budget is wired (the pure tests).
 */
export interface CheckBudgetPort {
  forProject(projectId: string): Promise<BestOfNBudget>;
}

export const DEFAULT_BEST_OF_N_BUDGET: BestOfNBudget = { capUsd: 10, maxAttempts: 3 };

export const defaultCheckBudget: CheckBudgetPort = {
  forProject: () => Promise.resolve(DEFAULT_BEST_OF_N_BUDGET),
};

/** Starts, stops and measures the agent that works one attempt (a session on the attempt's lane). */
export interface AttemptAgentPort {
  start(request: {
    readonly runId: string;
    readonly attemptId: string;
    readonly task: BestOfNRun['task'];
    readonly approach: Approach;
    readonly lane: CuckLane;
  }): Promise<{ readonly sessionId: string }>;
  stop(sessionId: string): Promise<void>;
  /** What the session has spent so far, in US dollars. */
  spentUsd(sessionId: string): Promise<number>;
  /**
   * Resolves once the session's agent has stopped (its turn ended, failed or was stopped) and its work is committed
   * on the attempt's branch; absent: the agent is done when `start` resolves (a scripted one).
   */
  finished?(sessionId: string, signal: AbortSignal): Promise<void>;
}

/** Scores an attempt: the verifier over the definition of done (./verifier-port.ts wraps the runtime's). */
export interface AttemptVerifierPort {
  verify(
    request: {
      readonly runId: string;
      readonly attemptId: string;
      readonly sessionId: string | null;
      readonly task: BestOfNRun['task'];
      readonly lane: CuckLane;
      readonly commit: string;
    },
    signal: AbortSignal,
  ): Promise<{ readonly agrees: boolean; readonly reasons: readonly string[] }>;
}

/** Deletes a branch once its tree is gone. The git service has no branch delete yet; the host supplies one. */
export interface BranchRemoverPort {
  remove(branch: string): Promise<void>;
}

export interface BestOfNStore {
  insert(run: BestOfNRun): Promise<void>;
  get(runId: string): Promise<BestOfNRun | null>;
  listByProject(projectId: string): Promise<readonly BestOfNRun[]>;
  /** Replaces the run when its stored `version` is `expected`; false when someone else wrote first. */
  replace(run: BestOfNRun, expected: number): Promise<boolean>;
}
