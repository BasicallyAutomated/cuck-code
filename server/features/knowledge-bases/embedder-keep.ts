/**
 * A change of embedder that the person has not re-indexed after (2026-11-26). Saving a new Embedder records the id the organisation's vectors
 * were made under; while it is recorded, ./ai.ts › knowledgeAI names that id as the embedder's, so knowledge and
 * memory keep the vectors they have, nothing re-embeds by itself, and new or changed text is embedded by the new model
 * under the same id. Lab › Models says with Re-index everything
 * (./embedder-change.ts › reindexAfterEmbedderChange), which forgets it and re-embeds under the new model's own id.
 *
 * A change of vector SIZE is never kept: vectors of two sizes cannot be compared, so ./index/embed.ts re-embeds.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { KnowledgeIndexTables } from './index-tables.ts';

const keepDb = (db: Kysely<CoreTables>) => db.$extendTables<Pick<KnowledgeIndexTables, 'knowledge_embedder_keep'>>();

export interface KeptVectors {
  /** The id the organisation's vectors were made under, and still are while this is kept. */
  readonly vectorId: string;
  readonly since: Date;
}

export async function keptVectorsOf(db: Kysely<CoreTables>, orgId: string): Promise<KeptVectors | null> {
  const row = await keepDb(db)
    .selectFrom('knowledge_embedder_keep')
    .select(['vector_id', 'changed_at'])
    .where('org_id', '=', orgId)
    .executeTakeFirst()
    .catch(() => undefined); // a server without the knowledge tables (a test of one module) keeps nothing
  return row === undefined ? null : { vectorId: row.vector_id, since: new Date(row.changed_at) };
}

/** The id the organisation's knowledge vectors are stored under (the one most of its indexes use), or null: none yet. */
export async function storedVectorsId(db: Kysely<CoreTables>, orgId: string): Promise<string | null> {
  const rows = await db
    .$extendTables<Pick<KnowledgeIndexTables, 'knowledge_index_state'>>()
    .selectFrom('knowledge_index_state')
    .select(['embed_model'])
    .where('org_id', '=', orgId)
    .where('embed_model', 'is not', null)
    .execute()
    .catch(() => []);
  const counts = new Map<string, number>();
  for (const row of rows)
    if (row.embed_model !== null) counts.set(row.embed_model, (counts.get(row.embed_model) ?? 0) + 1);
  let best: string | null = null;
  for (const [id, n] of counts) if (best === null || n > (counts.get(best) ?? 0)) best = id;
  return best;
}

/**
 * After the Embedder was saved: keeps the vectors the organisation's indexes STORE (`stored`), unless the new model's
 * own id is that one (switched back): then nothing is kept. A picked model that cannot run yet (`own` null: no account
 * serves it) keeps them too, so they are still there once it can. A second change before re-indexing keeps the FIRST
 * id: the vectors are still those.
 */
export async function keepVectorsAfterChange(
  db: Kysely<CoreTables>,
  orgId: string,
  stored: string | null,
  own: string | null,
  now: Date,
): Promise<void> {
  const kept = await keptVectorsOf(db, orgId);
  const vectors = kept?.vectorId ?? stored;
  if (vectors === null || (own !== null && vectors === own)) {
    await forgetKeptVectors(db, orgId);
    return;
  }
  if (kept !== null) return;
  await keepDb(db)
    .insertInto('knowledge_embedder_keep')
    .values({ org_id: orgId, vector_id: vectors, changed_at: now })
    .onConflict((oc) => oc.column('org_id').doUpdateSet({ vector_id: vectors, changed_at: now }))
    .execute();
}

export async function forgetKeptVectors(db: Kysely<CoreTables>, orgId: string): Promise<void> {
  await keepDb(db).deleteFrom('knowledge_embedder_keep').where('org_id', '=', orgId).execute();
}
