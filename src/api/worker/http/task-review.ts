/** A task's branch and its review over HTTP: the zod schemas HttpBackend validates the answers with (A2b.10). */
import * as z from 'zod';
import type { LaneStatus, CodeTaskReviewFileStatus, TestJobStatus, taskReviewApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const LANE_STATUS = [
  'active',
  'testing',
  'waiting',
  'ready',
  'merging',
  'merged',
  'abandoned',
] as const satisfies readonly LaneStatus[];
const TEST_STATUS = [
  'queued',
  'running',
  'passed',
  'failed',
  'error',
  'cancelled',
] as const satisfies readonly TestJobStatus[];
const FILE_STATUS = ['added', 'modified', 'deleted', 'renamed'] as const satisfies readonly CodeTaskReviewFileStatus[];
const sha = z.string().regex(/^[0-9a-f]{40,64}$/);

export const taskReviewSchema = z
  .object({
    taskId: id,
    projectId: id,
    laneId: id,
    title: z.string(),
    branch: z.string().min(1),
    base: z.string().min(1),
    head: sha,
    mergeBase: sha,
    status: z.enum(LANE_STATUS),
    ahead: count.nullable(),
    behind: count.nullable(),
    testState: z.enum(TEST_STATUS).nullable(),
    mergeReady: z.boolean(),
    commits: z
      .array(
        z.object({ sha, subject: z.string(), author: z.string(), at: timestamp, sessionId: id.nullable() }).readonly(),
      )
      .readonly(),
    files: z
      .array(
        z
          .object({
            path: z.string().min(1),
            previousPath: z.string().nullable(),
            status: z.enum(FILE_STATUS),
            additions: count.nullable(),
            deletions: count.nullable(),
            patch: z.string(),
            truncated: z.boolean(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const openTaskBranchRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    claims: z.array(z.string().min(1).max(500)).max(100).readonly().exactOptional(),
  })
  .readonly();

export const pushTaskBranchRequestSchema = z
  .object({
    remote: z.string().min(1).max(2000),
    credentialSecret: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
    username: z.string().min(1).max(200).exactOptional(),
  })
  .readonly();

export const taskBranchPushSchema = z
  .object({ branch: z.string().min(1), remote: z.string().min(1), head: sha, output: z.string() })
  .readonly();

// @gen:schemas

export const taskReviewHttp = {
  getCodeTaskReview: taskReviewSchema,
  openCodeTaskBranch: taskReviewSchema,
  pushCodeTaskBranch: taskBranchPushSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof taskReviewApi>;
