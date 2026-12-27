/**
 * Best-of-N on a hard task (A5.9; DESIGN § Harness ideas › Getting it right item 4, § Subagents you can see): the
 * shapes the attempt cards show. Two or three attempts work one task on their own branches; the verifier and the
 * definition of done score them; a reviewer or a person picks one. Served by server/features/best-of-n:
 *
 *   GET  /v1/code/projects/:projectId/best-of-n                                   the project's runs, newest first
 *   GET  /v1/code/projects/:projectId/best-of-n/:runId                            one run
 *   POST /v1/code/projects/:projectId/best-of-n                                   open a run (two or three attempts)
 *   POST /v1/code/projects/:projectId/best-of-n/:runId/attempts                   one more attempt
 *   POST /v1/code/projects/:projectId/best-of-n/:runId/attempts/:attemptId/verify score an attempt whose agent stopped
 *   POST /v1/code/projects/:projectId/best-of-n/:runId/pick                       pick one the verifier agreed with
 */
import type { Id } from './common.ts';
import type { PermissionMode } from './agent-parts.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** Where one attempt stands. `passed` and `failed` are the verifier's word; `capped` means the check budget stopped it. */
export const BEST_OF_N_ATTEMPT_STATUSES = [
  'working',
  'verifying',
  'passed',
  'failed',
  'picked',
  'not_picked',
  'stopped',
  'capped',
] as const;
export type BestOfNAttemptStatus = (typeof BEST_OF_N_ATTEMPT_STATUSES)[number];

/** Why a run exists: the task was marked hard, or an earlier attempt failed. */
export type BestOfNReason = 'hard' | 'failed_attempt';

export type BestOfNRunStatus = 'running' | 'awaiting_pick' | 'picked' | 'closed';

/** What the verifier said about an attempt: `pending` until it has run. */
export type BestOfNVerdictState = 'pending' | 'passed' | 'failed';

export interface BestOfNAttemptCard {
  readonly id: string;
  /** The approach's name ("Careful refactor") the person gave or the router chose. */
  readonly label: string;
  /** The model it runs on, or null when the project's default does. */
  readonly model: string | null;
  readonly branch: string;
  readonly status: BestOfNAttemptStatus;
  /** What this attempt has spent, in US dollars. */
  readonly spentUsd: number;
  readonly verdict: BestOfNVerdictState;
  /** Why the verifier did not agree (empty when it did, or has not run). */
  readonly reasons: readonly string[];
  /** The verifier's own pick among the passing attempts: the one a reviewer sees first. */
  readonly recommended: boolean;
}

export interface BestOfNRunCard {
  readonly id: string;
  readonly taskTitle: string;
  readonly reason: BestOfNReason;
  readonly status: BestOfNRunStatus;
  /** The project's check budget for this run, and what the attempts have spent of it. */
  readonly capUsd: number;
  readonly spentUsd: number;
  readonly attempts: readonly BestOfNAttemptCard[];
  readonly pickedAttemptId: string | null;
  /** When the losers' branches are cleaned (ISO 8601), once one is picked. */
  readonly cleanupAt: string | null;
}

export interface BestOfNRunList {
  readonly data: readonly BestOfNRunCard[];
}

/** One way of working the task: a name, optionally a model (null: the project's default) and what to tell the agent. */
export interface BestOfNApproach {
  readonly label: string;
  readonly model: string | null;
  readonly instructions: string;
}

export interface OpenBestOfNRunRequest {
  readonly task: { readonly id: string; readonly title: string; readonly instructions: string };
  readonly reason: BestOfNReason;
  /** Two or three, within the project's check budget. */
  readonly approaches: readonly BestOfNApproach[];
  /** The branch the attempts start from (default `main`). */
  readonly base?: string;
  /** The attempts' permission mode, at most the person's ceiling. */
  readonly mode: PermissionMode;
}

export interface AddBestOfNAttemptRequest {
  readonly approach: BestOfNApproach;
}

export interface PickBestOfNAttemptRequest {
  /** The attempt to pick; null takes the verifier's recommendation (what the reviewer subagent does). */
  readonly attemptId: Id | null;
}

// @gen:types

export const bestOfNApi = defineApi({
  endpoints: {
    listBestOfNRuns: endpoint.get('/v1/code/projects/:projectId/best-of-n').returns<BestOfNRunList>(),
    getBestOfNRun: endpoint.get('/v1/code/projects/:projectId/best-of-n/:runId').returns<BestOfNRunCard>(),
    openBestOfNRun: endpoint
      .post('/v1/code/projects/:projectId/best-of-n')
      .body<OpenBestOfNRunRequest>()
      .returns<BestOfNRunCard>(),
    addBestOfNAttempt: endpoint
      .post('/v1/code/projects/:projectId/best-of-n/:runId/attempts')
      .body<AddBestOfNAttemptRequest>()
      .returns<BestOfNRunCard>(),
    verifyBestOfNAttempt: endpoint
      .post('/v1/code/projects/:projectId/best-of-n/:runId/attempts/:attemptId/verify')
      .returns<BestOfNRunCard>(),
    pickBestOfNAttempt: endpoint
      .post('/v1/code/projects/:projectId/best-of-n/:runId/pick')
      .body<PickBestOfNAttemptRequest>()
      .returns<BestOfNRunCard>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The project's Best-of-N runs, newest first, as their attempt cards show them. */
    listBestOfNRuns: (projectId: Id, options?: RequestOptions) =>
      request('listBestOfNRuns', { path: { projectId } }, options),
    getBestOfNRun: (projectId: Id, runId: Id, options?: RequestOptions) =>
      request('getBestOfNRun', { path: { projectId, runId } }, options),
    /** Opens a run: each approach an attempt on its own branch and tree, started at once. */
    openBestOfNRun: (projectId: Id, body: OpenBestOfNRunRequest, options?: RequestOptions) =>
      request('openBestOfNRun', { path: { projectId }, body }, options),
    addBestOfNAttempt: (projectId: Id, runId: Id, body: AddBestOfNAttemptRequest, options?: RequestOptions) =>
      request('addBestOfNAttempt', { path: { projectId, runId }, body }, options),
    /** Scores an attempt: the verifier over the definition of done, once its agent has stopped. */
    verifyBestOfNAttempt: (projectId: Id, runId: Id, attemptId: Id, options?: RequestOptions) =>
      request('verifyBestOfNAttempt', { path: { projectId, runId, attemptId } }, options),
    /** Picks an attempt the verifier agreed with; the others are kept for the grace period, then removed. */
    pickBestOfNAttempt: (projectId: Id, runId: Id, body: PickBestOfNAttemptRequest, options?: RequestOptions) =>
      request('pickBestOfNAttempt', { path: { projectId, runId }, body }, options),
    // @gen:client
  }),
});
