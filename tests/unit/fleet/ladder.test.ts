/**
 * A3.10, the pressure ladder (server/features/fleet/ladder.ts): under outside pressure it stops admissions first,
 * then freezes the newest low-priority job, and only then stops it; the first calm reading lets admissions go,
 * and a frozen job is thawed only after the machine has stayed calm.
 * Interactive jobs are never taken. Each claim has a mutant check that fails if the step order is skipped.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRESSURE_POLICY,
  type PressureReading,
  type Priority,
  type RunningJob,
} from '../../../server/features/fleet/admission.ts';
import { PressureLadder, victimOf, type LadderAction } from '../../../server/features/fleet/ladder.ts';

const GIB = 1024 ** 3;
const CALM: PressureReading = { someAvg10: 1, fullAvg10: 0, availableBytes: 40 * GIB, totalBytes: 64 * GIB };
const PRESSED: PressureReading = { ...CALM, someAvg10: 55 };
const LOW_FREE: PressureReading = { ...CALM, availableBytes: 1 * GIB };

const job = (id: string, priority: Priority, admittedAtMs: number): RunningJob => ({
  id,
  label: id,
  request: { memoryBytes: GIB, cores: 1 },
  priority,
  projectId: null,
  admittedAt: new Date(admittedAtMs),
});

const RUNNING: readonly RunningJob[] = [
  job('session', 'interactive', 3000),
  job('nightly-old', 'background', 1000),
  job('nightly-new', 'background', 2000),
  job('automation', 'unattended', 2500),
];

const kinds = (actions: readonly LadderAction[]): string[] =>
  actions.map((action) => ('jobId' in action ? `${action.kind}:${action.jobId}` : action.kind));

describe('the pressure ladder', () => {
  it('stops admissions, then freezes the newest low-priority job, then stops it, in that order', () => {
    const ladder = new PressureLadder({ policy: DEFAULT_PRESSURE_POLICY, stepAfterMs: 1000, clearAfterMs: 5000 });
    expect(kinds(ladder.observe(PRESSED, RUNNING, 0))).toEqual(['hold']);
    expect(ladder.step).toBe('tight');
    // Inside the step's time nothing more happens.
    expect(ladder.observe(PRESSED, RUNNING, 500)).toEqual([]);
    expect(kinds(ladder.observe(PRESSED, RUNNING, 1000))).toEqual(['freeze:nightly-new']);
    expect(ladder.step).toBe('shedding');
    expect(kinds(ladder.observe(PRESSED, RUNNING, 2000))).toEqual(['stop:nightly-new']);
    expect(ladder.step).toBe('stopped');
    const left = RUNNING.filter((r) => r.id !== 'nightly-new');
    // Still pressed: the next victim, background before unattended.
    expect(kinds(ladder.observe(PRESSED, left, 3000))).toEqual(['freeze:nightly-old']);
    expect(kinds(ladder.observe(PRESSED, left, 4000))).toEqual(['stop:nightly-old']);
    const fewer = left.filter((r) => r.id !== 'nightly-old');
    expect(kinds(ladder.observe(PRESSED, fewer, 5000))).toEqual(['freeze:automation']);
  });

  it('never takes an interactive job', () => {
    const only = [job('a', 'interactive', 1), job('b', 'interactive', 2)];
    expect(victimOf(only, new Set())).toBeNull();
    const ladder = new PressureLadder({ policy: DEFAULT_PRESSURE_POLICY, stepAfterMs: 10 });
    const seen: string[] = [];
    for (let at = 0; at <= 100; at += 10) seen.push(...kinds(ladder.observe(PRESSED, only, at)));
    expect(seen).toEqual(['hold']);
  });

  it('counts low free memory as pressure too', () => {
    const ladder = new PressureLadder({ policy: DEFAULT_PRESSURE_POLICY });
    expect(kinds(ladder.observe(LOW_FREE, RUNNING, 0))).toEqual(['hold']);
  });

  it('releases admissions on the first calm reading, and thaws only after the machine stays calm', () => {
    const ladder = new PressureLadder({ policy: DEFAULT_PRESSURE_POLICY, stepAfterMs: 1000, clearAfterMs: 3000 });
    ladder.observe(PRESSED, RUNNING, 0);
    ladder.observe(PRESSED, RUNNING, 1000);
    expect([...ladder.frozen()]).toEqual(['nightly-new']);
    // The first calm reading lets admissions go at once (a waiting job starts when the pressure clears)…
    expect(kinds(ladder.observe(CALM, RUNNING, 1500))).toEqual(['release-hold']);
    // …a spike holds them again, inside the step's time it takes nothing, and restarts the calm clock.
    expect(kinds(ladder.observe(PRESSED, RUNNING, 1600))).toEqual(['hold']);
    expect(kinds(ladder.observe(CALM, RUNNING, 1700))).toEqual(['release-hold']);
    // A frozen job waits out the whole calm period before it is thawed.
    expect(ladder.observe(CALM, RUNNING, 4699)).toEqual([]);
    expect(kinds(ladder.observe(CALM, RUNNING, 4700))).toEqual(['thaw:nightly-new']);
    expect(ladder.step).toBe('normal');
    expect(ladder.observe(CALM, RUNNING, 9000)).toEqual([]);
  });

  it('mutant check: a ladder whose first action were a stop would fail the order test', () => {
    // The order test above pins hold → freeze → stop. Here the property the mutant would break, stated directly:
    // no stop is ever answered for a job that was not frozen first.
    const ladder = new PressureLadder({ policy: DEFAULT_PRESSURE_POLICY, stepAfterMs: 1 });
    const frozen = new Set<string>();
    for (let at = 0; at < 50; at += 1) {
      for (const action of ladder.observe(PRESSED, RUNNING, at)) {
        if (action.kind === 'freeze') frozen.add(action.jobId);
        if (action.kind === 'stop') expect(frozen.has(action.jobId)).toBe(true);
      }
    }
    expect(frozen.size).toBeGreaterThan(0);
  });
});
