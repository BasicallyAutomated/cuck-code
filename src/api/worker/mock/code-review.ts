/**
 * The diff reviewer's findings' mock fragment: serves src/mocks/code-review.mock.ts and keeps each decision per
 * project, so the view reads it back with the precision recounted (the reviewer's own rule: packages/agent-runtime/
 * src/review/precision.ts).
 */
import {
  precisionOf,
  thresholdFor,
  PRECISION_FLOOR,
  PRECISION_WINDOW,
  MIN_DECIDED,
} from '@cuckcode/agent-runtime/review';
import { CODE_REVIEW_DECIDABLE, type CodeReviewFindings, type codeReviewApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { CODE_REVIEW_FINDING_NOT_FOUND, createCodeReviewMocks } from '../../../mocks/code-review.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** The precision of a view's findings, recounted from its decisions. */
function recount(view: CodeReviewFindings): CodeReviewFindings {
  const stats = {
    confirmed: view.findings.filter((entry) => entry.decision === 'confirmed').length,
    dismissed: view.findings.filter((entry) => entry.decision === 'dismissed').length,
  };
  return {
    ...view,
    precision: {
      ...stats,
      precision: precisionOf(stats),
      threshold: thresholdFor(stats),
      floor: PRECISION_FLOOR,
      minDecided: MIN_DECIDED,
      window: PRECISION_WINDOW,
    },
  };
}

export const createCodeReviewMock: MockFeature<typeof codeReviewApi> = (mock) => {
  const data = mock.data.endpoints;
  const changed = new Map<string, CodeReviewFindings>();
  const current = (projectId: string, mode: 'serve' | 'empty'): CodeReviewFindings => {
    mock.code?.requireProject(projectId);
    return (
      changed.get(projectId) ??
      (mode === 'empty'
        ? { ...data.listCodeReviewFindings.empty, projectId }
        : { ...data.listCodeReviewFindings.populated, projectId })
    );
  };
  return {
    listCodeReviewFindings: ({ path }, ctx) =>
      mock.query('listCodeReviewFindings', path.projectId, null, ctx, data.listCodeReviewFindings, (mode) =>
        current(path.projectId, mode),
      ),
    decideCodeReviewFinding: ({ path, body }, ctx) =>
      mock.mutation('decideCodeReviewFinding', null, ctx, data.decideCodeReviewFinding, () => {
        const view = current(path.projectId, 'serve');
        if (!view.findings.some((entry) => entry.id === path.findingId)) {
          throw new ApiFailure(CODE_REVIEW_FINDING_NOT_FOUND.error);
        }
        const next = recount({
          ...view,
          findings: view.findings.map((entry) =>
            entry.id === path.findingId && CODE_REVIEW_DECIDABLE.includes(entry.fate)
              ? { ...entry, decision: body.decision, decisionNote: body.note ?? null, decidedAt: mock.iso() }
              : entry,
          ),
        });
        changed.set(path.projectId, next);
        return next;
      }),
    // @gen:handlers
  };
};

/** The review findings' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const codeReviewMockFragment: MockFragment<typeof codeReviewApi> = {
  needs: [codeApi],
  data: createCodeReviewMocks,
  handlers: createCodeReviewMock,
};
