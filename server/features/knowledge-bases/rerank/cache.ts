/**
 * The reranker's score cache (A5.40, table `knowledge_rerank_cache` of lane A's migration 0003_code_index): only the
 * passages a query has not scored yet are sent, so asking again costs nothing and answers in milliseconds.
 *
 *   cachedScores(db, key, hashes)     the scores this key already has, by content hash
 *   storeScores(db, key, scores, at)  writes new ones (a repeat is ignored)
 *   pruneRerankCache(db, now)         drops scores older than RERANK_CACHE_DAYS (the embed job calls it)
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import type { KnowledgeIndexTables } from '../index-tables.ts';
import type { RerankKey } from './key.ts';

export const RERANK_CACHE_DAYS = 14;
/** SQLite's bound-parameter ceiling is far above this; a batch of candidates is at most 150. */
const IN_CHUNK = 400;

const cacheDb = (db: Kysely<CoreTables>) => db.$extendTables<Pick<KnowledgeIndexTables, 'knowledge_rerank_cache'>>();

export async function cachedScores(
  db: Kysely<CoreTables>,
  key: RerankKey,
  contentHashes: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (contentHashes.length === 0) return out;
  const fresh = new Date(now.getTime() - RERANK_CACHE_DAYS * 86_400_000);
  const unique = [...new Set(contentHashes)];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const rows = await cacheDb(db)
      .selectFrom('knowledge_rerank_cache')
      .select(['content_hash', 'score'])
      .where('model', '=', key.model)
      .where('instruction_hash', '=', key.instructionHash)
      .where('query_hash', '=', key.queryHash)
      .where('content_hash', 'in', unique.slice(i, i + IN_CHUNK))
      .where('created_at', '>=', fresh)
      .execute();
    for (const row of rows) out.set(row.content_hash, row.score);
  }
  return out;
}

export async function storeScores(
  db: Kysely<CoreTables>,
  key: RerankKey,
  scores: ReadonlyMap<string, number>,
  at: Date,
): Promise<void> {
  if (scores.size === 0) return;
  const rows = [...scores].map(([contentHash, score]) => ({
    model: key.model,
    instruction_hash: key.instructionHash,
    query_hash: key.queryHash,
    content_hash: contentHash,
    score,
    created_at: at,
  }));
  for (let i = 0; i < rows.length; i += 100) {
    await cacheDb(db)
      .insertInto('knowledge_rerank_cache')
      .values(rows.slice(i, i + 100))
      .onConflict((conflict) =>
        conflict.columns(['model', 'instruction_hash', 'query_hash', 'content_hash']).doUpdateSet((eb) => ({
          score: eb.ref('excluded.score'),
          created_at: eb.ref('excluded.created_at'),
        })),
      )
      .execute();
  }
}

/** Drops scores past RERANK_CACHE_DAYS; returns how many. */
export async function pruneRerankCache(db: Kysely<CoreTables>, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - RERANK_CACHE_DAYS * 86_400_000);
  const result = await cacheDb(db).deleteFrom('knowledge_rerank_cache').where('created_at', '<', cutoff).execute();
  return Number(result[0]?.numDeletedRows ?? 0);
}
