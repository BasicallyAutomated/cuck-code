/**
 * Knowledge bases (Lab › Knowledge; the composer's Knowledge bases menu; src/api/contract/agents.ts): a person makes
 * one, adds documents from their uploads, and turns it on in a chat; the reply then reads the passages that best
 * answer the latest message (../chat/context.ts). A document is indexed when it is added: its text is split into
 * passages (./indexing.ts), embedded when an embedder is configured (../memory/engine.ts `embedderFromEnv`), and the
 * upload itself is no longer needed. Only text documents are indexed; anything else is `failed`, saying why.
 *
 *   listKnowledgeBases, getKnowledgeBase, createKnowledgeBase, deleteKnowledgeBase
 *   addKnowledgeDocument (an upload's attachment id), removeKnowledgeDocument
 *
 * A code session searches the bases linked to its project (`knowledge_base_projects`, ./repo.ts `linkProject`) with
 * the read-only `search_knowledge_bases` tool (./tool.ts, wired in ../sessions/service.ts while this module runs).
 *
 * The project index (docs/architecture/knowledge-index.md): every code project's tracked files, indexed by the jobs in
 * ./index/jobs.ts (a re-index of every project is queued at each start), searched through ./search/pipeline.ts.
 *   getKnowledgeIndex, reindexKnowledge, approveKnowledgeEmbedding, searchKnowledgeIndex
 * Uploaded documents are written into the same tables (./index/documents.ts), so one search answers both.
 *
 * Removing it: delete this folder and its line in server/features/index.ts; chats then list no knowledge base.
 */
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  addUploadRequestSchema,
  deletedRecordSchema,
  knowledgeBaseDetailsSchema,
  knowledgeBaseInputSchema,
  knowledgeBaseListSchema,
} from '../../../src/api/worker/http/agents.ts';
import {
  approveKnowledgeEmbeddingRequestSchema,
  knowledgeIndexSearchRequestSchema,
  knowledgeIndexSearchResultSchema,
  knowledgeIndexStatusSchema,
  reindexKnowledgeRequestSchema,
} from '../../../src/api/worker/http/knowledge-index.ts';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { notFound, validation } from '../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { uploadsDb } from '../uploads/repo.ts';
import { knowledgeAI } from './ai.ts';
import { clearDocumentWords, documentChunks, writeDocumentChunks } from './index/documents.ts';
import { releaseProjectBase } from './index/base.ts';
import { noteEmbedder } from './index/embed.ts';
import { knowledgeJobs, queueEmbed, REINDEX_ALL_JOB } from './index/jobs.ts';
import { refreshCounters } from './index/status.ts';
import { clearBaseWords } from './index/write.ts';
import { embedAll, isTextDocument, MAX_TEXT_BYTES, textOf } from './indexing.ts';
import { baseOr404, detailsOf, knowledgeDb, listBases } from './repo.ts';
import { hiddenIndexBases } from './search/readable.ts';
import { forgetResident } from './search/resident.ts';
import { TAG_SYSTEMS_JOB, tagSystemsJob, type TagSystemsPayload } from './systems-hook.ts';
import { approveEmbedding, ensureUploadsState, projectIndexStatus, reindexProject, searchProject } from './service.ts';

const orgOf = (ctx: HandlerContext): { readonly orgId: string; readonly userId: string } => {
  const principal = signedIn(ctx);
  const orgId = principal.org?.id;
  if (orgId === undefined) throw validation('Pick an organisation first.');
  return { orgId, userId: principal.userId };
};

/** The first MAX_TEXT_BYTES of a stored object (the rest is never read). */
async function headOf(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_TEXT_BYTES) break;
  }
  stream.destroy();
  return new Uint8Array(Buffer.concat(chunks).subarray(0, MAX_TEXT_BYTES));
}

/** A document read, split and embedded, ready to be written (or the reason it cannot be indexed). */
type PreparedDocument =
  | { readonly failed: string }
  | {
      readonly failed: null;
      readonly chunks: Awaited<ReturnType<typeof documentChunks>>;
      readonly vectors: {
        readonly model: string;
        readonly dimensions: number;
        readonly values: readonly (readonly number[])[];
      } | null;
    };

/**
 * Reads, splits and embeds one document: the slow part (storage, the embedder over the network), done BEFORE the
 * request writes anything, so its write transaction never waits on it (2026-11-25: one action hung the engine).
 */
async function prepareDocument(
  services: AppServices,
  ctx: HandlerContext,
  ids: { readonly orgId: string; readonly baseId: string },
  storageKey: string,
  kind: { readonly mimeType: string; readonly name: string },
): Promise<PreparedDocument> {
  const db = knowledgeDb(ctx.db);
  if (!isTextDocument(kind.mimeType, kind.name)) {
    return { failed: 'Only text documents can be indexed (plain text, Markdown, CSV, JSON, YAML, XML, HTML, code).' };
  }
  const text = textOf(await headOf(await services.storage.get(storageKey)));
  if (text === null) return { failed: 'The document is not readable as text.' };
  const chunks = await documentChunks(kind.name, text);
  if (chunks.length === 0) return { failed: 'The document has no text.' };
  // A project's index base answers to its project: its blocks decide where the document's text may go.
  const owner = await db
    .selectFrom('knowledge_index_state')
    .select('project_id')
    .where('knowledge_base_id', '=', ids.baseId)
    .executeTakeFirst();
  const ai = await knowledgeAI(services, {
    orgId: ids.orgId,
    projectId: owner?.project_id ?? null,
    userId: null,
    db: ctx.db,
  });
  const values = await embedAll(
    ai.embedder,
    chunks.map((chunk) => chunk.indexText),
    ai.embedBatchSize,
  );
  return {
    failed: null,
    chunks,
    vectors:
      values === null || ai.embedder === null
        ? null
        : { model: ai.embedder.model, dimensions: ai.embedder.dimensions, values },
  };
}

/** Writes a prepared document: its passages (and their vectors) stored, its status `ready`, or `failed` with why. */
async function writeDocument(
  services: AppServices,
  ctx: HandlerContext,
  ids: { readonly orgId: string; readonly baseId: string; readonly documentId: string },
  name: string,
  prepared: PreparedDocument,
): Promise<void> {
  const db = knowledgeDb(ctx.db);
  if (prepared.failed !== null) {
    await db
      .updateTable('knowledge_documents')
      .set({ status: 'failed', error: prepared.failed, chunk_count: null })
      .where('id', '=', ids.documentId)
      .execute();
    return;
  }
  const { chunks, vectors } = prepared;
  // `db` is the request's transaction: no nested transaction (the one writer is the request's).
  await ensureUploadsState(services, db, ids.baseId, ids.orgId);
  await writeDocumentChunks(
    db,
    { baseId: ids.baseId, orgId: ids.orgId, documentId: ids.documentId, name },
    chunks,
    vectors === null ? null : { model: vectors.model, values: vectors.values },
    services.now(),
  );
  // a new embedder's vectors: the base is re-embedded, and searched by words meanwhile (./index/embed.ts)
  if (vectors !== null) {
    const { reembedding } = await noteEmbedder(db, ids.baseId, vectors.model, vectors.dimensions, services.now());
    // the base's other documents still have only the old embedder's vectors: an embedding pass makes the rest
    if (reembedding) await queueEmbed(services, ids.baseId, undefined, ctx.db);
  }
  await db
    .updateTable('knowledge_index_state')
    .set((eb) => ({ index_version: eb('index_version', '+', 1), updated_at: services.now() }))
    .where('knowledge_base_id', '=', ids.baseId)
    .execute();
  // the version bump above is enough: the resident index reloads itself (./search/resident.ts)
  await refreshCounters(db, ids.baseId, services.now());
  await db
    .updateTable('knowledge_documents')
    .set({ status: 'ready', chunk_count: chunks.length, error: null })
    .where('id', '=', ids.documentId)
    .execute();
}

/** The boot step: every project's index is queued (changed files only; a no-op when nothing moved). */
async function queueReindexAll(services: AppServices): Promise<void> {
  if (!CAPABILITIES.knowledge.codeIndex) return;
  try {
    await enqueue(services.db, REINDEX_ALL_JOB, {}, { dedupeKey: 'reindex-all', maxAttempts: 3 });
  } catch (error) {
    services.log.warn({ err: error }, 'knowledge index: the re-index of every project could not be queued');
  }
}

export const knowledgeBasesModule = defineModule({
  id: 'knowledge-bases',
  migrations: new URL('./migrations/', import.meta.url),
  afterMigrate: queueReindexAll,
  hooks: {
    async releaseProject(projectId, services) {
      await releaseProjectBase(services, projectId);
      return null;
    },
  },
  jobs: (services) => ({
    ...knowledgeJobs(services),
    [TAG_SYSTEMS_JOB]: async (payload: unknown) => {
      if (!CAPABILITIES.knowledge.codeIndex || !CAPABILITIES.knowledge.systems) return;
      await tagSystemsJob(services, payload as TagSystemsPayload);
    },
  }),
  routes(routes, services) {
    routes.add('getKnowledgeIndex', { response: knowledgeIndexStatusSchema, db: 'system' }, ({ path, ctx }) =>
      projectIndexStatus(services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'reindexKnowledge',
      { body: reindexKnowledgeRequestSchema, response: knowledgeIndexStatusSchema, db: 'system' },
      ({ path, body, ctx }) => reindexProject(services, signedIn(ctx), path.projectId, body.mode),
    );
    routes.add(
      'approveKnowledgeEmbedding',
      { body: approveKnowledgeEmbeddingRequestSchema, response: knowledgeIndexStatusSchema, db: 'system' },
      ({ path, body, ctx }) => approveEmbedding(services, signedIn(ctx), path.projectId, body),
    );
    routes.add(
      'searchKnowledgeIndex',
      {
        body: knowledgeIndexSearchRequestSchema,
        response: knowledgeIndexSearchResultSchema,
        // the system handle: the search embeds and reranks over the network, never holding the one connection
        db: 'system',
        rateLimit: { bucket: 'knowledge.search', limit: 240, windowSeconds: 60 },
      },
      ({ path, body, ctx }) => searchProject(services, signedIn(ctx), path.projectId, body),
    );

    routes.add('listKnowledgeBases', { response: knowledgeBaseListSchema }, async ({ ctx }) => ({
      knowledgeBases: await listBases(knowledgeDb(ctx.db), orgOf(ctx).orgId, signedIn(ctx)),
    }));

    routes.add('getKnowledgeBase', { response: knowledgeBaseDetailsSchema }, async ({ path, ctx }) => {
      const db = knowledgeDb(ctx.db);
      const { orgId } = orgOf(ctx);
      const base = await baseOr404(db, orgId, path.knowledgeBaseId);
      // a project's index base answers to its project: one the person cannot see is not found
      if ((await hiddenIndexBases(ctx.db, signedIn(ctx), orgId, [base.id])).has(base.id)) {
        throw notFound('The knowledge base');
      }
      return detailsOf(db, base);
    });

    routes.add(
      'createKnowledgeBase',
      { body: knowledgeBaseInputSchema, response: knowledgeBaseDetailsSchema },
      async ({ body, ctx }) => {
        const { orgId, userId } = orgOf(ctx);
        const name = body.name.trim();
        if (name === '' || name.length > 120) throw validation('A name is 1 to 120 characters.');
        if (body.description.length > 2000) throw validation('A description is at most 2000 characters.');
        const now = services.now();
        const row = {
          id: randomUUID(),
          org_id: orgId,
          owner_id: userId,
          name,
          description: body.description.trim(),
          created_at: now,
          updated_at: now,
        };
        const db = knowledgeDb(ctx.db);
        await db.insertInto('knowledge_bases').values(row).execute();
        return detailsOf(db, row);
      },
    );

    routes.add('deleteKnowledgeBase', { response: deletedRecordSchema }, async ({ path, ctx }) => {
      const db = knowledgeDb(ctx.db);
      const base = await baseOr404(db, orgOf(ctx).orgId, path.knowledgeBaseId);
      await clearBaseWords(db, base.id);
      await db.deleteFrom('knowledge_bases').where('id', '=', base.id).execute();
      forgetResident(base.id);
      return { id: base.id };
    });

    routes.add(
      'addKnowledgeDocument',
      { body: addUploadRequestSchema, response: knowledgeBaseDetailsSchema },
      async ({ path, body, ctx }) => {
        const { orgId } = orgOf(ctx);
        const db = knowledgeDb(ctx.db);
        const base = await baseOr404(db, orgId, path.knowledgeBaseId);
        if (!isUuid(body.attachmentId)) throw notFound('The upload');
        const upload = await uploadsDb(ctx.db)
          .selectFrom('attachments')
          .select(['id', 'name', 'mime_type', 'size_bytes', 'storage_key'])
          .where('id', '=', body.attachmentId)
          .where('org_id', '=', orgId)
          .where('status', '=', 'complete')
          .executeTakeFirst();
        if (upload === undefined) throw notFound('The upload');
        // Read, split and embed first: nothing is written yet, so no write transaction waits on the embedder.
        const prepared = await prepareDocument(services, ctx, { orgId, baseId: base.id }, upload.storage_key, {
          mimeType: upload.mime_type,
          name: upload.name,
        });
        const now = services.now();
        const documentId = randomUUID();
        await db
          .insertInto('knowledge_documents')
          .values({
            id: documentId,
            knowledge_base_id: base.id,
            org_id: orgId,
            attachment_id: upload.id,
            name: upload.name,
            mime_type: upload.mime_type,
            size_bytes: upload.size_bytes,
            status: 'indexing',
            chunk_count: null,
            error: null,
            added_at: now,
          })
          .execute();
        await writeDocument(services, ctx, { orgId, baseId: base.id, documentId }, upload.name, prepared);
        await db.updateTable('knowledge_bases').set({ updated_at: now }).where('id', '=', base.id).execute();
        return detailsOf(db, { ...base, updated_at: now });
      },
    );

    routes.add('removeKnowledgeDocument', { response: knowledgeBaseDetailsSchema }, async ({ path, ctx }) => {
      const db = knowledgeDb(ctx.db);
      const base = await baseOr404(db, orgOf(ctx).orgId, path.knowledgeBaseId);
      const own = isUuid(path.documentId)
        ? await db
            .selectFrom('knowledge_documents')
            .select('id')
            .where('id', '=', path.documentId)
            .where('knowledge_base_id', '=', base.id)
            .executeTakeFirst()
        : undefined;
      if (own !== undefined) await clearDocumentWords(db, own.id);
      forgetResident(base.id);
      const removed = await db
        .deleteFrom('knowledge_documents')
        .where('id', '=', isUuid(path.documentId) ? path.documentId : '')
        .where('knowledge_base_id', '=', base.id)
        .executeTakeFirst();
      if (Number(removed.numDeletedRows) === 0) throw notFound('The document');
      const now = services.now();
      await db
        .updateTable('knowledge_index_state')
        .set((eb) => ({ index_version: eb('index_version', '+', 1), updated_at: now }))
        .where('knowledge_base_id', '=', base.id)
        .execute();
      await refreshCounters(db, base.id, now);
      await db.updateTable('knowledge_bases').set({ updated_at: now }).where('id', '=', base.id).execute();
      return detailsOf(db, { ...base, updated_at: now });
    });
  },
});
