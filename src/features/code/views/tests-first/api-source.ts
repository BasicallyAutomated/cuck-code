/**
 * The tests-first card's source over the api (A5.10): the contract's view shaped into ./source.ts's. The mode off is
 * `null`; a refusal the server names (`conflict` with the policy's reason, `forbidden` for someone else's session) is
 * that reason; anything else rejects (an outage is not a refusal).
 */
import type { ApiClient } from '../../../../api/index.ts';
import type { CodeTestsFirst } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import type { TestsFirstSource, TestsFirstView } from './source.ts';

export function viewOfTestsFirst(mode: CodeTestsFirst): TestsFirstView | null {
  if (!mode.on || mode.phase === null) return null;
  return {
    phase: mode.phase,
    tests: mode.tests.map((test) => ({ path: test.path, total: test.total, failed: test.failed })),
    changed: mode.changed,
    feedback: mode.feedback,
    refusal: mode.refusal,
  };
}

export function apiTestsFirstSource(
  api: Pick<ApiClient, 'getCodeSessionTestsFirst' | 'answerCodeSessionTestsFirst'>,
): TestsFirstSource {
  return {
    async get(sessionId) {
      return viewOfTestsFirst(await api.getCodeSessionTestsFirst(sessionId));
    },
    async answer(sessionId, answer) {
      try {
        await api.answerCodeSessionTestsFirst(sessionId, answer);
        return { ok: true };
      } catch (error) {
        const body = toApiErrorBody(error);
        if (body.code === 'conflict' || body.code === 'forbidden') return { ok: false, reason: body.message };
        throw error;
      }
    },
  };
}
