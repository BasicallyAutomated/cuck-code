/**
 * Tests-first mode's mock fragment: serves src/mocks/tests-first.mock.ts and keeps each change, so the card reads it
 * back: the switch turns the mode on (writing) or off, an approval moves a waiting card to implementing with the
 * hashes pinned, ask-for-changes and reject go back to writing with the note, and answering nothing waiting is
 * refused with the variant's conflict.
 */
import type { CodeTestsFirst, testsFirstApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createTestsFirstMocks, TESTS_FIRST_OFF } from '../../../mocks/tests-first.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createTestsFirstMock: MockFeature<typeof testsFirstApi> = (mock) => {
  const data = mock.data.endpoints;
  const changed = new Map<string, CodeTestsFirst>();
  const current = (sessionId: string, mode: 'serve' | 'empty'): CodeTestsFirst =>
    changed.get(sessionId) ??
    (mode === 'empty'
      ? { ...data.getCodeSessionTestsFirst.empty, sessionId }
      : { ...data.getCodeSessionTestsFirst.populated, sessionId });
  const keep = (view: CodeTestsFirst): CodeTestsFirst => {
    changed.set(view.sessionId, view);
    return view;
  };
  return {
    getCodeSessionTestsFirst: ({ path }, ctx) =>
      mock.query('getCodeSessionTestsFirst', path.sessionId, null, ctx, data.getCodeSessionTestsFirst, (mode) => {
        mock.code?.session(path.sessionId);
        return current(path.sessionId, mode);
      }),
    setCodeSessionTestsFirst: ({ path, body }, ctx) =>
      mock.mutation('setCodeSessionTestsFirst', null, ctx, data.setCodeSessionTestsFirst, () => {
        mock.code?.session(path.sessionId);
        return keep(
          body.on
            ? { ...data.setCodeSessionTestsFirst.success, sessionId: path.sessionId, updatedAt: mock.iso() }
            : { ...TESTS_FIRST_OFF, sessionId: path.sessionId },
        );
      }),
    answerCodeSessionTestsFirst: ({ path, body }, ctx) =>
      mock.mutation('answerCodeSessionTestsFirst', null, ctx, data.answerCodeSessionTestsFirst, () => {
        mock.code?.session(path.sessionId);
        const view = current(path.sessionId, 'serve');
        if (view.phase !== 'awaiting_approval' && view.phase !== 'reapproval') {
          throw new ApiFailure(data.answerCodeSessionTestsFirst.error.error);
        }
        if (body.kind === 'approve') {
          return keep({
            ...view,
            phase: 'implementing',
            approvedAt: mock.iso(),
            tests: view.tests.map((test) => ({ ...test, approvedHash: test.hash })),
            changed: [],
            canAnswer: false,
            updatedAt: mock.iso(),
          });
        }
        return keep({
          ...view,
          phase: 'writing',
          tests: body.kind === 'reject' ? [] : view.tests,
          feedback: body.kind === 'edit' ? body.note : body.reason,
          changed: [],
          canAnswer: false,
          updatedAt: mock.iso(),
        });
      }),
    // @gen:handlers
  };
};

/** Tests-first's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const testsFirstMockFragment: MockFragment<typeof testsFirstApi> = {
  needs: [codeApi],
  data: createTestsFirstMocks,
  handlers: createTestsFirstMock,
};
