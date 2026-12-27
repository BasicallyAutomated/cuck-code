/**
 * A5.69: a new version of an APPROVED plan that only adds to finished steps or the notes keeps the approval, so an
 * unattended build goes on (test 4b, 2026-11-26: "ignore `.cuckcode/`, commit explicit paths" written into two
 * finished steps stopped the build for re-approval). Negative controls: changing a remaining step, adding a step or
 * changing a decision needs the person again, as before; a critique problem still blocks; a plan that was never
 * approved is never approved by a resubmission.
 */
import { describe, expect, it } from 'vitest';
import {
  housekeepingOnly,
  memoryPlanStore,
  submitPlan,
  type FileProbe,
  type PlanDocument,
  type PlanRecord,
} from '@cuckcode/agent-runtime';
import { DOC, plan, STEP1, STEP2 } from './fixtures.ts';

const signal = new AbortController().signal;
/** Every file the fixture names exists except the new one. */
const probe: FileProbe = { exists: (path) => Promise.resolve(path !== 'packages/core/src/total.ts') };

/** The approved fixture plan with step s1 done. */
const approvedWithS1Done = (): PlanRecord => ({ ...plan('approved'), progress: { s1: 'done', s2: 'pending' } });

const resubmit = async (open: PlanRecord, document: PlanDocument, files: FileProbe = probe) => {
  const store = memoryPlanStore();
  await store.save(open);
  return submitPlan({
    store,
    probe: files,
    forbidden: [],
    projectId: 'proj',
    sessionId: 'sess',
    document,
    newId: () => 'p1',
    now: 10,
    signal,
  });
};

/** s1 now exists on disk (it was done): the planner marks its new file as existing and notes what it did. */
const doneStepNoted: PlanDocument = {
  ...DOC,
  steps: [
    {
      ...STEP1,
      title: `${STEP1.title}, then commit with explicit paths`,
      files: STEP1.files.map((file) => ({ ...file, isNew: false })),
    },
    STEP2,
  ],
  risks: [...DOC.risks, 'git add -A swept the scratch folder in once'],
};

describe('a housekeeping amendment of an approved plan', () => {
  it('stays approved, keeps its progress and records the amendment', async () => {
    expect(housekeepingOnly(approvedWithS1Done(), doneStepNoted)).toBe(true);
    const saved = await resubmit(approvedWithS1Done(), doneStepNoted, { exists: () => Promise.resolve(true) });
    expect(saved.status).toBe('approved');
    expect(saved.version).toBe(2);
    expect(saved.approvedStepIds).toEqual(['s1', 's2']);
    expect(saved.progress).toEqual({ s1: 'done', s2: 'pending' });
    expect(saved.deviations.at(-1)?.reason).toContain('stays approved');
    expect(saved.deviations.at(-1)?.beyondScope).toBe(false);
  });

  it('a change to a remaining step, a new step or a new decision needs the person again', async () => {
    const remainingChanged: PlanDocument = { ...DOC, steps: [STEP1, { ...STEP2, check: 'no check at all' }] };
    const stepAdded: PlanDocument = { ...DOC, steps: [STEP1, STEP2, { ...STEP2, id: 's3' }] };
    const decisionChanged: PlanDocument = { ...DOC, decisions: [{ text: 'two totals', reason: 'speed' }] };
    for (const document of [remainingChanged, stepAdded, decisionChanged]) {
      expect(housekeepingOnly(approvedWithS1Done(), document)).toBe(false);
      const saved = await resubmit(approvedWithS1Done(), document, { exists: () => Promise.resolve(true) });
      expect(saved.status).not.toBe('approved');
      expect(saved.approvedStepIds).toEqual([]);
    }
  });

  it('a critique problem still blocks, and a plan never approved is not approved by resubmitting it', async () => {
    // The finished step's file is marked new again although it exists: the critic objects, the approval goes.
    const wrong: PlanDocument = { ...doneStepNoted, steps: [{ ...STEP1 }, STEP2] };
    const blocked = await resubmit(approvedWithS1Done(), wrong, { exists: () => Promise.resolve(true) });
    expect(blocked.status).toBe('draft');
    expect(blocked.approvedStepIds).toEqual([]);
    const critiqued = await resubmit(plan('critiqued'), doneStepNoted, { exists: () => Promise.resolve(true) });
    expect(critiqued.status).toBe('critiqued');
    expect(critiqued.approvedStepIds).toEqual([]);
  });
});
