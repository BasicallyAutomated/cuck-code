/**
 * A2.24 verify-plan-mode: no write tool is offered in plan mode except the plan; nothing runs before approval; a
 * change beyond the approved scope stops for re-approval; the critic refuses a plan naming a file that does not exist.
 * The claims in ./claims.ts run on the real policy (all hold) and on every mutant in ./mutants.ts (each fails one).
 */
import { FIXTURE_FOLDER } from '../../../fixtures/brands/project-folder.ts';
import {
  PLAN_POLICY,
  amend,
  approvePlan,
  critiquePlan,
  decideAction,
  memoryPlanStore,
  planMarkdown,
  recordDeviation,
  submitPlan,
  type PlanRecord,
} from '@cuckcode/agent-runtime';
import { DOC, STEP1, STEP2 } from './fixtures.ts';
import { describe, expect, it } from 'vitest';
import { CRITIC_MUTANTS, POLICY_MUTANTS } from './mutants.ts';
import { criticClaims, failedClaims } from './claims.ts';

describe('the policy claims', () => {
  it('all hold on the real policy', () => {
    expect(failedClaims(PLAN_POLICY)).toEqual([]);
  });

  it.each(Object.entries(POLICY_MUTANTS))('mutant caught: %s', (_name, mutant) => {
    expect(failedClaims(mutant).length).toBeGreaterThan(0);
  });
});

describe('the critic claims', () => {
  it('all hold on the real critic', async () => {
    expect(await criticClaims(critiquePlan)).toEqual([]);
  });

  it.each(Object.entries(CRITIC_MUTANTS))('mutant caught: %s', async (_name, mutant) => {
    expect((await criticClaims(mutant)).length).toBeGreaterThan(0);
  });
});

describe('a plan from submission to a stop for re-approval', () => {
  const probe = {
    exists: (path: string) => Promise.resolve(['packages/core/src/index.ts', 'apps/web/src/view.ts'].includes(path)),
  };
  const signal = new AbortController().signal;

  async function submitted(): Promise<{ store: ReturnType<typeof memoryPlanStore>; record: PlanRecord }> {
    const store = memoryPlanStore();
    const record = await submitPlan({
      store,
      probe,
      forbidden: [],
      projectId: 'proj',
      sessionId: 'sess',
      document: DOC,
      newId: () => 'p1',
      now: 10,
      signal,
    });
    return { store, record };
  }

  it('is critiqued, then waits: nothing runs until the person approves', async () => {
    const { store, record } = await submitted();
    expect(record).toMatchObject({ status: 'critiqued', version: 1 });
    const tool = { name: 'write_file', folder: 'files', readOnly: false };
    const asked = () =>
      decideAction({
        mode: 'acceptEdits',
        tool,
        effect: 'edit',
        paths: ['apps/web/src/view.ts'],
        plan: record,
        dataFolder: FIXTURE_FOLDER,
      });
    expect(asked().allow).toBe(false);
    const approved = await approvePlan(store, 'sess', ['s2'], 11);
    expect(approved.ok).toBe(true);
    const live = await store.current('sess');
    expect(
      decideAction({
        mode: 'acceptEdits',
        tool,
        effect: 'edit',
        paths: ['apps/web/src/view.ts'],
        plan: live,
        dataFolder: FIXTURE_FOLDER,
      }).allow,
    ).toBe(true);
    expect(
      decideAction({
        mode: 'acceptEdits',
        tool,
        effect: 'edit',
        paths: ['packages/core/src/total.ts'],
        plan: live,
        dataFolder: FIXTURE_FOLDER,
      }).allow,
    ).toBe(false);
  });

  it('a plan the critic finds fault with cannot be approved, and goes back to the planner', async () => {
    const store = memoryPlanStore();
    const record = await submitPlan({
      store,
      probe,
      forbidden: [],
      projectId: 'proj',
      sessionId: 'sess',
      document: {
        ...DOC,
        steps: [{ ...STEP1, files: [{ path: 'packages/core/src/missing.ts', isNew: false }] }, STEP2],
      },
      newId: () => 'p2',
      now: 10,
      signal,
    });
    expect(record.status).toBe('draft');
    expect(record.critique?.problems.map((p) => p.kind)).toContain('missing_file');
    expect(await approvePlan(store, 'sess', 'all', 11)).toMatchObject({ ok: false });
  });

  it('a deviation beyond scope stops the work; a new version, critique and approval restart it; a deviation inside is only recorded', async () => {
    const { store } = await submitted();
    await approvePlan(store, 'sess', 'all', 11);
    const approved = await store.current('sess');
    if (approved === null) throw new Error('no plan');
    const inside = recordDeviation(approved, {
      stepId: 's2',
      reason: 'used a helper',
      change: { kind: 'touch', paths: ['apps/web/src/view.ts'] },
      now: 12,
    });
    expect(inside.stopped).toBe(false);
    expect(inside.plan.status).toBe('approved');
    expect(inside.plan.deviations).toHaveLength(1);
    const beyond = recordDeviation(approved, {
      stepId: 's2',
      reason: 'needs the server',
      change: { kind: 'touch', paths: ['server/x.ts'] },
      now: 13,
    });
    expect(beyond.stopped).toBe(true);
    expect(beyond.plan).toMatchObject({ status: 'needs_reapproval', approvedStepIds: [] });
    const tool = { name: 'write_file', folder: 'files', readOnly: false };
    expect(
      decideAction({
        mode: 'bypass',
        tool,
        effect: 'edit',
        paths: ['apps/web/src/view.ts'],
        plan: beyond.plan,
        dataFolder: FIXTURE_FOLDER,
      }).allow,
    ).toBe(false);
    const again = amend(beyond.plan, DOC, 14);
    expect(again).toMatchObject({ version: approved.version + 1, status: 'draft', approvedStepIds: [] });
    expect(planMarkdown(beyond.plan)).toContain('needs the server');
  });

  it('negative control: the same edit with the plan removed is allowed (the gate, not the tool, decided)', () => {
    const tool = { name: 'write_file', folder: 'files', readOnly: false };
    expect(
      decideAction({
        mode: 'acceptEdits',
        tool,
        effect: 'edit',
        paths: ['server/x.ts'],
        plan: null,
        dataFolder: FIXTURE_FOLDER,
      }).allow,
    ).toBe(true);
    expect(PLAN_POLICY.offeredInMode('plan', [tool])).toEqual([]);
  });
});
