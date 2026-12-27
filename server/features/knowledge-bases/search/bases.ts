/** The bases a search reads, described from their index state (./pipeline.ts › SearchBase). */
import { isUuid } from '../../../core/ids.ts';
import type { KnowledgeDb } from '../repo.ts';
import type { SearchBase } from './pipeline.ts';

/** `baseIds` of `orgId` only (any other id is dropped); `stale`: the bases whose checkout moved. */
export async function describeBases(
  db: KnowledgeDb,
  orgId: string,
  baseIds: readonly string[],
  stale: ReadonlySet<string> = new Set(),
): Promise<SearchBase[]> {
  const ids = [...new Set(baseIds.filter(isUuid))];
  if (ids.length === 0) return [];
  const rows = await db
    .selectFrom('knowledge_bases as b')
    .leftJoin('knowledge_index_state as s', 's.knowledge_base_id', 'b.id')
    .select([
      'b.id',
      'b.name',
      's.project_id',
      's.embed_model',
      's.reembed_from_model',
      's.index_version',
      's.head_commit',
      's.finished_at',
      's.files_pending',
      's.chunks_embeddable',
      's.chunks_embedded',
      's.vectors_off_reason',
    ])
    .where('b.id', 'in', ids)
    .where('b.org_id', '=', orgId)
    .execute();
  const order = new Map(ids.map((id, index) => [id, index]));
  return rows
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((row) => {
      const embeddable = row.chunks_embeddable ?? 0;
      const embedded = row.chunks_embedded ?? 0;
      // a re-embed (../index/embed.ts): no vectors are compared for this base until every chunk has a new one
      const reembedding = row.reembed_from_model != null;
      return {
        id: row.id,
        name: row.name,
        projectId: row.project_id ?? null,
        model: row.embed_model ?? null,
        version: row.index_version ?? 0,
        headCommit: row.head_commit ?? null,
        indexedAt: row.finished_at?.toISOString() ?? null,
        pendingFiles: row.files_pending ?? 0,
        stale: stale.has(row.id),
        vectors: reembedding
          ? 'off'
          : embedded === 0
            ? row.embed_model == null
              ? 'off'
              : 'partial'
            : embedded >= embeddable
              ? 'on'
              : 'partial',
        vectorsNote: row.vectors_off_reason ?? null,
        reembedding,
      } satisfies SearchBase;
    });
}
