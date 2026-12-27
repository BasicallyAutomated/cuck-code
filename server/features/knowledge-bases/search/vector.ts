/**
 * The meaning list (docs/architecture/knowledge-index.md › Search). Scoped (a system, kinds or paths): the exact dot
 * product over the scope's chunks, read from their stored vectors (one system is usually ≤ 10k chunks: measured
 * 19 ms at 5k). Unscoped: the resident 1-bit index picks OVERSAMPLE coarse candidates per base, rescored exactly. At
 * most VECTOR_LIMIT rowids, best first, scoring above VECTOR_FLOOR.
 */
import { sql } from 'kysely';
import type { KnowledgeDb } from '../repo.ts';
import { filterSql, type ItemFilter } from './lexical.ts';
import { coarsePositions, EXACT_RESCORE, OVERSAMPLE, queryBits, rescoreResident, residentIndex } from './resident.ts';
import { dot, normalized, vecOf } from './vectors.ts';

export const VECTOR_LIMIT = 150;
/** A cosine below this is not meaning, it is noise (the old ranking's 0.25). */
export const VECTOR_FLOOR = 0.25;
/** A scope above this many chunks is searched through the resident index instead (then filtered). */
const SCOPED_EXACT_MAX = 30_000;

export interface VectorBase {
  readonly id: string;
  /** The embedding model the base's vectors were made with, or null (none yet). */
  readonly model: string | null;
  readonly version: number;
}

export interface QueryVector {
  readonly values: readonly number[];
  /** The query's embedding model: only vectors of the same model and dimensions are compared. */
  readonly model: string | null;
}

interface Scored {
  readonly id: number;
  readonly score: number;
}

async function exact(
  db: KnowledgeDb,
  ids: readonly number[] | null,
  base: VectorBase,
  model: string,
  query: Float32Array,
  filter: ItemFilter,
): Promise<Scored[]> {
  const where = filterSql(filter);
  const inIds =
    ids === null
      ? sql``
      : ids.length === 0
        ? sql`and 0`
        : sql`and c.rowid_ in (${sql.join(ids.map((id) => sql`${id}`))})`;
  const rows = await sql<{ rowid_: number; vec: Uint8Array }>`
    select c.rowid_, e.vec from knowledge_index_chunks c
    join knowledge_embeddings e on e.content_hash = c.content_hash and e.model = ${model} and e.dims = ${query.length}
    left join knowledge_files f on f.id = c.file_id
    where c.knowledge_base_id = ${base.id} and c.embeddable = 1 ${inIds}
    ${where === null ? sql`` : sql`and ${where}`}`.execute(db);
  return rows.rows.map((row) => ({ id: row.rowid_, score: dot(query, vecOf(row.vec)) }));
}

async function scopeSize(db: KnowledgeDb, baseId: string, filter: ItemFilter): Promise<number> {
  const where = filterSql(filter);
  const row = await sql<{ n: number }>`
    select count(*) as n from knowledge_index_chunks c left join knowledge_files f on f.id = c.file_id
    where c.knowledge_base_id = ${baseId} and c.embeddable = 1 ${where === null ? sql`` : sql`and ${where}`}`.execute(
    db,
  );
  return row.rows[0]?.n ?? 0;
}

/**
 * The model a base's vectors are compared under: the query's, always. A query vector of unknown model is compared
 * with nothing (dimensions alone say nothing: every provider defaults to 768), and a base whose vectors were made
 * with another model has none of the query's to compare (the join on model finds none).
 */
const modelFor = (_base: VectorBase, vector: QueryVector): string | null => vector.model;

export async function vectorList(
  db: KnowledgeDb,
  bases: readonly VectorBase[],
  vector: QueryVector,
  filter: ItemFilter,
  options: { readonly limit?: number; readonly oversample?: number } = {},
): Promise<number[]> {
  const query = normalized(vector.values);
  const scoped = filter.kinds !== null || filter.globs !== null || filter.fileIds !== null;
  const all: Scored[] = [];
  for (const base of bases) {
    const model = modelFor(base, vector);
    if (model === null) continue;
    if (scoped && (await scopeSize(db, base.id, filter)) <= SCOPED_EXACT_MAX) {
      all.push(...(await exact(db, null, base, model, query, filter)));
      continue;
    }
    const index = await residentIndex(db, base.id, model, query.length, base.version);
    if (index.ids.length === 0) continue;
    const positions = coarsePositions(index, queryBits(query), options.oversample ?? OVERSAMPLE);
    const coarse = rescoreResident(index, positions, query, EXACT_RESCORE);
    for (let i = 0; i < coarse.length; i += 500) {
      all.push(
        ...(await exact(
          db,
          coarse.slice(i, i + 500),
          base,
          model,
          query,
          scoped ? filter : { kinds: null, globs: null, fileIds: null },
        )),
      );
    }
  }
  return all
    .filter((entry) => entry.score >= VECTOR_FLOOR)
    .sort((a, b) => b.score - a.score || a.id - b.id)
    .slice(0, options.limit ?? VECTOR_LIMIT)
    .map((entry) => entry.id);
}

/** The exact top `limit` above VECTOR_FLOOR with no coarse pass (the resident index's proof compares against it). */
export async function exactVectorList(
  db: KnowledgeDb,
  base: VectorBase,
  vector: QueryVector,
  limit = VECTOR_LIMIT,
): Promise<number[]> {
  const model = modelFor(base, vector);
  if (model === null) return [];
  const query = normalized(vector.values);
  const scored = await exact(db, null, base, model, query, { kinds: null, globs: null, fileIds: null });
  return scored
    .filter((entry) => entry.score >= VECTOR_FLOOR)
    .sort((a, b) => b.score - a.score || a.id - b.id)
    .slice(0, limit)
    .map((entry) => entry.id);
}
