/**
 * The check budget's pure half (A2b.16, packages/agent-runtime/src/checks): presets resolve project < session <
 * workflow, the planner picks checks by risk and never drops a required one, and the crew card's line says why.
 */
import { describe, expect, it } from 'vitest';
import {
  CHECK_KINDS,
  assessRisk,
  planChecks,
  planSummary,
  plannedRuns,
  resolveCheckBudget,
  tripwiresTouched,
  type CheckPlan,
  type TaskSignals,
} from '@cuckcode/agent-runtime/checks';

const SMALL: TaskSignals = {
  files: ['src/lib/format.ts'],
  linesChanged: 6,
  tripwireIds: [],
  earlierFailures: 0,
  riskyActions: [],
  proofRequires: [],
  addsTests: false,
};

const NONE = { project: null, session: null, workflow: null } as const;
const run = (plan: CheckPlan): string[] => plan.checks.filter((check) => check.run).map((check) => check.kind);

describe('resolveCheckBudget', () => {
  it('defaults to Balanced', () => {
    const budget = resolveCheckBudget(NONE);
    expect(budget.preset).toBe('balanced');
    expect(budget.presetFrom).toBe('default');
    expect(budget.switches.mutation).toBe('auto');
  });

  it('takes the most specific preset: workflow over session over project', () => {
    const level = (preset: 'full' | 'conservative' | 'balanced') => ({ preset, switches: {} });
    expect(resolveCheckBudget({ ...NONE, project: level('full') }).preset).toBe('full');
    expect(resolveCheckBudget({ ...NONE, project: level('full'), session: level('conservative') }).preset).toBe(
      'conservative',
    );
    const all = resolveCheckBudget({
      project: level('full'),
      session: level('conservative'),
      workflow: level('balanced'),
    });
    expect(all.preset).toBe('balanced');
    expect(all.presetFrom).toBe('workflow');
  });

  it('lets a more specific switch override, and a less specific one not override a more specific preset', () => {
    const budget = resolveCheckBudget({
      project: { preset: 'full', switches: {} },
      session: { preset: null, switches: { research: 'off' } },
      workflow: null,
    });
    expect(budget.switches.research).toBe('off');
    expect(budget.from.research).toBe('session');
    expect(budget.switches.mutation).toBe('on');
    const workflowWins = resolveCheckBudget({
      project: { preset: null, switches: { research: 'on' } },
      session: null,
      workflow: { preset: 'conservative', switches: {} },
    });
    expect(workflowWins.switches.research).toBe('off');
    expect(workflowWins.from.research).toBe('preset');
  });
});

describe('assessRisk', () => {
  it('rates a small change low and a tripwire high, with the reasons', () => {
    expect(assessRisk(SMALL).level).toBe('low');
    const risk = assessRisk({ ...SMALL, tripwireIds: ['tw-sink'] });
    expect(risk.level).toBe('high');
    expect(risk.reasons).toContainEqual({ code: 'tripwire', detail: 'tw-sink', level: 'high' });
  });

  it('rates sensitive paths, size and earlier failures', () => {
    expect(assessRisk({ ...SMALL, files: ['server/db/migrations/0002_x.sql'] }).level).toBe('high');
    expect(assessRisk({ ...SMALL, files: ['a.ts', 'b.ts', 'c.ts'] }).level).toBe('medium');
    expect(assessRisk({ ...SMALL, linesChanged: 900 }).level).toBe('high');
    expect(assessRisk({ ...SMALL, earlierFailures: 1 }).level).toBe('medium');
    expect(assessRisk({ ...SMALL, earlierFailures: 2 }).level).toBe('high');
  });

  it('finds the tripwires a task touches by path glob', () => {
    const tripwire = {
      id: 'tw',
      projectId: 'p',
      trigger: { pathGlob: 'server/core/db/**' },
      memoryId: 'm',
      createdAt: 0,
    };
    expect(tripwiresTouched([tripwire], ['server/core/db/tenancy.ts'])).toEqual(['tw']);
    expect(tripwiresTouched([tripwire], ['src/app.ts'])).toEqual([]);
  });
});

describe('planChecks', () => {
  const balanced = resolveCheckBudget(NONE);
  const conservative = resolveCheckBudget({ ...NONE, project: { preset: 'conservative', switches: {} } });

  it('gives a small low-risk task fewer checks than a tripwire task', () => {
    const low = planChecks('t1', balanced, SMALL);
    const high = planChecks('t2', balanced, { ...SMALL, tripwireIds: ['tw-sink'], addsTests: true });
    expect(run(low)).toEqual(['reviewer', 'planCritic', 'supervisor']);
    expect(run(high)).toEqual([...CHECK_KINDS]);
    expect(planSummary(high)).toContain('tripwire tw-sink');
    expect(planSummary(low)).toContain('low risk');
  });

  it('skips mutation testing when the task added no tests, and says so', () => {
    const plan = planChecks('t', balanced, { ...SMALL, tripwireIds: ['x'] });
    expect(plan.checks.find((check) => check.kind === 'mutation')?.cause).toBe('nothing_to_test');
  });

  it('never skips what a risky action or a line proof requires, even under Conservative', () => {
    const push = planChecks('t', conservative, { ...SMALL, riskyActions: ['push'] });
    expect(plannedRuns(push, 'reviewer')).toBe(true);
    const deploy = planChecks('t', conservative, { ...SMALL, riskyActions: ['deploy'] });
    expect(plannedRuns(deploy, 'verifierDepth')).toBe(true);
    expect(deploy.checks.find((check) => check.kind === 'verifierDepth')).toMatchObject({
      required: true,
      requiredBy: 'deploy',
    });
    const full = planChecks('t', conservative, { ...SMALL, riskyActions: ['fullAccess'] });
    expect(plannedRuns(full, 'supervisor')).toBe(true);
    const proof = planChecks('t', conservative, { ...SMALL, proofRequires: ['mutation', 'verifierDepth'] });
    expect(plannedRuns(proof, 'mutation')).toBe(true);
    expect(plannedRuns(proof, 'verifierDepth')).toBe(true);
    const off = resolveCheckBudget({ ...NONE, session: { preset: null, switches: { reviewer: 'off' } } });
    expect(plannedRuns(planChecks('t', off, { ...SMALL, riskyActions: ['push'] }), 'reviewer')).toBe(true);
  });

  it('lets a classifier raise the risk, never lower it', () => {
    const raised = planChecks('t', balanced, SMALL, { code: 'classifier', detail: 'touches billing', level: 'high' });
    expect(raised.risk.level).toBe('high');
    const lowered = planChecks(
      't',
      balanced,
      { ...SMALL, tripwireIds: ['x'] },
      { code: 'classifier', detail: 'tiny', level: 'low' },
    );
    expect(lowered.risk.level).toBe('high');
  });
});
