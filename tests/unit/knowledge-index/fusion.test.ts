/**
 * Reciprocal rank fusion (server/features/knowledge-bases/search/fusion.ts): a golden order from fixed lists, where
 * RRF and a normalized-score sum disagree (a long list's 90th place still adds 1/150 under RRF, but almost nothing
 * under a normalized sum), plus the tie-break and weights. The normalized-sum mutant fails the golden case.
 */
import { describe, expect, it } from 'vitest';
import { fuse, RRF_K } from '../../../server/features/knowledge-bases/search/fusion.ts';

describe('fuse', () => {
  it('ranks by Σ 1/(k + rank) with k = 60 (golden)', () => {
    expect(RRF_K).toBe(60);
    const long = Array.from({ length: 100 }, (_, i) => 1000 + i);
    long[89] = 2; // b at rank 90 of 100
    const fused = fuse({ lexical: [1, 2], vector: long });
    // b: 1/62 + 1/150 = 0.02280 beats a: 1/61 = 0.01639 (a normalized sum puts a first: 1 > 0.5 + 0.11)
    expect(fused[0]?.id).toBe(2);
    expect(fused[1]?.id).toBe(1);
    expect(fused[0]?.score).toBeCloseTo(1 / 62 + 1 / 150, 10);
    expect(fused[0]?.ranks).toEqual({ lexical: 2, vector: 90 });
  });

  it('breaks ties by the best single rank, then the id, and honours weights', () => {
    const tie = fuse({ lexical: [7], vector: [3] });
    expect(tie.map((entry) => entry.id)).toEqual([3, 7]);
    const weighted = fuse({ lexical: [7], vector: [3] }, { lexical: 2 });
    expect(weighted.map((entry) => entry.id)).toEqual([7, 3]);
  });

  it('counts an id once per list', () => {
    expect(fuse({ lexical: [5, 5, 6] })[0]?.score).toBeCloseTo(1 / 61, 10);
  });
});
