/** The Lab's stub data: unique ids, ordered traces, valid rollouts and suite runs. */
import { describe, expect, it } from 'vitest';
import {
  LAB_TRACE_COUNT,
  createLabMocks,
  generateLabRun,
  generateLabSnapshot,
} from '../../../../src/mocks/lab.mock.ts';

describe('lab', () => {
  const lab = generateLabSnapshot(1);

  it('has unique ids everywhere', () => {
    const ids = [
      ...lab.stats.map((stat) => stat.id),
      ...lab.investigate.traces.map((trace) => trace.id),
      ...lab.experiments.map((experiment) => experiment.id),
      ...lab.suites.map((suite) => suite.id),
      ...lab.suites.flatMap((suite) => suite.lastRun?.cases.map((result) => result.id) ?? []),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('lists traces newest first, and latency series match their hourly buckets', () => {
    expect(lab.investigate.traces).toHaveLength(LAB_TRACE_COUNT);
    const starts = lab.investigate.traces.map((trace) => Date.parse(trace.startedAt));
    expect(starts).toEqual(starts.toSorted((a, b) => b - a));
    const { latency } = lab.investigate;
    expect(latency.buckets).toHaveLength(24);
    for (const series of latency.series) expect(series.values).toHaveLength(latency.buckets.length);
  });

  it('keeps rollouts within 0–1 and every run covers its suite', () => {
    for (const experiment of lab.experiments) {
      expect(experiment.rollout).toBeGreaterThanOrEqual(0);
      expect(experiment.rollout).toBeLessThanOrEqual(1);
    }
    expect(lab.suites.filter((suite) => suite.lastRun === null)).toHaveLength(1);
    for (const suite of lab.suites) {
      expect(suite.caseCount).toBeGreaterThanOrEqual(5);
      expect(suite.caseCount).toBeLessThanOrEqual(9);
      if (suite.lastRun === null) continue;
      expect(suite.lastRun.suiteId).toBe(suite.id);
      expect(suite.lastRun.cases).toHaveLength(suite.caseCount);
      for (const result of suite.lastRun.cases) {
        if (result.status !== 'passed') expect(result.message).toBeTruthy();
      }
    }
  });

  it('generates runs per suite and refuses unknown suites', () => {
    expect(generateLabRun(1, 'suite-missing', 1, 'run', 0)).toBeNull();
    const run = generateLabRun(1, 'suite-formatting', 3, 'run-3', 0);
    expect(run?.cases).toHaveLength(lab.suites.find((suite) => suite.id === 'suite-formatting')?.caseCount ?? -1);
    const { getLab } = createLabMocks(1);
    expect(getLab.empty.experiments).toEqual([]);
    expect(getLab.empty.suites).toEqual([]);
    expect(getLab.empty.stats).toEqual([]);
    expect(getLab.empty.investigate.traces).toEqual([]);
  });
});
