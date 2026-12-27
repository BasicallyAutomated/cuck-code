/**
 * A5.68: plan checks test the behaviour, not only its parts. From the Cuck Code vs OpenCode benchmark (test 4, 2026-11-26):
 * OpenCode's AI step was checked by a full lap through the real physics, which found its AI stuck on the grass;
 * Cuck Code's was checked by part assertions only ("brake > 0 near the hairpin, steering sign, presets differ").
 *
 * The critic now (1) refuses a plan of WHOLE_CHECK_MIN_STEPS or more steps in which no step runs the result as a whole,
 * and (2) advises, without blocking, on each step that builds a behaviour and checks parts only. Negative controls: the
 * closed-loop version of the same step gets no advice, a pure helper step gets none, a short plan is not forced.
 */
import { describe, expect, it } from 'vitest';
import { critiquePlan, type PlanDocument, type PlanStep } from '@cuckcode/agent-runtime';

const signal = new AbortController().signal;
const deps = { probe: { exists: () => Promise.resolve(false) }, forbidden: [] };

const step = (id: string, title: string, check: string): PlanStep => ({
  id,
  title,
  files: [{ path: `src/${id}.js`, isNew: true }],
  reuses: [],
  check,
  laneId: null,
  estimate: null,
});

/** Test 4b's own AI step, word for word in its check. */
const AI_PARTS = step(
  'ai',
  'Pure AI (src/ai.js): racing-line offset from the centre line, look-ahead target, curvature-based pre-braking, per-car skill; + tests',
  '`node --test test/ai.test.js` passes: a fast car approaching a high-curvature (hairpin) sample requests brake>0, a slow car throttles, steering sign reduces lateral error toward the racing-line target, and two skill presets produce different max-speed and brake behaviour.',
);
const AI_CLOSED_LOOP = {
  ...AI_PARTS,
  check: 'node --test test/ai.test.js: each skill drives a full lap through the real physics and stays on the road',
};
const HELPER = step('math', 'Vector helpers (src/math.js)', 'unit tests for add, scale and length');
const SCREENSHOTS = step('qa', 'Visual QA', 'screenshots at desktop and phone size in a headless browser, read back');
const README = step('readme', 'README', 'the README names the scripts');

const doc = (steps: PlanStep[]): PlanDocument => ({
  title: 'Racer',
  context: 'A three.js racing game.',
  decisions: [],
  steps,
  lanes: [],
  risks: [],
  assumptions: [],
  knownUnknowns: [],
});

describe('whole checks in plans (A5.68)', () => {
  it('advises on a behaviour step that checks its parts only, and not on the closed-loop one or a helper', async () => {
    const parts = await critiquePlan(doc([HELPER, AI_PARTS, SCREENSHOTS]), deps, signal);
    expect(parts.ok).toBe(true); // advice never blocks
    expect(parts.advice?.length).toBe(1);
    expect(parts.advice?.[0]).toContain('step ai builds a behaviour');
    const closed = await critiquePlan(doc([HELPER, AI_CLOSED_LOOP, SCREENSHOTS]), deps, signal);
    expect(closed.advice).toBeUndefined();
  });

  it('refuses a plan of some size that never runs the result whole; one whole check anywhere is enough', async () => {
    const none = await critiquePlan(
      doc([HELPER, AI_PARTS, step('race', 'Race rules', 'unit tests of lap counting'), README]),
      deps,
      signal,
    );
    expect(none.ok).toBe(false);
    expect(none.problems.map((problem) => problem.kind)).toContain('no_whole_check');
    expect(none.problems.find((problem) => problem.kind === 'no_whole_check')?.stepId).toBe('readme');
    const one = await critiquePlan(
      doc([HELPER, AI_PARTS, step('race', 'Race rules', 'unit tests of lap counting'), SCREENSHOTS]),
      deps,
      signal,
    );
    expect(one.problems.map((problem) => problem.kind)).not.toContain('no_whole_check');
    // A short plan (a small change) is not forced.
    const short = await critiquePlan(doc([HELPER, README]), deps, signal);
    expect(short.problems.map((problem) => problem.kind)).not.toContain('no_whole_check');
  });
});
