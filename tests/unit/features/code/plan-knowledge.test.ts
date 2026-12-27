/** The plan view's model (A2.24, A2.29) and the Knowledge tab's file reader (A2.26, A1b.12), as pure functions. */
import { describe, expect, it } from 'vitest';
import type { CodeFile, Message, PlanStepPart, TaskVerification } from '../../../../src/api/contract/index.ts';
import {
  knownUnknownsOf,
  knownUnknownsWithTime,
  planViewOf,
  stepStatusOf,
  unknownsNow,
} from '../../../../src/features/code/views/plan/plan-model.ts';
import { ApiRequestError } from '../../../../src/api/index.ts';
import { KNOWLEDGE_FILES, readKnowledge } from '../../../../src/features/code/views/knowledge/knowledge-files.ts';

const message = (id: string, parts: Message['parts']): Message =>
  ({
    id,
    conversationId: 'c',
    role: 'assistant',
    content: '',
    status: 'complete',
    position: 1,
    createdAt: '2026-11-13T00:00:00Z',
    parts,
  }) as unknown as Message;
const step = (planId: string, stepId: string, status: PlanStepPart['status']): PlanStepPart => ({
  type: 'plan_step',
  id: `ps:${planId}:${stepId}:${status}`,
  planId,
  stepId,
  title: `Step ${stepId}`,
  status,
  files: [`src/${stepId}.ts`],
  laneId: null,
});

describe('planViewOf', () => {
  it('shows the latest status of each step, in first-seen order, and counts the finished ones', () => {
    const view = planViewOf({
      messages: [
        message('1', [step('p', 's1', 'pending'), step('p', 's2', 'pending')]),
        message('2', [step('p', 's1', 'in_progress')]),
        message('3', [step('p', 's1', 'done'), step('p', 's2', 'skipped')]),
      ],
    });
    expect(view?.steps.map((s) => [s.stepId, s.status])).toEqual([
      ['s1', 'done'],
      ['s2', 'skipped'],
    ]);
    expect(view?.done).toBe(2);
  });

  it('a new plan replaces the old one whole; no plan_step parts means no plan', () => {
    const view = planViewOf({
      messages: [message('1', [step('old', 'a', 'done')]), message('2', [step('new', 'b', 'pending')])],
    });
    expect(view).toMatchObject({ planId: 'new', done: 0 });
    expect(view?.steps.map((s) => s.stepId)).toEqual(['b']);
    expect(planViewOf({ messages: [message('1', [])] })).toBeNull();
  });

  it('maps step states to the step list, a blocked step reading as failed', () => {
    expect(stepStatusOf('in_progress')).toBe('running');
    expect(stepStatusOf('blocked')).toBe('failed');
  });
});

describe('knownUnknownsOf', () => {
  it('finds the latest part, an empty one included (empty is stated, not absent)', () => {
    const empty = { type: 'known_unknowns', id: 'k2', items: [] } as const;
    const first = {
      type: 'known_unknowns',
      id: 'k1',
      items: [{ id: 'i', kind: 'untested', text: 'x', path: null }],
    } as const;
    expect(knownUnknownsOf({ messages: [message('1', [first]), message('2', [empty])] })).toEqual(empty);
    expect(knownUnknownsOf({ messages: [message('1', [])] })).toBeNull();
  });
});

describe('unknownsNow (app hunt 13: the card kept "no tests ran" after a passing run)', () => {
  const part = {
    type: 'known_unknowns',
    id: 'k1',
    items: [
      { id: 'a', kind: 'skipped', text: 'tests skipped: no tests ran in this task', path: null },
      { id: 'b', kind: 'untested', text: 'src/math.ts was changed and no passing test covers it', path: 'src/math.ts' },
      { id: 'c', kind: 'assumption', text: 'the API stays the same', path: null },
      { id: 'd', kind: 'skipped', text: 'step s2 (Docs) did not finish: pending', path: null },
    ],
  } as const;
  // The reply that carried it was created at 2026-11-13T00:00:00Z (`message`).
  const found = knownUnknownsWithTime({ messages: [message('1', [part])] });
  const run = (status: 'passed' | 'failed', startedAt: string) => ({
    status,
    startedAt,
    summary: {
      total: 4,
      passed: status === 'passed' ? 4 : 3,
      failed: status === 'passed' ? 0 : 1,
      skipped: 0,
      durationMs: 9,
    },
  });
  const ids = (view: { items: readonly { id: string }[] }) => view.items.map((item) => item.id);

  it('a run that passed after the task settles the untested files and the tests check, and says how many passed', () => {
    if (found === null) throw new Error('no part');
    const view = unknownsNow(found, run('passed', '2026-11-13T00:05:00Z'), null);
    expect(ids(view)).toEqual(['c', 'd']);
    expect(view.passedSince).toBe(4);
  });

  it('settles nothing without a run, with a failed run, a run from before the task or one started mid-turn', () => {
    if (found === null) throw new Error('no part');
    expect(ids(unknownsNow(found, null, null))).toEqual(['a', 'b', 'c', 'd']);
    expect(unknownsNow(found, run('failed', '2026-11-13T00:05:00Z'), null).passedSince).toBeNull();
    expect(ids(unknownsNow(found, run('passed', '2026-11-12T23:59:00Z'), null))).toEqual(['a', 'b', 'c', 'd']);
    // Started before the agent last stopped (it was still changing files), or while it runs.
    const ended = Date.parse('2026-11-13T00:10:00Z');
    expect(ids(unknownsNow(found, run('passed', '2026-11-13T00:05:00Z'), ended))).toEqual(['a', 'b', 'c', 'd']);
    expect(unknownsNow(found, run('passed', '2026-11-13T00:05:00Z'), Number.POSITIVE_INFINITY).passedSince).toBeNull();
    expect(unknownsNow(found, run('passed', '2026-11-13T00:11:00Z'), ended).passedSince).toBe(4);
  });

  // HW.14: a task no test or second-machine check backs carries an "Unverified" badge with the engine's reason.
  it('shows the verification badge: unverified with its reason, verified by what, settled by a later passing run', () => {
    const at = (verification: TaskVerification | undefined) =>
      knownUnknownsWithTime({
        messages: [message('1', [{ ...part, ...(verification === undefined ? {} : { verification }) }])],
      });
    const unverified = at({ state: 'unverified', by: null, reason: 'checked only from the machine it runs on' });
    if (unverified === null) throw new Error('no part');
    expect(unknownsNow(unverified, null, null)).toMatchObject({
      badge: 'unverified',
      reason: 'checked only from the machine it runs on',
    });
    expect(unknownsNow(unverified, run('passed', '2026-11-13T00:05:00Z'), null)).toMatchObject({ badge: 'test-since' });
    const verified = at({ state: 'verified', by: 'second_machine', reason: 'checked from buildhost' });
    if (verified === null) throw new Error('no part');
    expect(unknownsNow(verified, null, null)).toMatchObject({ badge: 'second_machine' });
    // Negative control: a part written before HW.14 has no badge at all.
    const old = at(undefined);
    if (old === null) throw new Error('no part');
    expect(unknownsNow(old, null, null)).toMatchObject({ badge: null, reason: null });
  });
});

describe('readKnowledge', () => {
  const file = (path: string, content: string): CodeFile => ({ path, content, binary: false }) as unknown as CodeFile;

  it('reads every knowledge file and says which are not there yet', async () => {
    const docs = await readKnowledge((path) =>
      path.endsWith('brief.md')
        ? Promise.resolve(file(path, '# Brief'))
        : Promise.reject(Object.assign(new Error('missing'), { code: 'not_found' })),
    );
    expect(docs).toHaveLength(KNOWLEDGE_FILES.length);
    expect(docs.find((d) => d.kind === 'brief')?.content).toBe('# Brief');
    expect(docs.filter((d) => d.content === null)).toHaveLength(KNOWLEDGE_FILES.length - 1);
  });

  it("reads the engine's 404 (ApiRequestError, the code in its body) as not created yet", async () => {
    const notFound = new ApiRequestError({
      code: 'not_found',
      message: 'No such file.',
      retryable: false,
      requestId: 'r',
    });
    const docs = await readKnowledge(() => Promise.reject(notFound));
    expect(docs.every((d) => d.content === null)).toBe(true);
    const denied = new ApiRequestError({ code: 'forbidden', message: 'No.', retryable: false, requestId: 'r' });
    await expect(readKnowledge(() => Promise.reject(denied))).rejects.toBe(denied);
  });

  it('shows any other failure instead of calling it missing', async () => {
    await expect(readKnowledge(() => Promise.reject(new Error('disk')))).rejects.toThrow('disk');
  });
});
