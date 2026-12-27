/**
 * Spend per check kind, switch-off suggestions, the check ports' decorators and the Fast classifier's parsing
 * (A2b.16, packages/agent-runtime/src/checks).
 */
import { describe, expect, it } from 'vitest';
import {
  REVIEWER_SKIPPED_REASON,
  acceptSuggestion,
  applyPlanToDefinition,
  budgetedCheck,
  budgetedReviewer,
  checkKindOfRow,
  parseClassification,
  planChecks,
  resolveCheckBudget,
  spendByKind,
  suggestOff,
  type CheckRunOutcome,
  type SpendRow,
} from '@cuckcode/agent-runtime/checks';
import type { DoneDefinition, ReviewRequest, ReviewerPort } from '@cuckcode/agent-runtime';

const row = (over: Partial<SpendRow>): SpendRow => ({
  projectId: 'p1',
  feature: 'supervisor',
  contextKind: 'session',
  role: 'coder',
  costUsd: 0.01,
  costGap: null,
  outcome: 'ok',
  ...over,
});

describe('checkKindOfRow and spendByKind', () => {
  it('reads the kind from the context or the feature key; the work itself is no check', () => {
    expect(checkKindOfRow({ feature: 'agent', contextKind: 'reviewerCheck', role: 'reviewer' })).toBe('reviewer');
    expect(checkKindOfRow({ feature: 'plan-critic', contextKind: 'session', role: 'coder' })).toBe('planCritic');
    expect(checkKindOfRow({ feature: 'agent', contextKind: 'session', role: 'coder' })).toBeNull();
  });

  it('sums the project rows per kind, names unpriced models, never 0 for unknown', () => {
    const spend = spendByKind(
      [
        row({ costUsd: 0.02 }),
        row({ costUsd: 0.03 }),
        row({ projectId: 'other', costUsd: 5 }),
        row({ feature: 'research', costUsd: null, costGap: 'no price for open-model-x' }),
        row({ feature: 'agent', costUsd: 9 }),
      ],
      'p1',
    );
    const by = Object.fromEntries(spend.map((entry) => [entry.kind, entry]));
    expect(by['supervisor']).toMatchObject({ calls: 2, costUsd: 0.05, unpricedCalls: 0, measured: true });
    expect(by['research']).toMatchObject({
      calls: 1,
      costUsd: null,
      unpricedCalls: 1,
      unpriced: ['no price for open-model-x'],
    });
    expect(by['mutation']).toMatchObject({ calls: 0, costUsd: null, measured: false });
  });
});

describe('suggestOff', () => {
  const switches = resolveCheckBudget({ project: null, session: null, workflow: null }).switches;
  const runs = (count: number, caught: boolean, required = false): CheckRunOutcome[] =>
    Array.from({ length: count }, () => ({ kind: 'research', projectId: 'p1', caught, required }));

  it('suggests a check that never caught anything, and only after enough runs', () => {
    expect(suggestOff(runs(20, false), 'p1', switches, [])).toEqual([{ kind: 'research', runs: 20, caught: 0 }]);
    expect(suggestOff(runs(19, false), 'p1', switches, [])).toEqual([]);
    expect(suggestOff([...runs(20, false), ...runs(1, true)], 'p1', switches, [])).toEqual([]);
    expect(suggestOff(runs(20, false, true), 'p1', switches, [])).toEqual([]);
    expect(suggestOff(runs(20, false), 'p1', switches, ['research'])).toEqual([]);
  });

  it('changes nothing until accepted, then exactly that switch', () => {
    const level = { preset: 'full' as const, switches: { reviewer: 'on' as const } };
    expect(acceptSuggestion(level, 'research')).toEqual({
      preset: 'full',
      switches: { reviewer: 'on', research: 'off' },
    });
  });
});

const request = (tool: string, effect: 'edit' | 'vcs', target: string): ReviewRequest =>
  ({
    session: { id: 's1', projectId: 'p1' },
    task: 'fix it',
    recent: [],
    action: { sessionId: 's1', tool, effect, target, sessionRule: null },
    ledger: { kind: 'reviewerCheck', projectId: 'p1', sessionId: 's1', checkId: 'c1' },
  }) as unknown as ReviewRequest;

describe('budgetedReviewer', () => {
  const allow: ReviewerPort = { review: () => Promise.resolve({ verdict: 'allow' }) };
  const conservative = resolveCheckBudget({
    project: { preset: 'conservative', switches: {} },
    session: null,
    workflow: null,
  });
  const skippedPlan = planChecks('t', conservative, {
    files: ['a.ts'],
    linesChanged: 1,
    tripwireIds: [],
    earlierFailures: 0,
    riskyActions: [],
    proofRequires: [],
    addsTests: false,
  });

  it('asks the person when the plan skips the reviewer (never allows more)', async () => {
    const reviewer = budgetedReviewer(allow, () => Promise.resolve(skippedPlan));
    const verdict = await reviewer.review(request('edit_file', 'edit', 'a.ts'), new AbortController().signal);
    expect(verdict).toEqual({ verdict: 'escalate', reason: REVIEWER_SKIPPED_REASON });
  });

  it('always reviews a push, and reviews when the plan cannot be read', async () => {
    const seen: boolean[] = [];
    const sink = { record: (outcome: { required: boolean }) => Promise.resolve(void seen.push(outcome.required)) };
    const reviewer = budgetedReviewer(allow, () => Promise.resolve(skippedPlan), sink);
    expect(await reviewer.review(request('git', 'vcs', 'git push origin main'), new AbortController().signal)).toEqual({
      verdict: 'allow',
    });
    expect(seen).toEqual([true]);
    const broken = budgetedReviewer(allow, () => Promise.reject(new Error('down')));
    expect(await broken.review(request('edit_file', 'edit', 'a.ts'), new AbortController().signal)).toEqual({
      verdict: 'allow',
    });
  });
});

describe('applyPlanToDefinition and budgetedCheck', () => {
  const definition: DoneDefinition = {
    projectId: 'p1',
    version: 3,
    checks: [
      { kind: 'tests', id: 'unit', command: null, files: null } as unknown as DoneDefinition['checks'][number],
      { kind: 'build', id: 'build', command: 'pnpm build' },
    ],
    required: ['unit'],
    mutation: { enabled: false, maxMutants: 5, timeoutMs: 1000 },
    source: 'person',
    updatedAt: 0,
  };
  const signals = {
    files: ['a.ts'],
    linesChanged: 1,
    tripwireIds: [],
    earlierFailures: 0,
    riskyActions: [],
    proofRequires: [],
    addsTests: true,
  } as const;

  it('keeps the required checks when depth is skipped, and adds mutation when planned', () => {
    const conservative = resolveCheckBudget({
      project: { preset: 'conservative', switches: {} },
      session: null,
      workflow: null,
    });
    const lean = applyPlanToDefinition(definition, planChecks('t', conservative, signals));
    expect(lean.checks.map((check) => check.id)).toEqual(['unit']);
    expect(lean.mutation.enabled).toBe(false);
    const full = resolveCheckBudget({ project: { preset: 'full', switches: {} }, session: null, workflow: null });
    const deep = applyPlanToDefinition(definition, planChecks('t', full, signals));
    expect(deep.checks.map((check) => check.id)).toEqual(['unit', 'build']);
    expect(deep.mutation.enabled).toBe(true);
    const required = applyPlanToDefinition(
      { ...definition, mutation: { ...definition.mutation, enabled: true } },
      planChecks('t', conservative, signals),
    );
    expect(required.mutation.enabled).toBe(true);
  });

  it('runs or skips a one-call check, recording only what ran', async () => {
    const conservative = resolveCheckBudget({
      project: { preset: 'conservative', switches: {} },
      session: null,
      workflow: null,
    });
    const plan = planChecks('t', conservative, { ...signals, addsTests: false });
    const recorded: string[] = [];
    const sink = { record: (outcome: { kind: string }) => Promise.resolve(void recorded.push(outcome.kind)) };
    const skipped = await budgetedCheck(
      {
        kind: 'research',
        projectId: 'p1',
        sessionId: 's1',
        plan,
        run: () => Promise.resolve('found'),
        skipped: () => 'none',
        caught: () => true,
      },
      sink,
    );
    expect(skipped).toEqual({ ran: false, result: 'none' });
    const ran = await budgetedCheck(
      {
        kind: 'reviewer',
        projectId: 'p1',
        sessionId: 's1',
        plan: null,
        run: () => Promise.resolve('ok'),
        skipped: () => 'none',
        caught: () => false,
      },
      sink,
    );
    expect(ran).toEqual({ ran: true, result: 'ok' });
    expect(recorded).toEqual(['reviewer']);
  });
});

describe('parseClassification', () => {
  it('reads only an exact answer', () => {
    expect(parseClassification('{"risk":"high","why":"touches auth"}')).toEqual({
      code: 'classifier',
      detail: 'touches auth',
      level: 'high',
    });
    expect(parseClassification('it is high')).toBeNull();
    expect(parseClassification('{"risk":"extreme","why":"x"}')).toBeNull();
  });
});
