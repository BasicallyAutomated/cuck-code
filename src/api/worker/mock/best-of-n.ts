/**
 * Best-of-N's mock fragment (A5.9): serves src/mocks/best-of-n.mock.ts (it holds no data itself) and keeps what a
 * person changes, with the server's rules in miniature: a new run's attempts start working, a verified attempt
 * passes, and only an attempt the verifier agreed with can be picked (null takes the recommended one).
 */
import { codeApi } from '../../contract/code.ts';
import type { BestOfNAttemptCard, BestOfNRunCard, bestOfNApi } from '../../contract/index.ts';
import { createBestOfNMocks, pickedBestOfNRun } from '../../../mocks/best-of-n.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** The mock's id and branch shapes: `<run>-attempt-<n>`, `best-of-n/<run>/<n>`, `bon-<n>-<task>`. */
const MOCK_IDS = { attempt: '-attempt-', branch: 'best-of-n/', run: 'bon-' } as const;

export const createBestOfNMock: MockFeature<typeof bestOfNApi> = (mock) => {
  const data = mock.data.endpoints;
  const runs = new Map<string, BestOfNRunCard[]>();
  const listOf = (projectId: string): BestOfNRunCard[] => {
    mock.code?.requireProject(projectId);
    let found = runs.get(projectId);
    if (found === undefined) {
      found = data.listBestOfNRuns.populated.data.map((run) => run);
      runs.set(projectId, found);
    }
    return found;
  };
  const runOf = (projectId: string, runId: string): BestOfNRunCard => {
    const run = listOf(projectId).find((one) => one.id === runId);
    if (run === undefined) throw new ApiFailure(data.getBestOfNRun.error.error);
    return run;
  };
  const save = (projectId: string, run: BestOfNRunCard): BestOfNRunCard => {
    const list = listOf(projectId);
    const at = list.findIndex((one) => one.id === run.id);
    if (at >= 0) list[at] = run;
    else list.unshift(run);
    return run;
  };
  const working = (runId: string, index: number, approach: { label: string; model: string | null }) =>
    ({
      id: `${runId}${MOCK_IDS.attempt}${String(index + 1)}`,
      label: approach.label,
      model: approach.model,
      branch: `${MOCK_IDS.branch}${runId.slice(0, 8)}/${String(index + 1)}`,
      status: 'working',
      spentUsd: 0,
      verdict: 'pending',
      reasons: [],
      recommended: false,
    }) satisfies BestOfNAttemptCard;
  return {
    listBestOfNRuns: ({ path }, ctx) =>
      mock.query('listBestOfNRuns', path.projectId, null, ctx, data.listBestOfNRuns, (mode) =>
        mode === 'empty' && !runs.has(path.projectId) ? data.listBestOfNRuns.empty : { data: listOf(path.projectId) },
      ),
    getBestOfNRun: ({ path }, ctx) =>
      mock.query('getBestOfNRun', path.runId, null, ctx, data.getBestOfNRun, () => runOf(path.projectId, path.runId)),
    openBestOfNRun: ({ path, body }, ctx) =>
      mock.mutation('openBestOfNRun', null, ctx, data.openBestOfNRun, () => {
        mock.code?.requireProject(path.projectId);
        if (body.approaches.length < 2 || body.approaches.length > 3) {
          throw new ApiFailure(data.openBestOfNRun.error.error);
        }
        const id = `${MOCK_IDS.run}${String(listOf(path.projectId).length + 1)}-${body.task.id}`;
        return save(path.projectId, {
          id,
          taskTitle: body.task.title,
          reason: body.reason,
          status: 'running',
          capUsd: 10,
          spentUsd: 0,
          attempts: body.approaches.map((approach, index) => working(id, index, approach)),
          pickedAttemptId: null,
          cleanupAt: null,
        });
      }),
    addBestOfNAttempt: ({ path, body }, ctx) =>
      mock.mutation('addBestOfNAttempt', null, ctx, data.addBestOfNAttempt, () => {
        const run = runOf(path.projectId, path.runId);
        if (run.attempts.length >= 3 || run.status === 'picked' || run.status === 'closed') {
          throw new ApiFailure(data.addBestOfNAttempt.error.error);
        }
        return save(path.projectId, {
          ...run,
          attempts: [...run.attempts, working(run.id, run.attempts.length, body.approach)],
        });
      }),
    verifyBestOfNAttempt: ({ path }, ctx) =>
      mock.mutation('verifyBestOfNAttempt', null, ctx, data.verifyBestOfNAttempt, () => {
        const run = runOf(path.projectId, path.runId);
        const attempts = run.attempts.map((one) =>
          one.id === path.attemptId ? { ...one, status: 'passed' as const, verdict: 'passed' as const } : one,
        );
        const passing = attempts.filter((one) => one.verdict === 'passed');
        const cheapest = [...passing].sort((a, b) => a.spentUsd - b.spentUsd)[0]?.id ?? null;
        const settled = attempts.every((one) => one.status !== 'working' && one.status !== 'verifying');
        return save(path.projectId, {
          ...run,
          status: settled && passing.length > 0 ? 'awaiting_pick' : run.status,
          attempts: attempts.map((one) => ({ ...one, recommended: one.id === cheapest })),
        });
      }),
    pickBestOfNAttempt: ({ path, body }, ctx) =>
      mock.mutation('pickBestOfNAttempt', null, ctx, data.pickBestOfNAttempt, () => {
        const run = runOf(path.projectId, path.runId);
        const chosen =
          body.attemptId === null
            ? run.attempts.find((one) => one.recommended)
            : run.attempts.find((one) => one.id === body.attemptId);
        if (chosen?.verdict !== 'passed' || run.status === 'picked' || run.status === 'closed') {
          throw new ApiFailure(data.pickBestOfNAttempt.error.error);
        }
        return save(path.projectId, pickedBestOfNRun(run, chosen.id));
      }),
    // @gen:handlers
  };
};

/** Best-of-N's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const bestOfNMockFragment: MockFragment<typeof bestOfNApi> = {
  needs: [codeApi],
  data: createBestOfNMocks,
  handlers: createBestOfNMock,
};
