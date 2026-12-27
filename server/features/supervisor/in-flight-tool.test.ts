/**
 * A tool call in flight is progress, not a stall, up to its own timeout; polling an approval card is waiting, not a
 * loop (backlog supervisor-false-stall, supervisor-false-stall-flag). Negative controls: a call past its timeout
 * (plus the grace) is a stall; the same repeat of a non-poll tool is a loop.
 */
import { describe, expect, it } from 'vitest';
import { IN_FLIGHT_GRACE_MINUTES, mechanicalSignal, type TargetSnapshot } from './checks.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';

const MINUTE = 60_000;
const now = 1000 * MINUTE;

const snapshot = (over: Partial<TargetSnapshot>): TargetSnapshot => ({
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
  backgroundSince: null,
  toolSteps: [],
  prompts: [],
  windowSpendUsd: 0,
  progressInWindow: 0,
  progressAllTime: 1,
  queuedSince: null,
  modelId: null,
  tier: null,
  ...over,
});

describe('a tool call in flight', () => {
  it('is not a stall until its own timeout and the grace have passed', () => {
    const within = snapshot({ toolRunningSince: now - 25 * MINUTE, toolTimeoutMs: 30 * MINUTE });
    expect(mechanicalSignal(within, DEFAULT_THRESHOLDS, now)).toBeNull();
    const past = snapshot({
      toolRunningSince: now - (30 + IN_FLIGHT_GRACE_MINUTES + 1) * MINUTE,
      toolTimeoutMs: 30 * MINUTE,
    });
    expect(mechanicalSignal(past, DEFAULT_THRESHOLDS, now)?.kind).toBe('stalled');
    expect(mechanicalSignal(snapshot({}), DEFAULT_THRESHOLDS, now)?.kind).toBe('stalled');
  });
});

describe('polling an approval card', () => {
  const poll = (name: string) =>
    Array.from({ length: 9 }, () => ({ name, key: '{"id":"c1"}', error: null, by: null, at: now }));
  it('is no loop, while the same repeat of another tool is', () => {
    const fresh = { lastEventAt: now };
    expect(
      mechanicalSignal(snapshot({ ...fresh, toolSteps: poll('check_approval') }), DEFAULT_THRESHOLDS, now),
    ).toBeNull();
    expect(mechanicalSignal(snapshot({ ...fresh, toolSteps: poll('read_file') }), DEFAULT_THRESHOLDS, now)?.kind).toBe(
      'looping',
    );
  });
});
