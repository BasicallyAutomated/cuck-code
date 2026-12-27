/**
 * The eval's metrics (A5.40; DESIGN § 12.3), pure: a question's ranked hits against its gold.
 *
 *   recall@10        some gold file is among the first 10 hits
 *   coverage@10      the fraction of the gold files among the first 10 hits
 *   mrr              1 / the rank of the first gold hit (within the first 20), else 0
 *   symbolHit@10     a hit among the first 10 is in a gold file AND holds the gold symbol as a word (items with one)
 *   chunkRecall@20   some gold file is among the first 20 hits
 *   hardNegative     the gold outranks the item's hard negative (S06), when the item has one
 *
 * Hits are what the agent is handed (passages or chunks, best first), never deduplicated by file: two hits from one
 * file take two of the ten places, as they would in the answer.
 */
import type { GoldItem } from './gold.ts';

export interface RankedHit {
  readonly path: string;
  readonly text: string;
}

export interface QuestionScore {
  readonly recall10: boolean;
  readonly coverage10: number;
  readonly mrr: number;
  /** null: the item names no symbol. */
  readonly symbolHit10: boolean | null;
  readonly chunkRecall20: boolean;
  /** null: no hard negative. */
  readonly beatsHardNegative: boolean | null;
  /** The rank (1-based) of the first gold hit, or null. */
  readonly firstGoldRank: number | null;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const holdsWord = (text: string, word: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_$])${escape(word)}($|[^A-Za-z0-9_$])`).test(text);

export function scoreQuestion(item: GoldItem, hits: readonly RankedHit[]): QuestionScore {
  const goldPaths = new Set(item.gold.map((target) => target.path));
  const top10 = hits.slice(0, 10);
  const top20 = hits.slice(0, 20);
  const firstIndex = top20.findIndex((hit) => goldPaths.has(hit.path));
  const symbols = item.gold.filter((target) => target.symbol !== undefined);
  const symbolHit10 =
    symbols.length === 0
      ? null
      : top10.some((hit) =>
          symbols.some((target) => target.path === hit.path && holdsWord(hit.text, target.symbol ?? '')),
        );
  let beatsHardNegative: boolean | null = null;
  if (item.hardNegative !== undefined) {
    const negative = hits.findIndex((hit) => hit.path === item.hardNegative?.path);
    beatsHardNegative = firstIndex >= 0 && (negative < 0 || firstIndex < negative);
  }
  return {
    recall10: top10.some((hit) => goldPaths.has(hit.path)),
    coverage10: [...goldPaths].filter((path) => top10.some((hit) => hit.path === path)).length / goldPaths.size,
    mrr: firstIndex < 0 ? 0 : 1 / (firstIndex + 1),
    symbolHit10,
    chunkRecall20: firstIndex >= 0,
    beatsHardNegative,
    firstGoldRank: firstIndex < 0 ? null : firstIndex + 1,
  };
}

export interface Aggregate {
  readonly questions: number;
  readonly recall10: number;
  readonly coverage10: number;
  readonly mrr: number;
  readonly symbolHit10: number | null;
  readonly chunkRecall20: number;
  readonly hardNegative: number | null;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly costUsd: number;
}

export const percentile = (values: readonly number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] ?? 0;
};

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;

export function aggregate(
  rows: readonly { readonly score: QuestionScore; readonly ms: number; readonly costUsd: number }[],
): Aggregate {
  const symbols = rows.map((row) => row.score.symbolHit10).filter((v): v is boolean => v !== null);
  const negatives = rows.map((row) => row.score.beatsHardNegative).filter((v): v is boolean => v !== null);
  return {
    questions: rows.length,
    recall10: mean(rows.map((row) => (row.score.recall10 ? 1 : 0))),
    coverage10: mean(rows.map((row) => row.score.coverage10)),
    mrr: mean(rows.map((row) => row.score.mrr)),
    symbolHit10: symbols.length === 0 ? null : mean(symbols.map((v) => (v ? 1 : 0))),
    chunkRecall20: mean(rows.map((row) => (row.score.chunkRecall20 ? 1 : 0))),
    hardNegative: negatives.length === 0 ? null : mean(negatives.map((v) => (v ? 1 : 0))),
    p50Ms: percentile(
      rows.map((row) => row.ms),
      50,
    ),
    p95Ms: percentile(
      rows.map((row) => row.ms),
      95,
    ),
    costUsd: rows.reduce((n, row) => n + row.costUsd, 0),
  };
}
