/**
 * A3.30, the scheduler replay (server/features/fleet/replay/): a small recorded queue through the real scheduler on a
 * virtual clock. A job held for room on its own machine keeps the jobs behind it off an idle machine under rules 1 and
 * 2 (a stall), and not under rules 3; an unstated pin spills under 2 and 3, never under 1; a replay without the jobs'
 * needs places one on a machine that lacks them; the fixture parser refuses a job naming no rig.
 */
import { describe, expect, it } from 'vitest';
import { parseFixture, type ReplayFixture, type ReplayJob } from '../../../server/features/fleet/replay/fixture.ts';
import { replay } from '../../../server/features/fleet/replay/sim.ts';
import { recordedStalls } from '../../../server/features/fleet/replay/stalls.ts';
import { fixedRules } from '../../../server/features/fleet/rules-version.ts';

const MIN = 60;
const job = (over: Partial<ReplayJob> & Pick<ReplayJob, 'id' | 'arrivalS'>): ReplayJob => ({
  label: over.id,
  tier: 'T1',
  durationS: 60 * MIN,
  memGiB: 4,
  needs: [],
  pin: null,
  ran: null,
  ...over,
});

/** rig-a has docker, rig-b does not. B waits behind A on rig-a (it needs docker); C could go to rig-b at once. */
const HEAD_OF_LINE: ReplayFixture = {
  about: 'test',
  start: '',
  rigs: [
    { id: 'rig-a', slots: 1, memoryGiB: 16, cores: 8, features: ['docker'], onlineFromS: 0 },
    { id: 'rig-b', slots: 1, memoryGiB: 16, cores: 8, features: [], onlineFromS: 0 },
  ],
  jobs: [
    job({ id: 'A', arrivalS: 0, needs: ['docker'], pin: 'rig-a', ran: { rig: 'rig-a', startS: 0 } }),
    job({ id: 'B', arrivalS: 10, needs: ['docker'], pin: 'rig-a', ran: { rig: 'rig-a', startS: 60 * MIN } }),
    job({ id: 'C', arrivalS: 20, ran: { rig: 'rig-b', startS: 60 * MIN } }),
  ],
};

describe('the scheduler replay', () => {
  it('rules 1 and 2 leave rig-b idle behind a job held for rig-a; rules 3 do not', async () => {
    const [v1, v2, v3] = await Promise.all([1, 2, 3].map((v) => replay(HEAD_OF_LINE, { rules: fixedRules(v) })));
    for (const result of [v1, v2]) {
      expect(result?.stalls.stalled.map((s) => s.id)).toEqual(['C']);
      expect(result?.stalls.stalled[0]?.idleOn['rig-b']).toBeGreaterThan(50 * MIN * 1000);
    }
    expect(v3?.stalls.stalled).toEqual([]);
    expect(v3?.placements.find((p) => p.jobId === 'C')).toMatchObject({ machineId: 'rig-b', waitedMs: 0 });
    // The recorded timeline (C started an hour late) shows the same stall.
    expect(recordedStalls(HEAD_OF_LINE).stalled.map((s) => s.id)).toEqual(['C']);
  });

  it('an unstated pin spills after the wait under rules 2 and 3, never under rules 1', async () => {
    const fixture: ReplayFixture = {
      ...HEAD_OF_LINE,
      jobs: [job({ id: 'A', arrivalS: 0, pin: 'rig-a' }), job({ id: 'P', arrivalS: 5, pin: 'rig-a' })],
    };
    const v1 = await replay(fixture, { rules: fixedRules(1) });
    const v3 = await replay(fixture, { rules: fixedRules(3) });
    expect(v1.placements.find((p) => p.jobId === 'P')).toMatchObject({ machineId: 'rig-a' });
    expect(v1.stalls.stalled.map((s) => s.id)).toEqual(['P']);
    const spilled = v3.placements.find((p) => p.jobId === 'P');
    expect(spilled).toMatchObject({ machineId: 'rig-b', waitedMs: 180_000 });
    expect(v3.stalls.stalled).toEqual([]);
  });

  it('without the needs (the mutant) a docker job lands on rig-b, which the fixture says it cannot', async () => {
    const fixture: ReplayFixture = {
      ...HEAD_OF_LINE,
      jobs: [job({ id: 'A', arrivalS: 0 }), job({ id: 'D', arrivalS: 1, needs: ['docker'] })],
    };
    expect((await replay(fixture)).unfit).toEqual([]);
    const blind = await replay(fixture, { modelNeeds: false });
    expect(blind.unfit.map((p) => `${p.jobId}@${p.machineId}`)).toEqual(['D@rig-b']);
  });

  it('refuses a fixture whose job names a rig it does not have', () => {
    const text = JSON.stringify({ ...HEAD_OF_LINE, jobs: [job({ id: 'X', arrivalS: 0, pin: 'rig-z' })] });
    expect(() => parseFixture(text)).toThrow(/names no rig rig-z/);
  });
});
