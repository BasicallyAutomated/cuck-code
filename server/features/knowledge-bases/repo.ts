/** The knowledge bases' tables, their contract views, and the search a chat reply runs (./indexing.ts ranks). */
import type { Kysely } from 'kysely';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { KnowledgeBase, KnowledgeBaseDetails, KnowledgeDocument } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { KnowledgeIndexTables } from './index-tables.ts';
import { REPLY_PASSAGES, type Passage } from './indexing.ts';
import { statusOf } from './index/status.ts';
import { describeBases } from './search/bases.ts';
import { searchIndex } from './search/pipeline.ts';
import { hiddenIndexBases } from './search/readable.ts';

export type KnowledgeTables = {
  knowledge_bases: {
    id: string;
    org_id: string;
    owner_id: string | null;
    name: string;
    description: string;
    created_at: Date;
    updated_at: Date;
  };
  knowledge_documents: {
    id: string;
    knowledge_base_id: string;
    org_id: string;
    attachment_id: string | null;
    name: string;
    mime_type: string;
    size_bytes: string | number;
    status: KnowledgeDocument['status'];
    chunk_count: number | null;
    error: string | null;
    added_at: Date;
  };
  knowledge_chunks: {
    id: string;
    document_id: string;
    knowledge_base_id: string;
    org_id: string;
    position: number;
    text: string;
    /** JSON array of numbers, or null (no embedder when it was indexed). */
    embedding: string | null;
  };
  /** The code projects a base serves (a code session there searches it: ./tool.ts). */
  knowledge_base_projects: {
    knowledge_base_id: string;
    project_id: string;
    org_id: string;
    linked_at: Date;
  };
} & KnowledgeIndexTables;

export type KnowledgeDb = Kysely<CoreTables & KnowledgeTables>;
export const knowledgeDb = (db: Kysely<CoreTables>): KnowledgeDb => db.$extendTables<KnowledgeTables>();

type BaseRow = KnowledgeTables['knowledge_bases'];
type DocumentRow = KnowledgeTables['knowledge_documents'];

export async function baseOr404(db: KnowledgeDb, orgId: string, id: string): Promise<BaseRow> {
  if (!isUuid(id)) throw notFound('The knowledge base');
  const row = await db
    .selectFrom('knowledge_bases')
    .selectAll()
    .where('id', '=', id)
    .where('org_id', '=', orgId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The knowledge base');
  return row;
}

function documentView(row: DocumentRow): KnowledgeDocument {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    status: row.status,
    progress: row.status === 'ready' ? 1 : 0,
    chunkCount: row.chunk_count,
    addedAt: row.added_at.toISOString(),
    error: row.error === null ? null : { code: 'validation', message: row.error, retryable: false, requestId: row.id },
  };
}

type IndexStateRow = Pick<
  KnowledgeTables['knowledge_index_state'],
  'knowledge_base_id' | 'project_id' | 'status' | 'files_indexed' | 'files_pending' | 'files_skipped'
>;

/**
 * A base as the list shows it. A base holding a project index counts its UPLOADED documents only (a transfer's
 * per-file documents, which the first full pass retires, are never counted: they made a capped base read "2,000
 * documents") and its index's own counters, which are what the search reads.
 */
function baseView(row: BaseRow, documents: readonly DocumentRow[], index?: IndexStateRow): KnowledgeBase {
  const project = index !== undefined && index.project_id !== null ? index : null;
  const counted = project === null ? documents : documents.filter((document) => document.attachment_id !== null);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    documentCount: counted.length,
    readyCount: counted.filter((document) => document.status === 'ready').length,
    // Switched off, the index answers nothing: the list shows no count it would not search.
    ...(project === null || !CAPABILITIES.knowledge.codeIndex
      ? {}
      : {
          index: {
            status: project.status,
            filesIndexed: project.files_indexed,
            filesPending: project.files_pending,
            filesSkipped: project.files_skipped,
          },
        }),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * The organisation's bases, newest first. With `principal`, a base holding the index of a project they cannot see is
 * left out (it is that project's source).
 */
export async function listBases(db: KnowledgeDb, orgId: string, principal?: Principal): Promise<KnowledgeBase[]> {
  const all = await db
    .selectFrom('knowledge_bases')
    .selectAll()
    .where('org_id', '=', orgId)
    .orderBy('updated_at', 'desc')
    .execute();
  const hidden =
    principal === undefined
      ? new Set<string>()
      : await hiddenIndexBases(
          db,
          principal,
          orgId,
          all.map((base) => base.id),
        );
  const bases = all.filter((base) => !hidden.has(base.id));
  const documents =
    bases.length === 0
      ? []
      : await db
          .selectFrom('knowledge_documents')
          .selectAll()
          .where(
            'knowledge_base_id',
            'in',
            bases.map((base) => base.id),
          )
          .execute();
  const states =
    bases.length === 0
      ? []
      : await db
          .selectFrom('knowledge_index_state')
          .select(['knowledge_base_id', 'project_id', 'status', 'files_indexed', 'files_pending', 'files_skipped'])
          .where(
            'knowledge_base_id',
            'in',
            bases.map((base) => base.id),
          )
          .execute();
  const stateOf = new Map(states.map((state) => [state.knowledge_base_id, state]));
  return bases.map((base) =>
    baseView(
      base,
      documents.filter((document) => document.knowledge_base_id === base.id),
      stateOf.get(base.id),
    ),
  );
}

/**
 * A base with its documents. A base holding a project index lists only its UPLOADED documents (a transfer's per-file
 * documents are counted in `codeIndex` instead of listed: AutoHUB's would be ~18k rows) and adds `codeIndex`.
 */
export async function detailsOf(db: KnowledgeDb, base: BaseRow): Promise<KnowledgeBaseDetails> {
  const state = await db
    .selectFrom('knowledge_index_state')
    .select(['knowledge_base_id', 'project_id', 'status', 'files_indexed', 'files_pending', 'files_skipped'])
    .where('knowledge_base_id', '=', base.id)
    .executeTakeFirst();
  const projectId = state?.project_id ?? null;
  let query = db.selectFrom('knowledge_documents').selectAll().where('knowledge_base_id', '=', base.id);
  if (projectId !== null) query = query.where('attachment_id', 'is not', null);
  const documents = await query.orderBy('added_at').execute();
  const details = { ...baseView(base, documents, state), documents: documents.map(documentView) };
  if (projectId === null) return details;
  return { ...details, codeIndex: await statusOf(db, base.id, projectId, { ai: null, stale: false }) };
}

/**
 * The passages of `baseIds` (this organisation's only) that best answer `query`, best first, at most `limit`: the
 * project index's search (./search/pipeline.ts) without reranking, as the old passage shape (the chat's knowledge
 * section and the old tool input read it). `queryVector`: the query embedded, WITH its model: only vectors of that
 * model are compared (never by dimensions alone).
 */
export async function searchBases(
  db: KnowledgeDb,
  orgId: string,
  baseIds: readonly string[],
  query: string,
  queryVector: { readonly values: readonly number[]; readonly model: string } | null,
  limit = REPLY_PASSAGES,
): Promise<Passage[]> {
  if (query.trim() === '') return [];
  const bases = await describeBases(db, orgId, baseIds);
  if (bases.length === 0) return [];
  const result = await searchIndex(db, bases, {
    query,
    limit,
    vector: queryVector,
    rerankStage: null,
    rerank: false,
  });
  return result.hits.map((hit) => ({
    id: hit.chunkId,
    documentName: hit.path ?? hit.document ?? hit.base,
    text: hit.snippet,
    embedding: null,
  }));
}

/** Links `baseId` (this organisation's) to the code project `projectId`; linking twice changes nothing. */
export async function linkProject(
  db: KnowledgeDb,
  orgId: string,
  baseId: string,
  projectId: string,
  at: Date,
): Promise<void> {
  const base = await baseOr404(db, orgId, baseId);
  if (!isUuid(projectId)) throw notFound('The project');
  await db
    .insertInto('knowledge_base_projects')
    .values({ knowledge_base_id: base.id, project_id: projectId, org_id: orgId, linked_at: at })
    .onConflict((conflict) => conflict.columns(['knowledge_base_id', 'project_id']).doNothing())
    .execute();
}

export async function unlinkProject(db: KnowledgeDb, orgId: string, baseId: string, projectId: string): Promise<void> {
  if (!isUuid(baseId) || !isUuid(projectId)) return;
  await db
    .deleteFrom('knowledge_base_projects')
    .where('knowledge_base_id', '=', baseId)
    .where('project_id', '=', projectId)
    .where('org_id', '=', orgId)
    .execute();
}

/** The bases (this organisation's only) linked to the code project `projectId`, by name. */
export async function basesLinkedTo(
  db: KnowledgeDb,
  orgId: string,
  projectId: string,
): Promise<{ readonly id: string; readonly name: string }[]> {
  if (!isUuid(projectId)) return [];
  return db
    .selectFrom('knowledge_base_projects as l')
    .innerJoin('knowledge_bases as b', 'b.id', 'l.knowledge_base_id')
    .select(['b.id', 'b.name'])
    .where('l.project_id', '=', projectId)
    .where('l.org_id', '=', orgId)
    .where('b.org_id', '=', orgId)
    .orderBy('b.name')
    .execute();
}
