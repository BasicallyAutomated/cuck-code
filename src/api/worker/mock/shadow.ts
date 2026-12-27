/**
 * Shadow mode's mock fragment: serves src/mocks/shadow.mock.ts and keeps each change, so the Shadow tab reads it back:
 * recording what people did re-scores that event (and the counts), and promoting moves the automation to live
 * (refused when it is live already or nothing was seen).
 */
import type {
  CodeShadowEffect,
  CodeShadowReport,
  CodeShadowRow,
  CodeShadowVerdict,
  shadowApi,
} from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createShadowMocks } from '../../../mocks/shadow.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

const sig = (effects: readonly CodeShadowEffect[]): string =>
  effects
    .map((effect) => `${effect.kind}:${effect.target}`)
    .sort()
    .join('|');

function verdictOf(row: Pick<CodeShadowRow, 'wouldHave' | 'actual'>): CodeShadowVerdict {
  if (row.actual === null || row.actual.length === 0) return row.wouldHave.length === 0 ? 'same' : 'would-only';
  if (row.wouldHave.length === 0) return 'actual-only';
  return sig(row.wouldHave) === sig(row.actual) ? 'same' : 'differs';
}

function rescored(report: CodeShadowReport, rows: readonly CodeShadowRow[]): CodeShadowReport {
  const counts: Record<CodeShadowVerdict, number> = { same: 0, differs: 0, 'would-only': 0, 'actual-only': 0 } as const;
  for (const row of rows) counts[row.verdict] += 1;
  return { ...report, rows, counts, agreement: rows.length === 0 ? null : counts.same / rows.length };
}

export const createShadowMock: MockFeature<typeof shadowApi> = (mock) => {
  const data = mock.data.endpoints;
  const changed = new Map<string, CodeShadowReport>();
  const all = (mode: 'serve' | 'empty'): readonly CodeShadowReport[] =>
    (mode === 'empty' ? data.getCodeShadowReports.empty : data.getCodeShadowReports.populated).automations.map(
      (report) => changed.get(report.triggerId) ?? report,
    );
  const find = (triggerId: string, error: ApiFailure['body']): CodeShadowReport => {
    const found = all('serve').find((report) => report.triggerId === triggerId);
    if (found === undefined) throw new ApiFailure(error);
    return found;
  };
  return {
    getCodeShadowReports: ({ path }, ctx) =>
      mock.query('getCodeShadowReports', path.projectId, null, ctx, data.getCodeShadowReports, (mode) => {
        mock.code?.requireProject(path.projectId);
        return { automations: all(mode) };
      }),
    recordCodeShadowActual: ({ path, body }, ctx) =>
      mock.mutation('recordCodeShadowActual', null, ctx, data.recordCodeShadowActual, () => {
        const report = find(path.triggerId, data.recordCodeShadowActual.error.error);
        if (report.mode === 'live' && report.rows.length === 0)
          throw new ApiFailure(data.recordCodeShadowActual.error.error);
        const rows = report.rows.map((row) =>
          row.eventKey === body.eventKey
            ? { ...row, actual: body.effects, verdict: verdictOf({ ...row, actual: body.effects }) }
            : row,
        );
        const next = rescored(report, rows);
        changed.set(report.triggerId, next);
        return next;
      }),
    promoteCodeTrigger: ({ path }, ctx) =>
      mock.mutation('promoteCodeTrigger', null, ctx, data.promoteCodeTrigger, () => {
        const report = find(path.triggerId, data.promoteCodeTrigger.error.error);
        if (report.mode === 'live' || report.rows.length === 0)
          throw new ApiFailure(data.promoteCodeTrigger.error.error);
        const next: CodeShadowReport = { ...report, mode: 'live', promotedAt: mock.iso() };
        changed.set(report.triggerId, next);
        return next;
      }),
    // @gen:handlers
  };
};

/** Shadow mode's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const shadowMockFragment: MockFragment<typeof shadowApi> = {
  needs: [codeApi],
  data: createShadowMocks,
  handlers: createShadowMock,
};
