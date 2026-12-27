/**
 * Uploaded documents in the project index's tables (docs/architecture/knowledge-index.md › Legacy content): a
 * document a person adds in Lab › Knowledge is cut by the same analyzers as a project file, its chunks get FTS rows,
 * and its vectors are stored by content hash, so uploads and project files answer through one search.
 *
 * `migrateLegacy` moves what came before, once and idempotently: an uploaded document's old passages
 * (`knowledge_chunks`, vectors as JSON) are copied with each vector converted to a Float32 blob — never re-embedded —
 * and a transferred code base's per-file documents are deleted once its project index has finished a first pass
 * (`claude_transfer_knowledge_files` is no longer written).
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { yieldToEventLoop } from '../../../core/jobs/yield.ts';
import type { AppServices } from '../../../core/module.ts';
import { knowledgeDb, type KnowledgeDb } from '../repo.ts';
import { encodeVector } from '../search/vectors.ts';
import { analyzerFor } from './analyzers.ts';
import { contentHashOf, identColumn, indexTextOf } from './header.ts';
import { kindOf, languageOf } from './classify.ts';
import { writeFtsRow } from './write.ts';

/** A model id for vectors whose model was never recorded (the old `knowledge_chunks.embedding`). */
export const LEGACY_MODEL_PREFIX = 'legacy';

export interface DocumentChunkInput {
  readonly text: string;
  readonly indexText: string;
  readonly startLine: number | null;
  readonly endLine: number | null;
  readonly headingPath: string | null;
}

/** The chunks of an uploaded document's text, with the document's name as the header. */
export async function documentChunks(name: string, text: string): Promise<DocumentChunkInput[]> {
  const kind = kindOf(name);
  const analysis = await analyzerFor({ path: name, language: languageOf(name), kind }).analyze({
    path: name,
    language: languageOf(name),
    kind,
    text,
  });
  return analysis.chunks.map((chunk) => ({
    text: chunk.text,
    indexText: indexTextOf(
      `document: ${name}${chunk.headingPath === null ? '' : `\nscope: ${chunk.headingPath}`}`,
      chunk.text,
    ),
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    headingPath: chunk.headingPath,
  }));
}

/** Writes a document's chunks, FTS rows and (when given) vectors, inside the caller's transaction. */
export async function writeDocumentChunks(
  db: KnowledgeDb,
  ids: { readonly baseId: string; readonly orgId: string; readonly documentId: string; readonly name: string },
  chunks: readonly DocumentChunkInput[],
  vectors: { readonly model: string; readonly values: readonly (readonly number[] | null)[] } | null,
  at: Date,
): Promise<void> {
  for (const [position, chunk] of chunks.entries()) {
    const contentHash = contentHashOf(chunk.indexText);
    const inserted = await db
      .insertInto('knowledge_index_chunks')
      .values({
        id: randomUUID(),
        knowledge_base_id: ids.baseId,
        org_id: ids.orgId,
        file_id: null,
        document_id: ids.documentId,
        position,
        start_line: chunk.startLine,
        end_line: chunk.endLine,
        symbol_id: null,
        heading_path: chunk.headingPath,
        content_hash: contentHash,
        embeddable: 1,
        display_text: chunk.text,
        index_text: chunk.indexText,
        summary: null,
      })
      .returning('rowid_')
      .executeTakeFirstOrThrow();
    await writeFtsRow(db, inserted.rowid_, ids.baseId, {
      path: ids.name,
      symbols: '',
      ident: identColumn(chunk.text),
      heading: chunk.headingPath ?? '',
      systems: '',
      body: chunk.indexText,
    });
    const vector = vectors?.values[position] ?? null;
    if (vectors !== null && vector !== null && vector.length > 0) {
      const { vec, bits } = encodeVector(vector);
      await db
        .insertInto('knowledge_embeddings')
        .values({ content_hash: contentHash, model: vectors.model, dims: vector.length, vec, bits, created_at: at })
        .onConflict((conflict) => conflict.columns(['content_hash', 'model', 'dims']).doNothing())
        .execute();
    }
  }
}

/** Deletes a document's FTS rows (its chunk rows go with the document by cascade). */
export async function clearDocumentWords(db: KnowledgeDb, documentId: string): Promise<void> {
  await sql`delete from knowledge_index_fts where rowid in
    (select rowid_ from knowledge_index_chunks where document_id = ${documentId})`.execute(db);
}

/**
 * Copies uploaded documents' old passages into the index (vectors converted, never re-embedded) and removes a
 * transferred code base's old per-file documents once its project index finished a pass. Idempotent: a document
 * already in the index is left alone. `model`: the id recorded for the old vectors (the embedder that made them is
 * not recorded; the current one's id when its dimensions match, else `legacy`).
 */
export async function migrateLegacy(
  services: AppServices,
  model: { readonly id: string; readonly dims: number } | null,
): Promise<{
  readonly documents: number;
  readonly chunks: number;
  readonly vectors: number;
  readonly retired: number;
}> {
  const db = knowledgeDb(services.db);
  const transferred = await transferredDocumentIds(services);
  const pending = await sql<{ id: string; knowledge_base_id: string; org_id: string; name: string }>`
    select d.id, d.knowledge_base_id, d.org_id, d.name from knowledge_documents d
    where d.status = 'ready'
      and exists (select 1 from knowledge_chunks c where c.document_id = d.id)
      and not exists (select 1 from knowledge_index_chunks i where i.document_id = d.id)`.execute(db);
  let documents = 0;
  let chunks = 0;
  let vectors = 0;
  for (const document of pending.rows) {
    if (transferred.has(document.id)) continue; // a transferred file: its project index replaces it
    if (documents > 0) await yieldToEventLoop();
    const rows = await db
      .selectFrom('knowledge_chunks')
      .select(['text', 'embedding'])
      .where('document_id', '=', document.id)
      .orderBy('position')
      .execute();
    const values = rows.map((row) => (row.embedding === null ? null : (JSON.parse(row.embedding) as number[])));
    const dims = values.find((value) => value !== null)?.length ?? 0;
    const modelId = model !== null && model.dims === dims ? model.id : `${LEGACY_MODEL_PREFIX}:${String(dims)}`;
    await services.db.transaction().execute((tx) =>
      writeDocumentChunks(
        knowledgeDb(tx),
        { baseId: document.knowledge_base_id, orgId: document.org_id, documentId: document.id, name: document.name },
        // The old vectors embedded the passage text alone, so the index text stays the passage (its hash keys them).
        rows.map((row) => ({ text: row.text, indexText: row.text, startLine: null, endLine: null, headingPath: null })),
        dims > 0 ? { model: modelId, values } : null,
        services.now(),
      ),
    );
    await ensureUploadsState(services, db, document.knowledge_base_id, document.org_id);
    if (dims > 0) {
      await db
        .updateTable('knowledge_index_state')
        .set((eb) => ({ embed_model: modelId, embed_dims: dims, index_version: eb('index_version', '+', 1) }))
        .where('knowledge_base_id', '=', document.knowledge_base_id)
        .where('project_id', 'is', null)
        .execute();
    }
    documents += 1;
    chunks += rows.length;
    vectors += values.filter((value) => value !== null).length;
  }
  const retired = await retireTransferredDocuments(services);
  return { documents, chunks, vectors, retired };
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type TransferFilesTables = {
  claude_transfer_knowledge_files: { project_id: string; path: string; content_sha: string; document_id: string };
};

async function transferredDocumentIds(services: AppServices): Promise<Set<string>> {
  try {
    const rows = await services.db
      .$extendTables<TransferFilesTables>()
      .selectFrom('claude_transfer_knowledge_files')
      .select('document_id')
      .execute();
    return new Set(rows.map((row) => row.document_id));
  } catch {
    return new Set();
  }
}

/** Transferred documents deleted per transaction (each cascades to its passages, by migration 0004's index). */
export const RETIRE_BATCH = 100;

/**
 * Deletes the transfer's per-file documents of every project (or of `projectId` only) whose index finished a pass:
 * at each start, and the moment a project's pass finishes (./jobs.ts). RETIRE_BATCH documents a transaction, with a
 * turn of the event loop between them: apphost holds 9,600 such documents over 71,000 passages.
 */
export async function retireTransferredDocuments(services: AppServices, projectId?: string): Promise<number> {
  let rows: { project_id: string; document_id: string }[];
  try {
    let query = services.db
      .$extendTables<TransferFilesTables>()
      .selectFrom('claude_transfer_knowledge_files')
      .select(['project_id', 'document_id']);
    if (projectId !== undefined) query = query.where('project_id', '=', projectId);
    rows = await query.execute();
  } catch {
    return 0;
  }
  if (rows.length === 0) return 0;
  const done = new Set(
    (
      await knowledgeDb(services.db)
        .selectFrom('knowledge_index_state')
        .select('project_id')
        .where('finished_at', 'is not', null)
        .execute()
    ).map((row) => row.project_id),
  );
  const retiring = rows.filter((row) => done.has(row.project_id));
  for (let i = 0; i < retiring.length; i += RETIRE_BATCH) {
    if (i > 0) await yieldToEventLoop();
    const slice = retiring.slice(i, i + RETIRE_BATCH);
    await services.db.transaction().execute(async (tx) => {
      await knowledgeDb(tx)
        .deleteFrom('knowledge_documents')
        .where(
          'id',
          'in',
          slice.map((row) => row.document_id),
        )
        .execute();
      await tx
        .$extendTables<TransferFilesTables>()
        .deleteFrom('claude_transfer_knowledge_files')
        .where(
          'document_id',
          'in',
          slice.map((row) => row.document_id),
        )
        .execute();
    });
  }
  return retiring.length;
}

/** An uploads-only base's state row (so its vectors are versioned for the resident index), made once. */
export async function ensureUploadsState(
  services: AppServices,
  db: KnowledgeDb,
  baseId: string,
  orgId: string,
): Promise<void> {
  const now = services.now();
  await db
    .insertInto('knowledge_index_state')
    .values({
      knowledge_base_id: baseId,
      org_id: orgId,
      project_id: null,
      root_kind: 'uploads',
      status: 'idle',
      index_version: 0,
      head_commit: null,
      dirty_hash: null,
      files_total: 0,
      files_indexed: 0,
      files_pending: 0,
      files_skipped: 0,
      chunks_total: 0,
      chunks_embeddable: 0,
      chunks_embedded: 0,
      symbols_total: 0,
      edges_total: 0,
      embed_model: null,
      embed_dims: null,
      vectors_off_reason: null,
      embed_estimate_usd: null,
      embed_approved_usd: null,
      embed_estimate_tokens: null,
      embed_approved_tokens: null,
      skipped_json: '{}',
      last_error: null,
      started_at: null,
      finished_at: now,
      updated_at: now,
    })
    .onConflict((conflict) => conflict.column('knowledge_base_id').doNothing())
    .execute();
}
