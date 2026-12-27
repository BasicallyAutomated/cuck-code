import { describe, expect, it } from 'vitest';
import { parseSlice, stagePlan, STAGES } from './check-generators.ts';

const FEATURES = ['code', 'lab', 'admin', 'agents', 'approvals', 'attention', 'integrations', 'developers', 'fleet'];

describe('check:generators: the stages', () => {
  it('with no stage is the whole run', () => {
    expect(stagePlan(FEATURES)).toEqual({ generate: true, together: FEATURES, alone: FEATURES });
  });

  it('generate + together + every slice of alone is the whole run, each copy exactly once', () => {
    for (const count of [1, 2, 4, 5, 9, 12]) {
      const parts = [
        stagePlan(FEATURES, 'generate'),
        stagePlan(FEATURES, 'together'),
        ...Array.from({ length: count }, (_, i) => stagePlan(FEATURES, 'alone', { index: i + 1, count })),
      ];
      expect(parts.filter((part) => part.generate)).toHaveLength(1);
      expect(parts.flatMap((part) => part.together)).toEqual(FEATURES);
      expect(parts.flatMap((part) => part.alone).sort()).toEqual([...FEATURES].sort());
    }
  });

  it('a slice is round-robin, and one past the features is empty', () => {
    expect(stagePlan(FEATURES, 'alone', { index: 1, count: 5 }).alone).toEqual(['code', 'attention']);
    expect(stagePlan(FEATURES, 'alone', { index: 5, count: 5 }).alone).toEqual(['approvals']);
    expect(stagePlan(['code', 'lab'], 'alone', { index: 3, count: 3 }).alone).toEqual([]);
  });

  it('with one removable feature, its removal is the representative and there is nothing to do alone', () => {
    expect(stagePlan(['code'])).toEqual({ generate: true, together: ['code'], alone: [] });
    expect(stagePlan(['code'], 'alone')).toEqual({ generate: false, together: [], alone: [] });
  });

  it('parses a slice and refuses a bad one', () => {
    expect(parseSlice('2/5')).toEqual({ index: 2, count: 5 });
    for (const bad of ['0/3', '4/3', '1', 'a/b']) expect(() => parseSlice(bad)).toThrow(/--alone-slice/);
    expect(STAGES).toEqual(['generate', 'together', 'alone']);
  });
});
