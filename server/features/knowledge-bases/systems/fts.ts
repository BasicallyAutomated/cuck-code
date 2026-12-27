/**
 * Rewriting the FTS rows of files whose systems changed (design § 5.2, § 7.4: re-tagging rewrites the FTS row, never
 * the embedding). `knowledge_index_fts` is contentless with delete support, so a row is replaced whole: deleted by
 * its rowid (`knowledge_index_chunks.rowid_`) and inserted again with every column.
 *
 * The columns come from the index writer's ONE builder (../index/write.ts › ftsColumnsOf, the same one
 * writeChunks and rewriteSystemsColumn use), so a row tagging rewrote holds exactly the words the writer wrote: only
 * its `systems` tokens differ. This file only batches it (a whole base's rows after a catalogue edit: one delete and
 * one insert per FTS_BATCH rows instead of two statements a chunk).
 *
 * On the bare handle (the tag job) each FTS_BATCH is its own short transaction with a turn of the event loop between
 * them: AutoHUB's first tagging rewrites 97,000 rows (about 70 s of FTS work), which in one go would hold every
 * request that long. Inside a request's transaction the rows go with it.
 */
import { sql } from 'kysely';
import { yieldToEventLoop } from '../../../core/jobs/yield.ts';
import { baseToken } from '../index/header.ts';
import { ftsColumnsOf } from '../index/write.ts';
import type { KnowledgeDb } from '../repo.ts';

/**
 * FTS rows written per statement and, on the bare handle, per transaction: replacing a row of a contentless FTS
 * table costs about 3 ms on AutoHUB's index (its delete reads the row's postings), so 50 rows hold the connection
 * about 150 ms.
 */
const FTS_BATCH = 50;
/** Files read per batch. */
const FILE_BATCH = 100;

/** Replaces the FTS rows of these files' chunks, with `keys` (a file id → its system keys) as their systems. */
export async function rewriteFtsSystems(
  db: KnowledgeDb,
  baseId: string,
  keys: ReadonlyMap<string, readonly string[]>,
): Promise<number> {
  let rewritten = 0;
  const fileIds = [...keys.keys()];
  for (let i = 0; i < fileIds.length; i += FILE_BATCH) {
    const batch = fileIds.slice(i, i + FILE_BATCH);
    const chunks = await db
      .selectFrom('knowledge_index_chunks as c')
      .innerJoin('knowledge_files as f', 'f.id', 'c.file_id')
      .select(['c.rowid_', 'c.file_id', 'c.heading_path', 'c.symbol_names', 'c.display_text', 'c.index_text', 'f.path'])
      .where('c.knowledge_base_id', '=', baseId)
      .where('c.file_id', 'in', batch)
      .execute();
    const token = baseToken(baseId);
    const rowsOf = chunks.map((chunk) => {
      const columns = ftsColumnsOf(
        {
          symbolNames: chunk.symbol_names,
          displayText: chunk.display_text,
          indexText: chunk.index_text,
          headingPath: chunk.heading_path,
        },
        chunk.path,
        keys.get(chunk.file_id ?? '') ?? [],
      );
      // writeFtsRow's `systems` value: the base token first, then the system tokens.
      const systems = `${token} ${columns.systems}`.trim();
      return sql`(${chunk.rowid_}, ${columns.path}, ${columns.symbols}, ${columns.ident}, ${columns.heading},
        ${systems}, ${columns.body})`;
    });
    for (let j = 0; j < rowsOf.length; j += FTS_BATCH) {
      const ids = chunks.slice(j, j + FTS_BATCH).map((chunk) => chunk.rowid_);
      const write = async (trx: KnowledgeDb) => {
        await sql`delete from knowledge_index_fts where rowid in (${sql.join(ids)})`.execute(trx);
        await sql`insert into knowledge_index_fts (rowid, path, symbols, ident, heading, systems, body)
          values ${sql.join(rowsOf.slice(j, j + FTS_BATCH))}`.execute(trx);
      };
      // Inside a request's transaction the rows go with it; on the bare handle (the job) in a short one of their own.
      if (db.isTransaction) await write(db);
      else {
        await db.transaction().execute(write);
        await yieldToEventLoop();
      }
    }
    rewritten += chunks.length;
  }
  return rewritten;
}
