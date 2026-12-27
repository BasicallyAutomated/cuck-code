/**
 * A branch per task and its review (A2b.10; DESIGN § Worktrees, git and agents › Lanes, § Merging):
 *
 *  - every task the agent works gets its OWN branch (`task/<taskId>/<slug>`) in its own lane, so its commits never
 *    land on `main` except through the merge queue;
 *  - the REVIEW of a task is what that branch changed against its base: its commits (with the session that wrote
 *    each), every changed file with its counts and patch, the lane's test state and whether it is ready to merge;
 *  - PUSH is optional, to an outside remote named explicitly and allowed by the server (there is no default remote),
 *    with a credential named by its project secret. The value never travels in a request or an answer.
 */
import type { Id, IsoTimestamp } from './common.ts';
import type { LaneStatus, TestJobStatus } from './agents.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type CodeTaskReviewFileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export interface CodeTaskReviewCommit {
  readonly sha: string;
  readonly subject: string;
  readonly author: string;
  readonly at: IsoTimestamp;
  /** The session that wrote it (its `Cuck-Session` trailer), or null for a person's commit. */
  readonly sessionId: Id | null;
}

export interface CodeTaskReviewFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: CodeTaskReviewFileStatus;
  /** Null for a binary file. */
  readonly additions: number | null;
  readonly deletions: number | null;
  /** The unified diff (bounded: `truncated` when cut). */
  readonly patch: string;
  readonly truncated: boolean;
}

export interface CodeTaskReview {
  readonly taskId: Id;
  readonly projectId: Id;
  readonly laneId: Id;
  readonly title: string;
  readonly branch: string;
  readonly base: string;
  readonly head: string;
  readonly mergeBase: string;
  readonly status: LaneStatus;
  readonly ahead: number | null;
  readonly behind: number | null;
  readonly testState: TestJobStatus | null;
  readonly mergeReady: boolean;
  readonly commits: readonly CodeTaskReviewCommit[];
  readonly files: readonly CodeTaskReviewFile[];
}

export interface OpenCodeTaskBranchRequest {
  /** The task's title (the branch's slug and the lane's title). */
  readonly title: string;
  /** Paths the task expects to change (path claims warn, never block). */
  readonly claims?: readonly string[];
}

export interface PushCodeTaskBranchRequest {
  /** The outside remote's URL, explicitly (one the server allows). */
  readonly remote: string;
  /** The project secret holding the credential, by NAME. */
  readonly credentialSecret: string;
  /** The user name sent with it (default `git`). */
  readonly username?: string;
}

export interface CodeTaskBranchPush {
  readonly branch: string;
  readonly remote: string;
  readonly head: string;
  /** What git said, scrubbed of the credential (`[secret:NAME]`). */
  readonly output: string;
}

// @gen:types

export const taskReviewApi = defineApi({
  endpoints: {
    getCodeTaskReview: endpoint.get('/v1/code/projects/:projectId/tasks/:taskId/review').returns<CodeTaskReview>(),
    openCodeTaskBranch: endpoint
      .post('/v1/code/projects/:projectId/tasks/:taskId/branch')
      .body<OpenCodeTaskBranchRequest>()
      .returns<CodeTaskReview>(),
    pushCodeTaskBranch: endpoint
      .post('/v1/code/projects/:projectId/tasks/:taskId/push')
      .body<PushCodeTaskBranchRequest>()
      .returns<CodeTaskBranchPush>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeTaskReview: (projectId: Id, taskId: Id, options?: RequestOptions) =>
      request('getCodeTaskReview', { path: { projectId, taskId } }, options),
    openCodeTaskBranch: (projectId: Id, taskId: Id, body: OpenCodeTaskBranchRequest, options?: RequestOptions) =>
      request('openCodeTaskBranch', { path: { projectId, taskId }, body }, options),
    pushCodeTaskBranch: (projectId: Id, taskId: Id, body: PushCodeTaskBranchRequest, options?: RequestOptions) =>
      request('pushCodeTaskBranch', { path: { projectId, taskId }, body }, options),
    // @gen:client
  }),
});
