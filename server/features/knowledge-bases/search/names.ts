/**
 * The symbol and path lists (docs/architecture/knowledge-index.md › Search). Symbols: exact `name` or
 * `qualified_name`, then prefix, then trigram substring (`knowledge_names_trigram`), each mapped to the chunk holding
 * it. Paths: a file name or path fragment the query mentions, by trigram, each mapped to the file's first chunk.
 * Both are empty until there is something to find (the symbols lane fills `knowledge_symbols`).
 */
import { sql } from 'kysely';
import type { KnowledgeDb } from '../repo.ts';
import { filterSql, type ItemFilter } from './lexical.ts';

export const SYMBOL_LIMIT = 50;
export const PATH_LIMIT = 30;

const ids = (baseIds: readonly string[]) => sql.join(baseIds.map((id) => sql`${id}`));
const trigramQuery = (word: string) => `"${word.replace(/"/g, '""')}"`;

/** The chunk of each symbol: the one naming it, else the chunk of its file covering its first line. */
async function chunksOfSymbols(db: KnowledgeDb, symbolIds: readonly string[], filter: ItemFilter): Promise<number[]> {
  if (symbolIds.length === 0) return [];
  const where = filterSql(filter, 'f.id');
  const rows = await sql<{ sid: string; rowid_: number | null }>`
    select s.id as sid, (
      select c.rowid_ from knowledge_index_chunks c
      where c.file_id = s.file_id
        and (c.symbol_id = s.id or (c.start_line <= s.start_line and c.end_line >= s.start_line))
      order by (c.symbol_id = s.id) desc, c.position limit 1
    ) as rowid_
    from knowledge_symbols s
    join knowledge_files f on f.id = s.file_id
    where s.id in (${sql.join(symbolIds.map((id) => sql`${id}`))})
    ${where === null ? sql`` : sql`and ${where}`}`.execute(db);
  const bySymbol = new Map(rows.rows.map((row) => [row.sid, row.rowid_]));
  const out: number[] = [];
  for (const id of symbolIds) {
    const rowid = bySymbol.get(id);
    if (rowid !== undefined && rowid !== null && !out.includes(rowid)) out.push(rowid);
  }
  return out;
}

export async function symbolList(
  db: KnowledgeDb,
  baseIds: readonly string[],
  words: readonly string[],
  filter: ItemFilter,
  limit = SYMBOL_LIMIT,
): Promise<number[]> {
  if (words.length === 0 || baseIds.length === 0) return [];
  const found: string[] = [];
  const add = (rows: readonly { id: string }[]) => {
    for (const row of rows) if (!found.includes(row.id)) found.push(row.id);
  };
  for (const word of words) {
    const last = word.includes('.') ? (word.split('.').pop() ?? word) : word;
    add(
      (
        await sql<{ id: string }>`select id from knowledge_symbols
        where knowledge_base_id in (${ids(baseIds)})
          and (qualified_name = ${word} or name = ${last} or name = ${word} collate nocase)
        order by exported desc, length(qualified_name) limit ${limit}`.execute(db)
      ).rows,
    );
  }
  for (const word of words) {
    if (found.length >= limit) break;
    add(
      (
        await sql<{ id: string }>`select id from knowledge_symbols
        where knowledge_base_id in (${ids(baseIds)}) and name like ${`${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`} escape '\\'
        order by length(name) limit ${limit}`.execute(db)
      ).rows,
    );
  }
  for (const word of words) {
    if (found.length >= limit || word.length < 3) continue;
    add(
      (
        await sql<{
          id: string;
        }>`select s.id from knowledge_names_trigram t join knowledge_symbols s on s.rowid = t.rowid
        where knowledge_names_trigram match ${trigramQuery(word)} and s.knowledge_base_id in (${ids(baseIds)})
        order by length(s.qualified_name) limit ${limit}`.execute(db)
      ).rows,
    );
  }
  return (await chunksOfSymbols(db, found.slice(0, limit), filter)).slice(0, limit);
}

export async function pathList(
  db: KnowledgeDb,
  baseIds: readonly string[],
  words: readonly string[],
  filter: ItemFilter,
  limit = PATH_LIMIT,
): Promise<number[]> {
  if (words.length === 0 || baseIds.length === 0) return [];
  const where = filterSql(filter, 'f.id');
  const out: number[] = [];
  for (const word of words) {
    if (word.length < 3) continue;
    const rows = await sql<{ rowid_: number | null; path: string }>`
      select (select c.rowid_ from knowledge_index_chunks c where c.file_id = f.id order by c.position limit 1) as rowid_,
        f.path
      from knowledge_paths_trigram t
      join knowledge_files f on f.rowid = t.rowid
      where knowledge_paths_trigram match ${trigramQuery(word)}
        and f.knowledge_base_id in (${ids(baseIds)}) and f.state = 'indexed'
        ${where === null ? sql`` : sql`and ${where}`}
      order by (f.path = ${word} or f.path like ${`%/${word}`}) desc, length(f.path)
      limit ${limit}`.execute(db);
    for (const row of rows.rows) if (row.rowid_ !== null && !out.includes(row.rowid_)) out.push(row.rowid_);
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}
