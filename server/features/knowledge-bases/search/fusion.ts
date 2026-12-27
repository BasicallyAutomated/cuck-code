/**
 * Reciprocal rank fusion (Cormack et al.): `score(d) = Σ w_l / (k + rank_l(d))`, rank 1-based, `k = 60`. Each list
 * is a ranking of chunk rowids; a chunk found by several lists rises. Ties break by the best single rank, then by id,
 * so the order is deterministic.
 */
export const RRF_K = 60;

export type ListName = 'lexical' | 'vector' | 'symbol' | 'path';

export interface Fused {
  readonly id: number;
  readonly score: number;
  /** Where each list ranked it (1-based). */
  readonly ranks: Readonly<Partial<Record<ListName, number>>>;
}

export function fuse(
  lists: Readonly<Partial<Record<ListName, readonly number[]>>>,
  weights: Readonly<Partial<Record<ListName, number>>> = {},
  k = RRF_K,
): Fused[] {
  const scores = new Map<number, { score: number; ranks: Partial<Record<ListName, number>>; best: number }>();
  for (const [name, ids] of Object.entries(lists) as [ListName, readonly number[]][]) {
    const weight = weights[name] ?? 1;
    const seen = new Set<number>();
    ids.forEach((id, index) => {
      if (seen.has(id)) return;
      seen.add(id);
      const rank = index + 1;
      const entry = scores.get(id) ?? { score: 0, ranks: {}, best: Number.POSITIVE_INFINITY };
      entry.score += weight / (k + rank);
      entry.ranks[name] = rank;
      entry.best = Math.min(entry.best, rank);
      scores.set(id, entry);
    });
  }
  return [...scores.entries()]
    .map(([id, entry]) => ({ id, score: entry.score, ranks: entry.ranks, best: entry.best }))
    .sort((a, b) => b.score - a.score || a.best - b.best || a.id - b.id)
    .map(({ id, score, ranks }) => ({ id, score, ranks }));
}
