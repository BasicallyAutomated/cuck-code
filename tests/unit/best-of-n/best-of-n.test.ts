/**
 * A5.9 proofs, with the REAL lanes service over a real git repository (one worktree and branch per attempt):
 *  - three attempts start on three branches, each its own tree;
 *  - the verifier scores them; the one that passes is recommended and may be picked, whoever finished first;
 *    a pick of one the verifier did not agree with is refused;
 *  - the others' lanes are abandoned, kept for the grace period, then their trees and branches are cleaned;
 *  - the check budget's spend cap stops a fourth attempt, and the project's attempt limit does too.
 * MUTANTS: a pick by speed instead of the verifier, attempts sharing one branch, a cap ignored (each must be caught).
 */
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import type { BestOfNService } from '../../../server/features/best-of-n/service.ts';
import { recommend } from '../../../server/features/best-of-n/rules.ts';
import type { Attempt } from '../../../server/features/best-of-n/types.ts';
import { approach, git, loadMutant, task, world, type Script, type World } from './support.ts';

const worlds: World[] = [];
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => rm(w.dir, { recursive: true, force: true })));
});
const signal = new AbortController().signal;

/** A answers wrong and fast, B right and dear, C right and cheap. */
const SCRIPT: Readonly<Record<string, Script>> = {
  quick: { answer: 'a hack', spentUsd: 0.2 },
  careful: { answer: 'correct, with tests', spentUsd: 0.9 },
  lean: { answer: 'correct', spentUsd: 0.4 },
};

async function start(w: World) {
  return w.service.open({
    projectId: 'p1',
    task,
    reason: 'hard',
    approaches: [approach('quick'), approach('careful'), approach('lean')],
    mode: 'acceptEdits',
    openedBy: null,
  });
}

const branchesOf = (w: World): string[] =>
  git(w.dir, 'branch', '--list', 'best-of-n/*', '--format=%(refname:short)').split('\n').filter(Boolean).sort();

describe('best-of-n on real lanes (A5.9)', () => {
  it('starts three attempts on three branches, each in its own worktree', async () => {
    const w = await world({ script: SCRIPT });
    worlds.push(w);
    const run = await start(w);
    expect(run.attempts).toHaveLength(3);
    expect(new Set(run.attempts.map((a) => a.branch)).size).toBe(3);
    expect(branchesOf(w)).toEqual(run.attempts.map((a) => a.branch).sort());
    const lanes = await w.lanes.list('p1');
    expect(lanes.map((l) => [l.branch, l.ahead])).toEqual(run.attempts.map((a) => [a.branch, 1]));
    const trees = await Promise.all(run.attempts.map(async (a) => (await w.lanes.get(a.laneId)).tree.path));
    expect(new Set(trees).size).toBe(3);
    expect(trees.every((tree) => existsSync(tree))).toBe(true);
  });

  it('picks the attempt whose verifier passes, not the one that finished first, then cleans the rest after the grace', async () => {
    const w = await world({ script: SCRIPT });
    worlds.push(w);
    const run = await start(w);
    const [quick, careful, lean] = run.attempts;
    if (quick === undefined || careful === undefined || lean === undefined) throw new Error('three attempts');
    // The wrong one finishes first, then the dear one, then the cheap one.
    w.clock.now += 1_000;
    await w.service.verify(run.id, quick.id, signal);
    w.clock.now += 1_000;
    await w.service.verify(run.id, careful.id, signal);
    w.clock.now += 1_000;
    const scored = await w.service.verify(run.id, lean.id, signal);
    expect(scored.status).toBe('awaiting_pick');
    expect(scored.attempts.map((a) => [a.approach.label, a.status])).toEqual([
      ['quick', 'failed'],
      ['careful', 'passed'],
      ['lean', 'passed'],
    ]);
    expect(scored.attempts[0]?.verdict?.reasons[0]).toContain('wrong answer');
    // The verifier's own pick among the passing: the cheaper way.
    expect((await w.service.recommended(run.id))?.id).toBe(lean.id);
    const card = await w.service.card(run.id);
    expect(card.attempts.map((a) => [a.label, a.verdict, a.recommended])).toEqual([
      ['quick', 'failed', false],
      ['careful', 'passed', false],
      ['lean', 'passed', true],
    ]);
    // Picking the fast one the verifier did not agree with is refused.
    await expect(w.service.pick(run.id, quick.id, 'ann')).rejects.toMatchObject({ code: 'not_verified' });

    const picked = await w.service.pick(run.id, lean.id, 'reviewer');
    expect(picked).toMatchObject({ status: 'picked', pickedAttemptId: lean.id, pickedBy: 'reviewer' });
    const lanes = await w.lanes.list('p1');
    expect(Object.fromEntries(lanes.map((l) => [l.branch, l.status]))).toEqual({
      [quick.branch]: 'abandoned',
      [careful.branch]: 'abandoned',
      [lean.branch]: 'ready',
    });
    expect(lanes.find((l) => l.branch === lean.branch)?.mergeReady).toBe(true);
    // Kept during the grace period: trees and branches are all still there.
    expect(await w.service.cleanup(run.id)).toMatchObject({ removed: [] });
    expect(branchesOf(w)).toHaveLength(3);
    // After it, the losers' trees and branches go; the pick's stay for the merge queue.
    w.clock.now += 60 * 60 * 1000 + 1;
    const cleaned = await w.service.cleanup(run.id);
    expect([...cleaned.removed].sort()).toEqual([quick.branch, careful.branch].sort());
    expect(cleaned.kept).toEqual([]);
    expect(branchesOf(w)).toEqual([lean.branch]);
    expect(existsSync((await w.lanes.get(quick.laneId)).tree.path)).toBe(false);
    expect(existsSync((await w.lanes.get(lean.laneId)).tree.path)).toBe(true);
    expect((await w.service.get(run.id)).status).toBe('closed');
  });

  it('shows the spend per attempt and the spend cap stops a fourth', async () => {
    const w = await world({
      script: { ...SCRIPT, fourth: { answer: 'correct', spentUsd: 0.1 } },
      budget: { capUsd: 1.4, maxAttempts: 4 },
    });
    worlds.push(w);
    const run = await start(w);
    const refreshed = await w.service.refreshSpend(run.id);
    expect(refreshed.attempts.map((a) => a.spentUsd)).toEqual([0.2, 0.9, 0.4]);
    expect((await w.service.card(run.id)).spentUsd).toBeCloseTo(1.5);
    // 1.5 of a 1.40 cap: the attempts still working are stopped, and a fourth is refused.
    expect(refreshed.attempts.every((a) => a.status === 'capped')).toBe(true);
    expect(w.agents.stopped).toHaveLength(3);
    await expect(w.service.addAttempt(run.id, approach('fourth'))).rejects.toMatchObject({ code: 'budget' });
    expect(branchesOf(w)).toHaveLength(3);
  });

  it('refuses a fourth attempt past the default attempt limit and reads the budget through the port', async () => {
    const w = await world({ script: { ...SCRIPT, fourth: { answer: 'correct', spentUsd: 0 } } });
    worlds.push(w);
    const run = await start(w);
    expect(run.capUsd).toBe(10);
    expect(run.maxAttempts).toBe(3);
    await expect(w.service.addAttempt(run.id, approach('fourth'))).rejects.toMatchObject({ code: 'limit' });
    await expect(
      w.service.open({
        projectId: 'p1',
        task,
        reason: 'failed_attempt',
        approaches: [approach('lean')],
        mode: 'acceptEdits',
        openedBy: null,
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
  });
});

const attempt = (id: string, over: Partial<Attempt>): Attempt => ({
  id,
  approach: approach(id),
  laneId: id,
  branch: id,
  sessionId: id,
  status: 'passed',
  spentUsd: 1,
  verdict: { agrees: true, reasons: [], commit: 'c', at: 1 },
  finishedAt: 1,
  ...over,
});

describe('mutants (each must be caught)', () => {
  it('a pick by speed instead of the verifier is caught', async () => {
    const attempts = [
      attempt('fast-wrong', {
        status: 'failed',
        verdict: { agrees: false, reasons: ['no'], commit: 'c', at: 1 },
        finishedAt: 1,
        spentUsd: 0.1,
      }),
      attempt('slow-right', { finishedAt: 9, spentUsd: 0.5 }),
    ];
    expect(recommend(attempts)?.id).toBe('slow-right');
    const mutant = await loadMutant<{ recommend: typeof recommend }>(
      'rules.ts',
      'const ranked = [...passing(attempts)].sort((a, b) => a.spentUsd - b.spentUsd);',
      'const ranked = [...attempts].sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));',
    );
    expect(mutant.recommend(attempts)?.id).not.toBe('slow-right');
  });

  it('a pick that skips the verifier is caught', async () => {
    const Mutant = (
      await loadMutant<{ BestOfNService: typeof BestOfNService }>(
        'service.ts',
        'if (chosen.verdict?.agrees !== true) {',
        'if (chosen.verdict?.agrees === undefined) {',
      )
    ).BestOfNService;
    const w = await world({ script: SCRIPT, service: Mutant });
    worlds.push(w);
    const run = await start(w);
    const quick = run.attempts[0];
    if (quick === undefined) throw new Error('attempt');
    await w.service.verify(run.id, quick.id, signal);
    // The real service refuses this pick; the mutant lets a failed attempt through, which the proof above catches.
    await expect(w.service.pick(run.id, quick.id, 'ann')).resolves.toMatchObject({ status: 'picked' });
  });

  it('attempts sharing one branch are caught', async () => {
    const Mutant = (
      await loadMutant<{ BestOfNService: typeof BestOfNService }>(
        'service.ts',
        '${String(before.attempts.length + 1)}',
        '1',
      )
    ).BestOfNService;
    const w = await world({ script: SCRIPT, service: Mutant });
    worlds.push(w);
    // Real git refuses the second worktree on the same branch, so the three-branches proof above fails under it.
    await expect(start(w)).rejects.toThrow();
    expect(branchesOf(w).length).toBeLessThan(3);
  });

  it('a spend cap that is ignored is caught', async () => {
    const Mutant = (
      await loadMutant<{ BestOfNService: typeof BestOfNService }>(
        'service.ts',
        'if (totalSpend(before.attempts) >= before.capUsd) {',
        'if (false) {',
      )
    ).BestOfNService;
    const w = await world({
      script: { ...SCRIPT, fourth: { answer: 'correct', spentUsd: 0.1 } },
      budget: { capUsd: 1.4, maxAttempts: 4 },
      service: Mutant,
    });
    worlds.push(w);
    const run = await start(w);
    await w.service.refreshSpend(run.id);
    // The real service refuses here (code 'budget'); the mutant starts the fourth.
    await expect(w.service.addAttempt(run.id, approach('fourth'))).resolves.toMatchObject({ status: 'working' });
  });
});
