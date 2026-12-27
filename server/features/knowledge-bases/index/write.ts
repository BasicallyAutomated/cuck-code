/**
 * Writing one file's rows into the project index (docs/architecture/knowledge-index.md › Jobs): its file row, chunks,
 * FTS rows, symbols (and their trigram names), edges — in ONE short transaction per file, opened by the caller after
 * reading and analyzing outside of any (the app's SQLite has one connection). A rewrite deletes the file's previous
 * chunks, FTS rows, symbols and edges first, and the assignments of its old chunks and symbols (their ids change);
 * the FILE's system assignments stay, so the systems lane re-tags rather than starts again. Removing a file takes
 * every row naming it.
 *
 * The FTS tables are contentless: their rows are deleted by rowid before the rows they index.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type { KnowledgeFileKind, KnowledgeSkipRule } from '../../../../src/api/contract/index.ts';
import type { EmbedPolicy, FileState } from '../index-tables.ts';
import type { KnowledgeDb, KnowledgeTables } from '../repo.ts';
import type { Analysis } from './analyzers.ts';
import {
  baseToken,
  chunkHeader,
  contentHashOf,
  identColumn,
  indexTextOf,
  pathColumn,
  systemsColumn,
} from './header.ts';

export interface FileFacts {
  readonly baseId: string;
  readonly orgId: string;
  readonly path: string;
  readonly sha: string;
  readonly language: string | null;
  readonly kind: KnowledgeFileKind;
  readonly state: FileState;
  readonly rule: KnowledgeSkipRule | null;
  readonly embedPolicy: EmbedPolicy;
  readonly size: number;
  readonly truncated: boolean;
}

export interface WrittenFile {
  readonly fileId: string;
  readonly chunks: number;
  readonly embeddable: number;
  readonly symbols: number;
  readonly edges: number;
}

/** Symbol rows a statement (12 values a row: well under SQLite's bound-variable limit). */
const SYMBOL_BATCH = 200;
/** Edge rows a statement (9 values a row). */
const EDGE_BATCH = 300;

const inList = (ids: readonly (string | number)[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

/** Every row derived from the files `fileIds` of `baseId`, except the file rows (and their assignments) themselves. */
async function clearDerived(db: KnowledgeDb, _baseId: string, fileIds: readonly string[]): Promise<void> {
  if (fileIds.length === 0) return;
  for (let i = 0; i < fileIds.length; i += 500) {
    const ids = fileIds.slice(i, i + 500);
    const chunks = await db
      .selectFrom('knowledge_index_chunks')
      .select(['rowid_', 'id'])
      .where('file_id', 'in', ids)
      .execute();
    const symbols = await sql<{ rowid: number; id: string }>`
      select rowid_ as rowid, id from knowledge_symbols where file_id in (${inList(ids)})`.execute(db);
    if (chunks.length > 0) {
      for (let j = 0; j < chunks.length; j += 500) {
        const slice = chunks.slice(j, j + 500);
        await sql`delete from knowledge_index_fts where rowid in (${inList(slice.map((c) => c.rowid_))})`.execute(db);
        await db
          .deleteFrom('knowledge_item_systems')
          .where('item_type', '=', 'chunk')
          .where(
            'item_id',
            'in',
            slice.map((c) => c.id),
          )
          .execute();
      }
    }
    const symbolRows = symbols.rows;
    for (let j = 0; j < symbolRows.length; j += 500) {
      const slice = symbolRows.slice(j, j + 500);
      await sql`delete from knowledge_names_trigram where rowid in (${inList(slice.map((s) => s.rowid))})`.execute(db);
      const symbolIds = slice.map((s) => s.id);
      await db
        .deleteFrom('knowledge_item_systems')
        .where('item_type', '=', 'symbol')
        .where('item_id', 'in', symbolIds)
        .execute();
      await db
        .deleteFrom('knowledge_edges')
        .where('from_type', '=', 'symbol')
        .where('from_id', 'in', symbolIds)
        .execute();
      await db.deleteFrom('knowledge_edges').where('to_type', '=', 'symbol').where('to_id', 'in', symbolIds).execute();
    }
    await db.deleteFrom('knowledge_edges').where('from_type', '=', 'file').where('from_id', 'in', ids).execute();
    await db.deleteFrom('knowledge_index_chunks').where('file_id', 'in', ids).execute();
    await db.deleteFrom('knowledge_symbols').where('file_id', 'in', ids).execute();
  }
}

/** Removes files from the index: their chunks, words, vectors' references, symbols, edges and assignments. */
export async function removeFiles(db: KnowledgeDb, baseId: string, fileIds: readonly string[]): Promise<void> {
  if (fileIds.length === 0) return;
  await clearDerived(db, baseId, fileIds);
  for (let i = 0; i < fileIds.length; i += 500) {
    const ids = fileIds.slice(i, i + 500);
    const rows = await sql<{ rowid: number }>`
      select rowid_ as rowid from knowledge_files where id in (${inList(ids)})`.execute(db);
    if (rows.rows.length > 0) {
      await sql`delete from knowledge_paths_trigram where rowid in (${inList(rows.rows.map((r) => r.rowid))})`.execute(
        db,
      );
    }
    await db.deleteFrom('knowledge_item_systems').where('item_type', '=', 'file').where('item_id', 'in', ids).execute();
    await db.deleteFrom('knowledge_edges').where('to_type', '=', 'file').where('to_id', 'in', ids).execute();
    await db.deleteFrom('knowledge_files').where('id', 'in', ids).execute();
  }
}

/**
 * The FTS row of one chunk (rowid = the chunk's `rowid_`). The `systems` column also holds the base's token
 * (`baseToken`), so a search filters to its bases INSIDE the index instead of scoring every project's rows.
 */
export async function writeFtsRow(
  db: KnowledgeDb,
  rowid: number,
  baseId: string,
  columns: {
    readonly path: string;
    readonly symbols: string;
    readonly ident: string;
    readonly heading: string;
    readonly systems: string;
    readonly body: string;
  },
): Promise<void> {
  await sql`insert into knowledge_index_fts (rowid, path, symbols, ident, heading, systems, body)
    values (${rowid}, ${columns.path}, ${columns.symbols}, ${columns.ident}, ${columns.heading},
      ${`${baseToken(baseId)} ${columns.systems}`.trim()}, ${columns.body})`.execute(db);
}

/**
 * The FTS columns of one chunk, built from what its row holds (`symbol_names`, the display and index text, the
 * heading), the file's path and its systems. A fresh write (`writeChunks`) and a rewrite after tagging
 * (`rewriteSystemsColumn`) both build through here, so a rewritten row is the row a fresh write would have made.
 */
export function ftsColumnsOf(
  chunk: {
    readonly symbolNames: string;
    readonly displayText: string;
    readonly indexText: string;
    readonly headingPath: string | null;
  },
  filePath: string,
  systems: readonly string[],
): Parameters<typeof writeFtsRow>[3] {
  return {
    path: pathColumn(filePath),
    symbols: chunk.symbolNames,
    ident: identColumn(chunk.displayText),
    heading: chunk.headingPath ?? '',
    systems: systemsColumn(systems),
    body: chunk.indexText,
  };
}

/**
 * Writes one file (inside the caller's transaction): its row (inserted or updated in place, keeping its id and so its
 * system assignments) and, unless skipped, its analysis. `systems`: the file's system keys for the chunk headers and
 * the FTS `systems` column (empty until the systems lane tags it).
 */
export async function writeFile(
  db: KnowledgeDb,
  facts: FileFacts,
  analysis: Analysis | null,
  systems: readonly string[],
  at: Date,
): Promise<WrittenFile> {
  const before = await db
    .selectFrom('knowledge_files')
    .select('id')
    .where('knowledge_base_id', '=', facts.baseId)
    .where('path', '=', facts.path)
    .executeTakeFirst();
  const fileId = before?.id ?? randomUUID();
  const row = {
    blob_sha: facts.sha,
    language: facts.language,
    kind: facts.kind,
    state: facts.state,
    skip_rule: facts.rule,
    embed_policy: facts.embedPolicy,
    size_bytes: facts.size,
    truncated: facts.truncated ? 1 : 0,
    analyzer: analysis?.analyzer ?? null,
    last_commit: null,
    last_author_day: null,
    indexed_at: at,
  };
  if (before === undefined) {
    await db
      .insertInto('knowledge_files')
      .values({ id: fileId, knowledge_base_id: facts.baseId, org_id: facts.orgId, path: facts.path, ...row })
      .execute();
    const inserted = await sql<{
      rowid: number;
    }>`select rowid_ as rowid from knowledge_files where id = ${fileId}`.execute(db);
    const rowid = inserted.rows[0]?.rowid;
    if (rowid !== undefined) {
      await sql`insert into knowledge_paths_trigram (rowid, path) values (${rowid}, ${facts.path})`.execute(db);
    }
  } else {
    await clearDerived(db, facts.baseId, [fileId]);
    await db.updateTable('knowledge_files').set(row).where('id', '=', fileId).execute();
  }
  if (analysis === null || facts.state === 'skipped') return { fileId, chunks: 0, embeddable: 0, symbols: 0, edges: 0 };

  // Symbols, their trigram names and the file's edges go in multi-row statements (a generated file can hold
  // thousands): one statement a row held the one connection for seconds on AutoHUB's largest files.
  const symbolRows = analysis.symbols.map((symbol) => ({
    id: randomUUID(),
    knowledge_base_id: facts.baseId,
    file_id: fileId,
    name: symbol.name.slice(0, 300),
    qualified_name: symbol.qualifiedName.slice(0, 600),
    kind: symbol.kind,
    signature: symbol.signature?.slice(0, 300) ?? null,
    doc: symbol.doc?.slice(0, 600) ?? null,
    start_line: symbol.startLine,
    end_line: symbol.endLine,
    exported: symbol.exported ? 1 : 0,
    language: facts.language ?? 'text',
  }));
  const symbolIds = symbolRows.map((row) => row.id);
  for (let i = 0; i < symbolRows.length; i += SYMBOL_BATCH) {
    const batch = symbolRows.slice(i, i + SYMBOL_BATCH);
    const inserted = await db.insertInto('knowledge_symbols').values(batch).returning(['rowid_', 'id']).execute();
    const rowidOf = new Map(inserted.map((row) => [row.id, row.rowid_]));
    const names = batch.flatMap((row, j) => {
      const rowid = rowidOf.get(row.id);
      const symbol = analysis.symbols[i + j];
      return rowid === undefined || symbol === undefined ? [] : [sql`(${rowid}, ${symbol.qualifiedName})`];
    });
    if (names.length > 0)
      await sql`insert into knowledge_names_trigram (rowid, name) values ${sql.join(names)}`.execute(db);
  }

  // The same edge twice in a file is one row with its count (the primary key is the edge).
  const edgeRows = new Map<string, KnowledgeTables['knowledge_edges']>();
  let edges = 0;
  for (const edge of analysis.edges) {
    const fromId = edge.from === 'file' ? fileId : symbolIds[edge.from.symbol];
    if (fromId === undefined) continue;
    edges += 1;
    const toId =
      edge.toType === 'symbol' && /^\d+$/.test(edge.toId) ? (symbolIds[Number(edge.toId)] ?? edge.toId) : edge.toId;
    const fromType = edge.from === 'file' ? 'file' : 'symbol';
    const key = `${fromType}|${fromId}|${edge.toType}|${toId}|${edge.kind}`;
    const known = edgeRows.get(key);
    if (known !== undefined) {
      known.count += 1;
      continue;
    }
    edgeRows.set(key, {
      knowledge_base_id: facts.baseId,
      from_type: fromType,
      from_id: fromId,
      to_type: edge.toType,
      to_id: toId,
      kind: edge.kind,
      confidence: edge.confidence,
      resolution: edge.resolution,
      count: 1,
    });
  }
  const edgeList = [...edgeRows.values()];
  for (let i = 0; i < edgeList.length; i += EDGE_BATCH) {
    await db
      .insertInto('knowledge_edges')
      .values(edgeList.slice(i, i + EDGE_BATCH))
      .onConflict((conflict) =>
        conflict
          .columns(['from_type', 'from_id', 'to_type', 'to_id', 'kind'])
          .doUpdateSet((eb) => ({ count: eb('knowledge_edges.count', '+', eb.ref('excluded.count')) })),
      )
      .execute();
  }

  const embeddable = await writeChunks(db, facts, fileId, analysis.chunks, 0, {
    symbolIds,
    systems,
    imports: analysis.imports,
  });
  return { fileId, chunks: analysis.chunks.length, embeddable, symbols: symbolIds.length, edges };
}

/**
 * Writes `chunks` of a file (positions from `firstPosition`) with their FTS rows, inside the caller's transaction:
 * `writeFile` writes a file's first batch, and a huge file's further batches come through here, one short
 * transaction each (./run.ts). `symbolIds`: the ids of the file's symbols, by the analysis' index.
 */
export async function writeChunks(
  db: KnowledgeDb,
  facts: FileFacts,
  fileId: string,
  chunks: Analysis['chunks'],
  firstPosition: number,
  context: {
    readonly symbolIds: readonly string[];
    readonly systems: readonly string[];
    readonly imports: readonly string[];
  },
): Promise<number> {
  let embeddable = 0;
  for (const [offset, chunk] of chunks.entries()) {
    const position = firstPosition + offset;
    const header = chunkHeader({
      path: facts.path,
      language: facts.language,
      kind: facts.kind,
      headingPath: chunk.headingPath,
      imports: context.imports,
    });
    const indexText = indexTextOf(header, chunk.text);
    const isEmbeddable = facts.embedPolicy === 'full';
    if (isEmbeddable) embeddable += 1;
    const symbolNames = chunk.symbolNames.join(' ');
    const inserted = await db
      .insertInto('knowledge_index_chunks')
      .values({
        id: randomUUID(),
        knowledge_base_id: facts.baseId,
        org_id: facts.orgId,
        file_id: fileId,
        document_id: null,
        position,
        start_line: chunk.startLine,
        end_line: chunk.endLine,
        symbol_id: chunk.symbol === null ? null : (context.symbolIds[chunk.symbol] ?? null),
        heading_path: chunk.headingPath,
        symbol_names: symbolNames,
        content_hash: contentHashOf(indexText),
        embeddable: isEmbeddable ? 1 : 0,
        display_text: chunk.text,
        index_text: indexText,
        summary: null,
      })
      .returning('rowid_')
      .executeTakeFirstOrThrow();
    await writeFtsRow(
      db,
      inserted.rowid_,
      facts.baseId,
      ftsColumnsOf(
        { symbolNames, displayText: chunk.text, indexText, headingPath: chunk.headingPath },
        facts.path,
        context.systems,
      ),
    );
  }
  return embeddable;
}

/**
 * Rewrites the FTS `systems` column of a file's chunks (the systems lane, after tagging): the embeddings are never
 * touched. Contentless FTS rows cannot be updated, so each row is deleted and written again from the chunk.
 */
export async function rewriteSystemsColumn(
  db: KnowledgeDb,
  baseId: string,
  fileId: string,
  path: string,
  systems: readonly string[],
): Promise<void> {
  const chunks = await db
    .selectFrom('knowledge_index_chunks')
    .select(['rowid_', 'display_text', 'index_text', 'heading_path', 'symbol_names'])
    .where('file_id', '=', fileId)
    .execute();
  for (const chunk of chunks) {
    await sql`delete from knowledge_index_fts where rowid = ${chunk.rowid_}`.execute(db);
    await writeFtsRow(
      db,
      chunk.rowid_,
      baseId,
      ftsColumnsOf(
        {
          symbolNames: chunk.symbol_names,
          displayText: chunk.display_text,
          indexText: chunk.index_text,
          headingPath: chunk.heading_path,
        },
        path,
        systems,
      ),
    );
  }
}

/** Deletes the FTS and trigram rows of every chunk, symbol and file of a base (before the base row is deleted). */
export async function clearBaseWords(db: KnowledgeDb, baseId: string): Promise<void> {
  await sql`delete from knowledge_index_fts where rowid in
    (select rowid_ from knowledge_index_chunks where knowledge_base_id = ${baseId})`.execute(db);
  await sql`delete from knowledge_names_trigram where rowid in
    (select rowid_ from knowledge_symbols where knowledge_base_id = ${baseId})`.execute(db);
  await sql`delete from knowledge_paths_trigram where rowid in
    (select rowid_ from knowledge_files where knowledge_base_id = ${baseId})`.execute(db);
}
