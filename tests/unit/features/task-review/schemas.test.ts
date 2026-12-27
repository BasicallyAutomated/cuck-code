/** task-review: each HTTP schema infers exactly its contract interface (compile-time equality), and task lanes. */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  CodeTaskBranchPush,
  CodeTaskReview,
  LaneSummary,
  OpenCodeTaskBranchRequest,
  PushCodeTaskBranchRequest,
} from '../../../../src/api/contract/index.ts';
import {
  openTaskBranchRequestSchema,
  pushTaskBranchRequestSchema,
  taskBranchPushSchema,
  taskReviewSchema,
} from '../../../../src/api/worker/http/task-review.ts';
import { taskLanes } from '../../../../src/features/code/views/review/task-lanes.ts';
import { createTaskReviewMocks } from '../../../../src/mocks/task-review.mock.ts';

describe('task-review schemas', () => {
  it('infer their contract types', () => {
    expectTypeOf<z.infer<typeof taskReviewSchema>>().toEqualTypeOf<CodeTaskReview>();
    expectTypeOf<z.infer<typeof taskBranchPushSchema>>().toEqualTypeOf<CodeTaskBranchPush>();
    expectTypeOf<z.infer<typeof openTaskBranchRequestSchema>>().toEqualTypeOf<OpenCodeTaskBranchRequest>();
    expectTypeOf<z.infer<typeof pushTaskBranchRequestSchema>>().toEqualTypeOf<PushCodeTaskBranchRequest>();
  });

  it('accept the mock data and refuse a credential VALUE in the secret field', () => {
    const mocks = createTaskReviewMocks();
    expect(taskReviewSchema.safeParse(mocks.getCodeTaskReview.populated).success).toBe(true);
    expect(taskBranchPushSchema.safeParse(mocks.pushCodeTaskBranch.success).success).toBe(true);
    expect(
      pushTaskBranchRequestSchema.safeParse({ remote: 'https://git.example/x.git', credentialSecret: 'ghp_ab/cd+ef=' })
        .success,
    ).toBe(false);
  });
});

describe('task lanes', () => {
  const lane = (branch: string, status: LaneSummary['status']): LaneSummary => ({
    id: branch,
    projectId: 'p',
    title: branch,
    branch,
    base: 'main',
    mode: 'ask',
    claims: [],
    status,
    ahead: 0,
    behind: 0,
    workers: [],
    sessionIds: [],
    testState: null,
    overlaps: [],
    mergeReady: false,
    machineId: null,
    mergesItself: false,
    merge: { state: 'working', reason: null, files: [], commit: null },
    updatedAt: '2026-11-15T10:00:00.000Z',
  });
  it('reads the task id from task/<id>/<slug>, keeps the open lane, and ignores other lanes', () => {
    const found = taskLanes([
      lane('task/t-1/old', 'merged'),
      lane('lane/math', 'active'),
      lane('task/t-1/old-2', 'active'),
      lane('task/t-2/words', 'ready'),
    ]);
    expect(found.map((entry) => [entry.taskId, entry.lane.branch])).toEqual([
      ['t-1', 'task/t-1/old-2'],
      ['t-2', 'task/t-2/words'],
    ]);
  });
});
