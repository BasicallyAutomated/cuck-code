/**
 * How many fused candidates a knowledge search sends to the reranker, and how long it waits for the answer. Both come
 * from the environment (server/core/config.ts validates them), so a slower reranker — a small local model on a modest
 * GPU, ~95 ms per 4,000-character passage measured on buildbox's RTX 2080 (2026-11-25) — can be given fewer passages and a
 * longer wait instead of always missing the 2.5 s default and leaving every search unranked.
 */
function bounded(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** KNOWLEDGE_RERANK_CANDIDATES (10–150, default 50). */
export function rerankCandidates(fallback: number): number {
  return bounded('KNOWLEDGE_RERANK_CANDIDATES', fallback, 10, 150);
}

/** KNOWLEDGE_RERANK_DEADLINE_MS (500–15000, default 2500). */
export function rerankDeadlineMs(fallback: number): number {
  return bounded('KNOWLEDGE_RERANK_DEADLINE_MS', fallback, 500, 15_000);
}
