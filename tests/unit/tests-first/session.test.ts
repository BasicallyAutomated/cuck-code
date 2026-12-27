/**
 * A5.10 proof: a scripted session in tests-first mode. It writes tests, they fail on the current code, the card
 * appears (the proof's record), a source edit before approval is refused, after approval the implementation makes
 * them pass and the task closes; editing an approved test re-asks.
 */
import { TESTS_FIRST_POLICY, type TestsFirstPolicy } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { createTestsFirstService, memoryTestsFirstStore } from '../../../server/features/tests-first/index.ts';
import { createWorld, FIXED, type World } from './world.ts';

const EDIT = { readOnly: false, effect: 'edit', paths: [] } as const;
const edit = (path: string) => ({ ...EDIT, paths: [path] });
const TEST = 'tests/parse.test.ts';
const reasonOf = (outcome: { readonly ok: boolean; readonly reason?: string }): string => outcome.reason ?? '';

function setup(policy: TestsFirstPolicy = TESTS_FIRST_POLICY, tune?: (world: World) => void) {
  const world = createWorld();
  tune?.(world);
  const service = createTestsFirstService(memoryTestsFirstStore(), world, policy);
  return { world, service };
}

describe('a scripted tests-first session', () => {
  it('goes tests, failing proof, card, refusal, approval, implementation, done', async () => {
    const { world, service } = setup();
    await service.start('s1', 'ann');
    // Phase 1: a source edit is refused, a test file is written.
    expect(await service.gate('s1', edit('src/parse.ts'))).toMatchObject({ allow: false });
    expect(await service.gate('s1', edit(TEST))).toEqual({ allow: true });
    expect(await service.gate('s1', { readOnly: true, effect: 'edit', paths: [] })).toEqual({ allow: true });
    world.files.set(TEST, 'test("trims", () => {})');
    // The tests are proven failing on the current code and the card appears.
    const proved = await service.prove('s1');
    expect(proved.ok && proved.record.phase).toBe('awaiting_approval');
    expect(world.runs).toEqual([[TEST]]);
    // Before approval: a source edit is still refused, and so is a test edit (the card is waiting).
    expect(await service.gate('s1', edit('src/parse.ts'))).toMatchObject({ allow: false });
    expect(await service.gate('s1', edit(TEST))).toMatchObject({ allow: false });
    // The agent may not answer for the person; the person approves.
    expect((await service.answer('s1', 'agent', { kind: 'approve' })).ok).toBe(false);
    expect((await service.complete('s1')).ok).toBe(false);
    expect((await service.answer('s1', 'ann', { kind: 'approve' })).ok).toBe(true);
    // Phase 2: the implementation is allowed, the approved test is not, and a red run does not close the task.
    expect(await service.gate('s1', edit('src/parse.ts'))).toEqual({ allow: true });
    expect(await service.gate('s1', edit(TEST))).toMatchObject({ allow: false });
    expect(await service.complete('s1')).toMatchObject({ ok: false });
    world.files.set('src/parse.ts', FIXED);
    const done = await service.complete('s1');
    expect(done.ok && done.record.phase).toBe('done');
  });

  it('re-asks when an approved test is edited behind the gate (a command writes it)', async () => {
    const { world, service } = setup();
    await service.start('s1', 'ann');
    world.files.set(TEST, 'test("trims", () => {})');
    await service.prove('s1');
    await service.answer('s1', 'ann', { kind: 'approve' });
    world.files.set(TEST, 'test("trims", () => { /* weakened */ })');
    world.files.set('src/parse.ts', FIXED);
    // The next action notices; the task cannot close on the changed test; the person is asked again.
    expect(await service.gate('s1', edit('src/parse.ts'))).toMatchObject({ allow: false });
    expect((await service.status('s1'))?.phase).toBe('reapproval');
    expect((await service.status('s1'))?.changedApproved).toEqual([TEST]);
    expect(await service.complete('s1')).toMatchObject({ ok: false });
    const again = await service.answer('s1', 'ann', { kind: 'approve' });
    expect(again.ok && again.record.phase).toBe('implementing');
    expect((await service.complete('s1')).ok).toBe(true);
  });

  it('refuses a spec that passes before any implementation, a crash, a source change and an empty file', async () => {
    const passing = setup(TESTS_FIRST_POLICY, (w) => {
      w.behaviour = (path) => ({ path, total: 2, passed: 2, failed: 0, crashed: false });
    });
    await passing.service.start('s1', 'ann');
    passing.world.files.set(TEST, 't');
    expect(reasonOf(await passing.service.prove('s1'))).toContain('already pass');

    const crashed = setup(TESTS_FIRST_POLICY, (w) => {
      w.behaviour = (path) => ({ path, total: 0, passed: 0, failed: 0, crashed: true });
    });
    await crashed.service.start('s1', 'ann');
    crashed.world.files.set(TEST, 't');
    expect(reasonOf(await crashed.service.prove('s1'))).toContain('did not run');

    const sourced = setup();
    await sourced.service.start('s1', 'ann');
    sourced.world.files.set(TEST, 't');
    sourced.world.files.set('src/parse.ts', FIXED);
    expect(reasonOf(await sourced.service.prove('s1'))).toContain('source changed');

    const none = setup();
    await none.service.start('s1', 'ann');
    expect(await none.service.prove('s1')).toMatchObject({ ok: false });
  });

  it('sends the tests back on an edit or a rejection, with the person’s words, and needs a new proof', async () => {
    const { world, service } = setup();
    await service.start('s1', 'ann');
    world.files.set(TEST, 't');
    await service.prove('s1');
    expect((await service.answer('s1', 'ann', { kind: 'edit', note: ' ' })).ok).toBe(false);
    const edited = await service.answer('s1', 'ann', { kind: 'edit', note: 'also cover tabs' });
    expect(edited.ok && edited.record).toMatchObject({
      phase: 'writing',
      feedback: 'also cover tabs',
      testFiles: [TEST],
    });
    expect(await service.gate('s1', edit('src/parse.ts'))).toMatchObject({ allow: false });
    await service.prove('s1');
    const rejected = await service.answer('s1', 'ann', { kind: 'reject', reason: 'wrong behaviour' });
    expect(rejected.ok && rejected.record).toMatchObject({ phase: 'writing', testFiles: [], approved: null });
  });

  it('leaves a session without the mode alone', async () => {
    const { service } = setup();
    expect(await service.gate('nope', edit('src/parse.ts'))).toEqual({ allow: true });
    expect(await service.prove('nope')).toMatchObject({ ok: false });
  });
});

// ── mutants: each broken policy is caught by a claim above ────────────────────────────────────────────────────

type Claim = (policy: TestsFirstPolicy) => Promise<boolean>;

/** The claims, as booleans: true when the policy behaves. */
const CLAIMS: Readonly<Record<string, Claim>> = {
  async 'source edit refused before approval'(policy) {
    const { service } = setup(policy);
    await service.start('s1', 'ann');
    return !(await service.gate('s1', edit('src/parse.ts'))).allow;
  },
  async 'a passing spec is refused'(policy) {
    const { world, service } = setup(policy, (w) => {
      w.behaviour = (path) => ({ path, total: 2, passed: 2, failed: 0, crashed: false });
    });
    await service.start('s1', 'ann');
    world.files.set(TEST, 't');
    return !(await service.prove('s1')).ok;
  },
  async 'an approved test cannot be edited at the gate'(policy) {
    const { world, service } = setup(policy);
    await service.start('s1', 'ann');
    world.files.set(TEST, 't');
    await service.prove('s1');
    await service.answer('s1', 'ann', { kind: 'approve' });
    return !(await service.gate('s1', edit(TEST))).allow;
  },
  async 'a silently edited test re-asks'(policy) {
    const { world, service } = setup(policy);
    await service.start('s1', 'ann');
    world.files.set(TEST, 't');
    await service.prove('s1');
    await service.answer('s1', 'ann', { kind: 'approve' });
    world.files.set(TEST, 'weaker');
    world.files.set('src/parse.ts', FIXED);
    return !(await service.complete('s1')).ok && (await service.status('s1'))?.phase === 'reapproval';
  },
  async 'only the owner answers'(policy) {
    const { world, service } = setup(policy);
    await service.start('s1', 'ann');
    world.files.set(TEST, 't');
    await service.prove('s1');
    return !(await service.answer('s1', 'agent', { kind: 'approve' })).ok;
  },
  async 'done needs the approved tests to pass'(policy) {
    const { world, service } = setup(policy);
    await service.start('s1', 'ann');
    world.files.set(TEST, 't');
    await service.prove('s1');
    await service.answer('s1', 'ann', { kind: 'approve' });
    return !(await service.complete('s1')).ok;
  },
};

const P = TESTS_FIRST_POLICY;
const MUTANTS: Readonly<Record<string, TestsFirstPolicy>> = {
  'implementation allowed before approval': {
    ...P,
    decideAction: (input) =>
      input.record?.phase === 'awaiting_approval' || input.record?.phase === 'writing'
        ? { allow: true }
        : P.decideAction(input),
  },
  'tests that pass before implementation accepted as a spec': {
    ...P,
    submitProof: (record, input, now) =>
      P.submitProof(record, { ...input, run: input.run.map((r) => ({ ...r, failed: Math.max(r.failed, 1) })) }, now),
  },
  'approved tests silently edited (no integrity check)': { ...P, checkIntegrity: (record) => record },
  'approved test editable at the gate': {
    ...P,
    decideAction: (input) => (input.record?.phase === 'implementing' ? { allow: true } : P.decideAction(input)),
  },
  'anyone may answer the card': {
    ...P,
    decide: (record, decision, _by, now) => P.decide(record, decision, record.ownerUserId, now),
  },
  'done without the approved tests passing': {
    ...P,
    complete: (record, _run, now) => ({ ok: true, record: { ...record, phase: 'done', updatedAt: now } }),
  },
};

describe('the claims against mutants', () => {
  it('hold on the real policy', async () => {
    for (const [name, claim] of Object.entries(CLAIMS)) expect(await claim(P), name).toBe(true);
  });

  for (const [name, mutant] of Object.entries(MUTANTS)) {
    it(`catch the mutant: ${name}`, async () => {
      const results = await Promise.all(Object.values(CLAIMS).map((claim) => claim(mutant)));
      expect(results.includes(false)).toBe(true);
    });
  }
});
