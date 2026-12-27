/**
 * A task's branch and review in the mock backend: serves the variants in src/mocks/task-review.mock.ts (it holds no
 * data itself). An opened branch is kept per task for the session, so the review then reads it.
 */
import type { CodeTaskReview, taskReviewApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createTaskReviewMocks, MOCK_TASK_ID } from '../../../mocks/task-review.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createTaskReviewMock: MockFeature<typeof taskReviewApi> = (mock) => {
  const opened = new Map<string, CodeTaskReview>();
  /** An unknown code project answers not_found, like the code module's own routes (null: code is switched off). */
  const projectOf = (projectId: string): void => {
    mock.code?.sessions(projectId);
  };
  return {
    getCodeTaskReview: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getCodeTaskReview;
      return mock.query('getCodeTaskReview', undefined, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        const base = mode === 'empty' ? variants.empty : (opened.get(path.taskId) ?? variants.populated);
        return { ...base, projectId: path.projectId, taskId: path.taskId };
      });
    },
    openCodeTaskBranch: ({ path, body }, ctx) =>
      mock.mutation('openCodeTaskBranch', null, ctx, mock.data.endpoints.openCodeTaskBranch, () => {
        projectOf(path.projectId);
        // The server's schema refuses a branch without a title.
        if (typeof body.title !== 'string' || body.title.trim() === '') {
          throw new ApiFailure(mock.data.endpoints.openCodeTaskBranch.error.error);
        }
        const review: CodeTaskReview = {
          ...mock.data.endpoints.openCodeTaskBranch.success,
          projectId: path.projectId,
          taskId: path.taskId,
          title: body.title,
        };
        opened.set(path.taskId, review);
        return review;
      }),
    pushCodeTaskBranch: ({ path, body }, ctx) =>
      mock.mutation('pushCodeTaskBranch', null, ctx, mock.data.endpoints.pushCodeTaskBranch, () => {
        projectOf(path.projectId);
        // No explicit remote or credential, or a task with no branch: refused, as the server refuses it.
        const known = opened.has(path.taskId) || path.taskId === MOCK_TASK_ID;
        if (!known || typeof body.remote !== 'string' || typeof body.credentialSecret !== 'string') {
          throw new ApiFailure(mock.data.endpoints.pushCodeTaskBranch.error.error);
        }
        return { ...mock.data.endpoints.pushCodeTaskBranch.success, remote: body.remote };
      }),
    // @gen:handlers
  };
};

/** The fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const taskReviewMockFragment: MockFragment<typeof taskReviewApi> = {
  // It checks the project against the code fragment's projects.
  needs: [codeApi],
  data: createTaskReviewMocks,
  handlers: createTaskReviewMock,
};
