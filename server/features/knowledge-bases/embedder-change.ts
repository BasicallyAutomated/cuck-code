/**
 * What happens when the Embedder job's model is saved (Lab › Models), and what Lab › Models says about it meanwhile
 * (docs/architecture/knowledge-index.md › Re-embedding):
 *
 *   (a save no longer re-embeds by itself: ./embedder-keep.ts keeps the vectors until Re-index everything)
 *   reindexAfterEmbedderChange forgets the kept vectors, then queueAfterEmbedderChange
 *   queueAfterEmbedderChange   every project index of the organisation gets an embedding pass, whose first run
 *                              records the old embedder (`noteEmbedder`, `reembed_from_*`) and makes the new one's
 *                              vectors; memory's notes are queued to embed again (../memory/reembed.ts). Search
 *                              compares a re-embedding base by words and symbols until its last chunk is done.
 *   reembedProgress            the organisation's re-embed summed over its indexes, or null when none runs.
 *   inUseLookup                the Embedder's and Reranker's model in use, where it comes from and what it does.
 */
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import type { ModelChainInUse, ModelChainReembed } from '../../../src/api/contract/index.ts';
import { queueMemoryReembed } from '../memory/reembed.ts';
import { forgetKeptVectors, keptVectorsOf } from './embedder-keep.ts';
import { knowledgeAI } from './ai.ts';
import { embeddedCount } from './index/embed.ts';
import { queueEmbed } from './index/jobs.ts';
import { knowledgeDb } from './repo.ts';

export async function queueAfterEmbedderChange(
  services: AppServices,
  db: Kysely<CoreTables>,
  orgId: string,
): Promise<number> {
  const bases = await knowledgeDb(db)
    .selectFrom('knowledge_index_state')
    .select('knowledge_base_id')
    .where('org_id', '=', orgId)
    .execute()
    .catch(() => []); // a server without the knowledge tables (a test of one module) has no index to re-embed
  for (const base of bases) await queueEmbed(services, base.knowledge_base_id, undefined, db);
  await queueMemoryReembed(db, orgId).catch(() => undefined);
  return bases.length;
}

/**
 * Re-index everything (the button under a changed Embedder, 2026-11-26): forgets the kept vectors so the new
 * model's own id is used, then queues the same re-embed a change used to queue by itself. Answers how many indexes.
 */
export async function reindexAfterEmbedderChange(
  services: AppServices,
  db: Kysely<CoreTables>,
  orgId: string,
): Promise<number> {
  await forgetKeptVectors(db, orgId);
  return queueAfterEmbedderChange(services, db, orgId);
}

export async function reembedProgress(db: Kysely<CoreTables>, orgId: string): Promise<ModelChainReembed | null> {
  const states = await knowledgeDb(db)
    .selectFrom('knowledge_index_state')
    .select(['knowledge_base_id', 'embed_model', 'embed_dims', 'reembed_from_model'])
    .where('org_id', '=', orgId)
    .where('reembed_from_model', 'is not', null)
    .execute()
    .catch(() => []);
  let done = 0;
  let total = 0;
  let replacing: string | null = null;
  for (const state of states) {
    if (state.embed_model === null || state.embed_dims === null || state.reembed_from_model === null) continue;
    const chunks = await sql<{ n: number }>`
      select count(*) as n from knowledge_index_chunks
       where knowledge_base_id = ${state.knowledge_base_id} and embeddable = 1`.execute(db);
    total += chunks.rows[0]?.n ?? 0;
    done += await embeddedCount(knowledgeDb(db), state.knowledge_base_id, state.embed_model, state.embed_dims);
    replacing ??= state.reembed_from_model;
  }
  return replacing === null ? null : { done, total, replacing };
}

const NOTHING: Omit<ModelChainInUse, 'reembed' | 'kept'> = {
  modelId: null,
  model: null,
  host: null,
  from: 'none',
  state: 'none',
  accountLabel: null,
  dimensions: null,
};

/**
 * The Embedder's and Reranker's model in use for a person (what knowledge and memory call now), for Lab › Models: one
 * look at the AI choice serves both rows (`inUseLookup`).
 */
export function inUseLookup(
  services: AppServices,
  db: Kysely<CoreTables>,
  who: { readonly orgId: string; readonly userId: string },
): (role: 'embedder' | 'reranker') => Promise<ModelChainInUse> {
  let ai: ReturnType<typeof knowledgeAI> | null = null;
  return async (role) => {
    ai ??= knowledgeAI(services, { orgId: who.orgId, projectId: null, userId: who.userId, db });
    const chosen = await ai;
    const base = (role === 'embedder' ? chosen.embedderInUse : chosen.rerankerInUse) ?? NOTHING;
    if (role !== 'embedder') return { ...base, reembed: null, kept: null };
    const kept = await keptVectorsOf(db, who.orgId);
    return {
      ...base,
      reembed: await reembedProgress(db, who.orgId),
      kept: kept === null ? null : { vectorsOf: kept.vectorId, since: kept.since.toISOString() },
    };
  };
}
