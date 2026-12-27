/**
 * The progress board's mock fragment: serves the variants in src/mocks/progress.mock.ts (it holds no data itself) and
 * keeps each answer, so the board reads it back with the server's rule in miniature: answering a question removes it
 * and moves the line it blocked from blocked to ready.
 */
import { codeApi } from '../../contract/code.ts';
import type { ProgressBoard, progressApi } from '../../contract/index.ts';
import { createProgressMocks } from '../../../mocks/progress.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createProgressMock: MockFeature<typeof progressApi> = (mock) => {
  const data = mock.data.endpoints;
  const answered = new Set<string>();
  const projectOf = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  const view = (board: ProgressBoard): ProgressBoard => {
    const settled = board.questions.filter((question) => answered.has(question.questionId));
    const moved = new Set(settled.flatMap((question) => question.unblocks.map((line) => line.id)));
    const blocked = board.blocked.filter((line) => !moved.has(line.id));
    return {
      ...board,
      questions: board.questions.filter((question) => !answered.has(question.questionId)),
      blocked,
      totals: { ...board.totals, blocked: Math.max(0, board.totals.blocked - (board.blocked.length - blocked.length)) },
    };
  };
  return {
    getCodeProgress: ({ path }, ctx) => {
      const variants = data.getCodeProgress;
      return mock.query('getCodeProgress', path.projectId, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty'
          ? variants.empty
          : { plans: variants.populated.plans, board: view(variants.populated.board) };
      });
    },
    answerCodeProgressQuestion: ({ path, body }, ctx) => {
      const variants = data.answerCodeProgressQuestion;
      return mock.mutation('answerCodeProgressQuestion', null, ctx, variants, () => {
        projectOf(path.projectId);
        const board = variants.success.board;
        const known = board.questions.some((question) => question.questionId === body.questionId);
        if (!known || answered.has(body.questionId)) throw new ApiFailure(variants.error.error);
        answered.add(body.questionId);
        return { plans: variants.success.plans, board: view(board) };
      });
    },
    // @gen:handlers
  };
};

/** The progress board's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const progressMockFragment: MockFragment<typeof progressApi> = {
  needs: [codeApi],
  data: createProgressMocks,
  handlers: createProgressMock,
};
