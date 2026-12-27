/**
 * The seam between the eval and the project index's search (A5.40; DESIGN § 12.2): the request each index
 * configuration (L, V, F, F+S, F+R, F+S+R, F+S+R(lines), CONTROL-shuffle) sends and the answer it scores.
 * ./pipeline.ts answers it through the real `searchIndex` over a scratch index of a clean clone at the commit.
 */
import type { RankedHit } from './metrics.ts';

export interface PipelineRequest {
  readonly query: string;
  readonly limit: number;
  readonly systems?: readonly string[];
  readonly match?: 'any' | 'all';
  /**
   * `lexical` (L), `vector` (V), `fused` (F), `fused+rerank` (F+R), `fused+rerank+lines` (the `lines` chunker instead
   * of tree-sitter), `fused+noise` (the reranker replaced by seeded noise: CONTROL-noise on F+S+R).
   */
  readonly mode: 'lexical' | 'vector' | 'fused' | 'fused+rerank' | 'fused+rerank+lines' | 'fused+noise';
}

export interface PipelineAnswer {
  readonly hits: readonly RankedHit[];
  readonly ms: number;
  readonly costUsd: number;
  readonly note?: string;
}

export type PipelineSearch = (request: PipelineRequest) => Promise<PipelineAnswer>;

/** A's hit (DESIGN § 5.5) as the eval scores it: its path (or the uploaded document's name) and its snippet. */
export function hitOf(hit: {
  readonly path: string | null;
  readonly document: string | null;
  readonly snippet: string;
}): RankedHit {
  return { path: hit.path ?? hit.document ?? '', text: hit.snippet };
}

export const PIPELINE_PENDING =
  "no --checkout was given: the index rows need a clean clone of the repository at the gold set's commit";
