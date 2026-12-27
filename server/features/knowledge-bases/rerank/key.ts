/**
 * The reranker cache's key (A5.40): a score is stable while the model, the instruction, the query and the passage
 * are. The query is folded (trimmed, runs of whitespace as one space) so "where is  X" and "where is X" share
 * scores; case is kept (code is case-sensitive, and a cross-encoder may read `Foo` and `foo` differently). A
 * passage is named by the sha256 of the text the stage SENDS (what lane A's pipeline gives it), so a rewritten or
 * renamed chunk is a new key and an unchanged one is never sent twice.
 */
import { createHash } from 'node:crypto';

/** What the default reranker is told relevance means here (Qwen3's `task`). Changing it starts a new cache. */
export const RERANK_INSTRUCTION =
  "Given a developer's question about a codebase, rank the code and documentation passages that answer it.";

export const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export const normalizedQuery = (query: string): string => query.trim().replace(/\s+/g, ' ');

export interface RerankKey {
  readonly model: string;
  readonly instructionHash: string;
  readonly queryHash: string;
}

/**
 * The key of one query's scores in one organisation (each passage adds the sha256 of its text as sent). The
 * organisation is folded into `instructionHash`: the cache table has no organisation column, and one organisation's
 * scores are never served to another (whose blocks and policy may differ).
 */
export function rerankKey(
  model: string,
  query: string,
  instruction: string = RERANK_INSTRUCTION,
  orgId = '',
): RerankKey {
  return {
    model,
    instructionHash: sha256(`${orgId}\n${instruction}`),
    queryHash: sha256(normalizedQuery(query)),
  };
}
