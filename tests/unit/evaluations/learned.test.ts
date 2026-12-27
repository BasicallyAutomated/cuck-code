import { describe, expect, it } from 'vitest';
import {
  catalogueOf,
  DEFAULT_LADDER,
  learnedAssignEntry,
  learnedStart,
  learnRates,
  rateOf,
  taskVerdict,
  withoutHeld,
  type AssignInput,
  type RoutingObservation,
  type RoutingOutcome,
} from '@cuckcode/model-routing';

const catalogue = catalogueOf();
const HAIKU = 'anthropic/claude-haiku-5-5';
const SONNET = 'anthropic/claude-sonnet-5-5';

let counter = 0;
/** One task with its outcomes on a ladder entry. */
function task(entryId: string, modelId: string, kind: string, outcomes: readonly RoutingOutcome[], cost = 0.01) {
  counter += 1;
  const taskId = `t${String(counter)}`;
  return outcomes.map((outcome): RoutingObservation => ({
    taskId,
    modelId,
    entryId,
    taskKind: kind,
    outcome,
    costUsd: cost,
  }));
}

const input = (over: Partial<AssignInput> = {}): AssignInput & { taskKind: string } => ({
  ladder: DEFAULT_LADDER,
  catalogue,
  mode: 'on',
  router: { entryId: 'opus-high', reason: 'looks hard' },
  agentPick: null,
  personPick: null,
  rule: { tier: 'standard', reason: 'standard: a feature' },
  taskKind: 'feature',
  ...over,
});

describe('A4b.10 learned routing: one verdict per task', () => {
  it('an undo beats an accept and a pass; a failed verifier beats a pass; no outcome is no verdict', () => {
    expect(taskVerdict(['verifier-passed', 'accepted', 'undone'])).toBe('failure');
    expect(taskVerdict(['verifier-passed', 'verifier-failed'])).toBe('failure');
    expect(taskVerdict(['accepted'])).toBe('success');
    expect(taskVerdict(['verifier-passed'])).toBe('success');
    expect(taskVerdict([])).toBeNull();
  });
});

describe('A4b.10 learned routing: rates per subject and kind', () => {
  const rows = [
    ...task('haiku-low', HAIKU, 'explore', ['verifier-passed']),
    ...task('haiku-low', HAIKU, 'explore', ['accepted']),
    ...task('haiku-low', HAIKU, 'feature', ['verifier-failed']),
    ...task('haiku-low', HAIKU, 'feature', ['verifier-passed', 'undone']),
    ...task('sonnet-medium', SONNET, 'feature', ['verifier-passed', 'accepted']),
  ];
  const learned = learnRates(rows);

  it('counts one vote per task and keeps kinds apart', () => {
    expect(rateOf(learned, 'haiku-low', 'explore')).toEqual({ kind: 'rate', rate: 1, tasks: 2, successes: 2 });
    expect(rateOf(learned, 'haiku-low', 'feature')).toEqual({ kind: 'rate', rate: 0, tasks: 2, successes: 0 });
    expect(rateOf(learned, 'sonnet-medium', 'feature')).toEqual({ kind: 'rate', rate: 1, tasks: 1, successes: 1 });
  });

  it('an unknown kind or subject is a gap, never 0%', () => {
    const gap = rateOf(learned, 'haiku-low', 'merge-conflict');
    expect(gap.kind).toBe('gap');
    expect(rateOf(learned, 'nobody', 'feature').kind).toBe('gap');
  });

  it('a task with an unpriced call makes its cell report it, never as $0', () => {
    const priced = learnRates([
      ...task('haiku-low', HAIKU, 'explore', ['accepted'], 0.5),
      ...task('haiku-low', HAIKU, 'explore', ['accepted']).map((row) => ({ ...row, costUsd: null })),
    ]);
    const cell = priced.cells[0];
    expect(cell?.costUsd).toBe(0.5);
    expect(cell?.unpricedTasks).toBe(1);
    const none = learnRates(
      task('haiku-low', HAIKU, 'explore', ['accepted']).map((row) => ({ ...row, costUsd: null })),
    );
    expect(none.cells[0]?.costUsd).toBeNull();
  });

  it('work outside the ladder is counted under its model', () => {
    const outside = learnRates(task('x', SONNET, 'plan', ['accepted']).map((row) => ({ ...row, entryId: null })));
    expect(outside.cells[0]?.subject).toBe(SONNET);
  });
});

describe('A4b.10 learned routing: the start of the next similar task', () => {
  const evidence = learnRates([
    ...task('haiku-low', HAIKU, 'feature', ['verifier-failed']),
    ...task('haiku-low', HAIKU, 'feature', ['verifier-failed']),
    ...task('haiku-low', HAIKU, 'feature', ['verifier-passed']),
    ...task('sonnet-medium', SONNET, 'feature', ['verifier-passed']),
    ...task('sonnet-medium', SONNET, 'feature', ['accepted']),
    ...task('sonnet-medium', SONNET, 'feature', ['verifier-passed', 'accepted']),
  ]);

  it('is the simplest open entry that clears the bar on enough tasks', () => {
    const start = learnedStart(DEFAULT_LADDER, catalogue, evidence, 'feature');
    expect(start?.entryId).toBe('sonnet-medium');
    expect(start?.reason).toContain('100% of 3 feature tasks');
  });

  it('is null with too few tasks, or for a kind with no evidence', () => {
    expect(
      learnedStart(DEFAULT_LADDER, catalogue, evidence, 'feature', {}, { minTasks: 4, threshold: 0.8 }),
    ).toBeNull();
    expect(learnedStart(DEFAULT_LADDER, catalogue, evidence, 'explore')).toBeNull();
  });

  it('the learned start beats the router; a person still wins; routing off keeps the agent’s pick', () => {
    const assign = learnedAssignEntry(evidence);
    expect(assign(input())?.entryId).toBe('sonnet-medium');
    expect(assign(input())?.reason).toMatch(/^learned: /);
    expect(assign(input({ personPick: 'haiku-low' }))?.entryId).toBe('haiku-low');
    expect(assign(input({ mode: 'off', agentPick: 'opus-high' }))?.entryId).toBe('opus-high');
    // No evidence for the kind: the router decides, as before.
    expect(assign({ ...input(), taskKind: 'explore' })?.entryId).toBe('opus-high');
    expect(assign({ ...input(), taskKind: null })?.entryId).toBe('opus-high');
  });

  it('a held model leaves the list', () => {
    const held = withoutHeld(DEFAULT_LADDER, new Set([SONNET]));
    expect(held.entries.some((entry) => entry.modelId === SONNET)).toBe(false);
    expect(learnedStart(held, catalogue, evidence, 'feature')).toBeNull();
  });
});
