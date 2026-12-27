import { describe, expect, it } from 'vitest';
import { BUSY_SHARE, calibratePerf, judgePerf, PERF_LOAD, perfProbeQuantile } from './load.ts';

const QUIET = { load: 2, cores: 48 } as const;

describe('Tier-B perf: the throttle keeps the simulated device constant', () => {
  it('measures at the target throttle on a machine as quiet as the reference', () => {
    const calibration = calibratePerf({ probeMs: 105, referenceMs: 105 }, QUIET);
    expect(calibration.rate).toBe(PERF_LOAD.targetRate);
    expect(calibration.slowdown).toBe(1);
    expect(calibration.notice).toMatch(/Budgets unchanged/);
  });

  it('never throttles harder than the target when the machine is faster than the reference', () => {
    expect(calibratePerf({ probeMs: 80, referenceMs: 105 }, QUIET).rate).toBe(PERF_LOAD.targetRate);
  });

  it('lowers the throttle by the measured slowdown, and says so in one line', () => {
    const calibration = calibratePerf({ probeMs: 210, referenceMs: 105 }, { load: 24, cores: 48 });
    expect(calibration.slowdown).toBe(2);
    expect(calibration.rate).toBe(PERF_LOAD.targetRate / 2);
    expect(calibration.notice).toMatch(/×2\.00/);
    expect(calibration.notice).toMatch(/load 24\.0 on 48 cores/);
    expect(calibration.notice).toMatch(/CPU throttle 2\.00× instead of 4×/);
    expect(calibration.notice.includes('\n')).toBe(false);
  });

  it('refuses to judge a saturated machine instead of throttling below 1×', () => {
    const probeMs = 105 * (PERF_LOAD.maxSlowdown + 0.5);
    const calibration = calibratePerf({ probeMs, referenceMs: 105 }, { load: 60, cores: 48 });
    expect(calibration.rate).toBeNull();
    expect(calibration.notice).toMatch(/saturated/);
    expect(calibration.notice).toMatch(/not judging/);
  });

  it('treats a probe that failed to produce a number as saturated, never as quiet', () => {
    expect(calibratePerf({ probeMs: Number.NaN, referenceMs: 105 }, QUIET).rate).toBeNull();
    expect(calibratePerf({ probeMs: 105, referenceMs: 0 }, QUIET).rate).toBeNull();
  });
});

describe('Tier-B perf: which measurements count', () => {
  const steady = { before: { slowdown: 1, rate: 4 }, after: { slowdown: 1.05 } } as const;
  const quiet = { load: 2, cores: 48 } as const;

  it('judges a pass or a miss on a quiet machine whose load held', () => {
    expect(judgePerf({ ...steady, ...quiet, missed: false })).toEqual({ judged: true, notice: null });
    expect(judgePerf({ ...steady, ...quiet, missed: true })).toEqual({ judged: true, notice: null });
  });

  it('does not judge a miss the machine got busier during (it may be the machine)', () => {
    const verdict = judgePerf({
      before: { slowdown: 1, rate: 4 },
      after: { slowdown: PERF_LOAD.drift + 0.05 },
      missed: true,
      ...quiet,
    });
    expect(verdict.judged).toBe(false);
    expect(verdict.notice).toMatch(/missed a budget while the machine was busy/);
  });

  it('lets a pass stand when the machine got busier during it (it ran on a slower device)', () => {
    const verdict = judgePerf({ before: { slowdown: 1, rate: 4 }, after: { slowdown: 1.6 }, missed: false, ...quiet });
    expect(verdict.judged).toBe(true);
  });

  it('does not judge a pass after the load the throttle was lowered for went away (a faster device)', () => {
    const verdict = judgePerf({ before: { slowdown: 2, rate: 2 }, after: { slowdown: 1 }, missed: false, ...quiet });
    expect(verdict.judged).toBe(false);
    expect(verdict.notice).toMatch(/went away/);
    // At the full throttle a quieter machine changes nothing: the device was never faster than the budgets'.
    expect(
      judgePerf({ before: { slowdown: 1.3, rate: 4 }, after: { slowdown: 1 }, missed: false, ...quiet }).judged,
    ).toBe(true);
  });

  it('does not judge a miss on a busy machine, by load or by probe', () => {
    const busyLoad = judgePerf({ ...steady, missed: true, load: 48 * BUSY_SHARE + 1, cores: 48 });
    expect(busyLoad.judged).toBe(false);
    expect(busyLoad.notice).toMatch(/load 20\.2 on 48 cores/);
    const slow = { before: { slowdown: PERF_LOAD.quietSlowdown + 0.1, rate: 3.5 }, after: { slowdown: 1.2 } };
    expect(judgePerf({ ...slow, missed: true, ...quiet }).judged).toBe(false);
  });

  it('does not judge anything that ended saturated', () => {
    const saturated = { before: { slowdown: 2.9, rate: 1.4 }, after: { slowdown: PERF_LOAD.maxSlowdown + 0.1 } };
    expect(judgePerf({ ...saturated, missed: false, ...quiet }).judged).toBe(false);
    expect(judgePerf({ ...saturated, missed: true, ...quiet }).notice).toMatch(/saturated/);
  });
});

describe('Tier-B perf: which probe runs the calibration reads', () => {
  it('reads the median on a quiet machine, like the reference', () => {
    expect(perfProbeQuantile({ load: 4, cores: 48 })).toBe(0.5);
  });

  it('reads the slow runs on a busy one (single frames run at their speed)', () => {
    expect(perfProbeQuantile({ load: 48 * BUSY_SHARE, cores: 48 })).toBe(PERF_LOAD.busyProbeQuantile);
  });

  it('names the quantile in its line', () => {
    const notice = calibratePerf({ probeMs: 140, referenceMs: 105, quantile: 0.9 }, { load: 24, cores: 48 }).notice;
    expect(notice).toMatch(/CPU probe p90 140 ms/);
  });
});
