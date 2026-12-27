/**
 * A session waiting on the person is never "stalled" (found 2026-11-28 on apphost: a worker's edit waited for its
 * review, and after 16 minutes of silence the supervisor stopped the turn and restarted it under the person). The same
 * snapshot without the wait is the negative control: it is stalled.
 */
import { describe, expect, it } from 'vitest';
import { mechanicalSignal, type TargetSnapshot } from './checks.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';

const MINUTE = 60_000;
const now = 100 * MINUTE;

const snapshot = (waitingOnPerson: boolean): TargetSnapshot => ({
  key: 'session:s',
  target: { kind: 'session', sessionId: 's' },
  owner: { userId: 'u', orgId: null },
  projectId: 'p',
  sessionId: 's',
  title: 't',
  goal: 'g',
  running: true,
  lastEventAt: now - 30 * MINUTE,
  waitingOnPerson,
  toolSteps: [],
  prompts: [],
  windowSpendUsd: 0,
  progressInWindow: 0,
  progressAllTime: 1,
  queuedSince: null,
  modelId: null,
  tier: null,
});

describe('the supervisor and a session waiting on the person', () => {
  it('calls 30 silent minutes a stall, unless the session waits on the person (an edit review, a card)', () => {
    expect(mechanicalSignal(snapshot(false), DEFAULT_THRESHOLDS, now)?.kind).toBe('stalled');
    expect(mechanicalSignal(snapshot(true), DEFAULT_THRESHOLDS, now)).toBeNull();
  });
});
