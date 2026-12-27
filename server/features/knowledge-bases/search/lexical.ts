/**
 * The words list (docs/architecture/knowledge-index.md › Search): FTS5 `bm25` with column weights (path, symbols,
 * ident, heading, systems, body), the bases and any system scope filtered INSIDE the match, kinds and path globs on
 * the joined file. At most LEXICAL_LIMIT rowids, best first.
 */
import { sql, type RawBuilder } from 'kysely';
import type { KnowledgeSearchKind } from '../../../../src/api/contract/index.ts';
import type { KnowledgeDb } from '../repo.ts';
import { ftsQuery, type FtsScope } from './query-terms.ts';

export const LEXICAL_LIMIT = 150;
/** bm25 weights: path, symbols, ident, heading, systems (filter only), body. The eval tunes and records them. */
export const BM25_WEIGHTS = [3.0, 8.0, 4.0, 2.0, 0.0, 1.0] as const;

export interface ItemFilter {
  readonly kinds: readonly KnowledgeSearchKind[] | null;
  /** SQLite GLOB patterns over the file path (`apps/server/*`). */
  readonly globs: readonly string[] | null;
  /** Only these files (a system scope resolved to files); null: any. */
  readonly fileIds: readonly string[] | null;
  /**
   * Bases `fileIds` does not apply to (a search over several bases where the scope resolved in some only: the others
   * are searched whole). Absent or empty: `fileIds` applies to every base.
   */
  readonly openBaseIds?: readonly string[];
}

const joined = (parts: readonly RawBuilder<unknown>[], glue: string) => sql.join(parts, sql.raw(glue));

/** `**` and `*` both become GLOB's `*` (which crosses `/`); `?` stays. */
export function globOf(pattern: string): string {
  const clean = pattern.trim().replace(/^\.?\/+/, '');
  return clean.replace(/\*\*\/?/g, '*').replace(/\/$/, '/*');
}

/**
 * The SQL condition for a filter, or null for none: on the file `f` (left-joined) and the file id `fileColumn`
 * (`c.file_id` for a chunk query, `f.id` for a file or symbol query).
 */
export function filterSql(
  filter: ItemFilter,
  fileColumn: 'c.file_id' | 'f.id' = 'c.file_id',
): RawBuilder<unknown> | null {
  const parts: RawBuilder<unknown>[] = [];
  if (filter.kinds !== null && filter.kinds.length > 0) {
    const kinds = joined(
      filter.kinds.map((kind) => sql`${kind}`),
      ', ',
    );
    // An uploaded document (no file) counts as a doc.
    parts.push(sql`(coalesce(f.kind, 'doc') in (${kinds}))`);
  }
  if (filter.globs !== null && filter.globs.length > 0) {
    parts.push(
      sql`(${joined(
        filter.globs.map((glob) => sql`f.path glob ${globOf(glob)}`),
        ' or ',
      )})`,
    );
  }
  if (filter.fileIds !== null) {
    const files =
      filter.fileIds.length === 0
        ? sql`0`
        : sql`${sql.ref(fileColumn)} in (${joined(
            filter.fileIds.map((id) => sql`${id}`),
            ', ',
          )})`;
    const open = filter.openBaseIds ?? [];
    if (open.length === 0) parts.push(files);
    else {
      const baseColumn = fileColumn === 'f.id' ? 'f.knowledge_base_id' : 'c.knowledge_base_id';
      parts.push(
        sql`(${files} or ${sql.ref(baseColumn)} in (${joined(
          open.map((id) => sql`${id}`),
          ', ',
        )}))`,
      );
    }
  }
  return parts.length === 0 ? null : joined(parts, ' and ');
}

export async function lexicalList(
  db: KnowledgeDb,
  terms: readonly string[],
  scope: FtsScope,
  filter: ItemFilter,
  limit = LEXICAL_LIMIT,
): Promise<number[]> {
  const match = ftsQuery(terms, scope);
  if (match === null) return [];
  const where = filterSql(filter);
  const [w1, w2, w3, w4, w5, w6] = BM25_WEIGHTS;
  // No file filter: the bases are already inside the match, so the FTS table alone answers (no join per match).
  const rows =
    where === null
      ? await sql<{ rowid: number }>`
          select rowid from knowledge_index_fts where knowledge_index_fts match ${match}
          order by bm25(knowledge_index_fts, ${w1}, ${w2}, ${w3}, ${w4}, ${w5}, ${w6}) limit ${limit}`.execute(db)
      : await sql<{ rowid: number }>`
          select fts.rowid as rowid
          from knowledge_index_fts fts
          join knowledge_index_chunks c on c.rowid_ = fts.rowid
          left join knowledge_files f on f.id = c.file_id
          where knowledge_index_fts match ${match} and ${where}
          order by bm25(knowledge_index_fts, ${w1}, ${w2}, ${w3}, ${w4}, ${w5}, ${w6})
          limit ${limit}`.execute(db);
  return rows.rows.map((row) => row.rowid);
}
