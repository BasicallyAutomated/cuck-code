/**
 * A session whose engine runs background agents of its own is busy, not stalled (found 2026-11-28 on apphost: a
 * Claude Code turn's eight-reviewer Ultracode workflow worked 20 minutes without a word, and the supervisor called the
 * session stalled and stopped the turn, workflow and all). Up to BACKGROUND_STALL_MINUTES: past that, a background
 * agent that never reports back is a stall like any other. The same snapshot without the background work is the
 * negative control: it is stalled.
 */
import { describe, expect, it } from 'vitest';
import { BACKGROUND_STALL_MINUTES, mechanicalSignal, type TargetSnapshot } from './checks.ts';
import { rungWithBackground } from './ladder.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';

const MINUTE = 60_000;
const now = 1000 * MINUTE;

const snapshot = (backgroundSince: number | null): TargetSnapshot => ({
  key: 'session:s',
  target: { kind: 'session', sessionId: 's' },
  owner: { userId: 'u', orgId: null },
  projectId: 'p',
  sessionId: 's',
  title: 't',
  goal: 'g',
  running: true,
  lastEventAt: now - 30 * MINUTE,
  waitingOnPerson: false,
  backgroundSince,
  toolSteps: [],
  prompts: [],
  windowSpendUsd: 0,
  progressInWindow: 0,
  progressAllTime: 1,
  queuedSince: null,
  modelId: null,
  tier: null,
});

describe('the supervisor and an engine’s background agents', () => {
  it('leaves 30 silent minutes alone while background agents work, and calls it a stall without them', () => {
    expect(mechanicalSignal(snapshot(now - 25 * MINUTE), DEFAULT_THRESHOLDS, now)).toBeNull();
    expect(mechanicalSignal(snapshot(null), DEFAULT_THRESHOLDS, now)?.kind).toBe('stalled');
  });

  it('calls it a stall once background agents have worked past the limit without reporting back', () => {
    const since = now - (BACKGROUND_STALL_MINUTES + 1) * MINUTE;
    expect(mechanicalSignal(snapshot(since), DEFAULT_THRESHOLDS, now)?.kind).toBe('stalled');
  });
});

/**
 * The loop check and an engine's own subagents (found 2026-11-29 on apphost: a nine-lane workflow's forwarded steps,
 * similar calls in parallel lanes, were read as one agent repeating itself, and the turn was stopped, workflow and
 * all). Each agent's repeats are its own; while the engine's background agents work, only the agent's own steps
 * count. The agent repeating its own call is still a loop.
 */
describe('the loop check and an engine’s own subagents', () => {
  const step = (by: string | null, name = 'Edit', key = '{"target":"src/round.ts"}') => ({
    name,
    key,
    error: null,
    by,
    at: now,
  });
  const working = (backgroundSince: number | null, toolSteps: TargetSnapshot['toolSteps']): TargetSnapshot => ({
    ...snapshot(backgroundSince),
    lastEventAt: now,
    toolSteps,
  });
  const lanes = Array.from({ length: 9 }, () => step('workflow-call'));

  it('leaves a background workflow’s repeated lane steps alone, and still calls the agent’s own repeat a loop', () => {
    expect(mechanicalSignal(working(now - 3 * MINUTE, lanes), DEFAULT_THRESHOLDS, now)).toBeNull();
    // Control: the same steps with no background work are one subagent repeating itself.
    expect(mechanicalSignal(working(null, lanes), DEFAULT_THRESHOLDS, now)?.evidence).toBe(
      'the same Edit call 9 times in the last 9 steps (one of its subagents)',
    );
    const own = [...lanes, ...Array.from({ length: 5 }, () => step(null, 'Bash', '{"target":"pnpm test"}'))];
    const signal = mechanicalSignal(working(now - 3 * MINUTE, own), DEFAULT_THRESHOLDS, now);
    expect(signal?.kind).toBe('looping');
    expect(signal?.evidence).toBe('the same Bash call 5 times in the last 5 steps');
  });

  it('counts each subagent’s repeats apart: five subagents making one call each is no loop', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map((by) => step(by));
    expect(mechanicalSignal(working(null, five), DEFAULT_THRESHOLDS, now)).toBeNull();
    // Control: one of them making it five times is.
    const one = ['a', 'a', 'a', 'a', 'a'].map((by) => step(by));
    expect(mechanicalSignal(working(null, one), DEFAULT_THRESHOLDS, now)?.kind).toBe('looping');
  });
});

describe('the ladder while background agents work', () => {
  it('never takes a rung that stops the turn: the person is told instead; a nudge and a stronger model are kept', () => {
    expect(rungWithBackground('restart_from_checkpoint', true)).toBe('reassign');
    expect(rungWithBackground('pause', true)).toBe('reassign');
    expect(rungWithBackground('nudge', true)).toBe('nudge');
    expect(rungWithBackground('stronger_model', true)).toBe('stronger_model');
    // Control: with no background work the ladder is the ladder.
    expect(rungWithBackground('restart_from_checkpoint', false)).toBe('restart_from_checkpoint');
    expect(rungWithBackground('pause', false)).toBe('pause');
  });
});
