import { newPlan, withCritique, type PlanDocument, type PlanRecord, type PlanStep } from '@cuckcode/agent-runtime';

export const STEP1: PlanStep = {
  id: 's1',
  title: 'Add computeTotal',
  files: [
    { path: 'packages/core/src/index.ts', isNew: false },
    { path: 'packages/core/src/total.ts', isNew: true },
  ],
  reuses: ['clamp'],
  check: 'unit test total.test.ts',
  laneId: 'a',
  estimate: { minutes: 20, costUsd: 0.4, label: 'estimate' },
};

export const STEP2: PlanStep = {
  id: 's2',
  title: 'Use it in the web app',
  files: [{ path: 'apps/web/src/view.ts', isNew: false }],
  reuses: [],
  check: 'render test',
  laneId: 'b',
  estimate: null,
};

export const DOC: PlanDocument = {
  title: 'Add a total to the ledger',
  context: 'Totals are computed twice.',
  decisions: [{ text: 'one total function', reason: 'single source' }],
  steps: [STEP1, STEP2],
  lanes: [
    { id: 'a', stepIds: ['s1'], machine: null },
    { id: 'b', stepIds: ['s2'], machine: 'linux' },
  ],
  risks: ['the web bundle grows'],
  assumptions: ['no caller passes NaN'],
  knownUnknowns: ['untested on Windows'],
};

export function plan(status: PlanRecord['status'] = 'draft', doc: PlanDocument = DOC): PlanRecord {
  const base = newPlan({ id: 'p1', projectId: 'proj', sessionId: 'sess', document: doc, now: 1 });
  if (status === 'draft') return base;
  const critiqued = withCritique(base, { ok: true, problems: [] }, 2);
  if (status === 'critiqued') return critiqued;
  if (status === 'approved') return { ...critiqued, status: 'approved', approvedStepIds: ['s1', 's2'] };
  return { ...critiqued, status };
}
