/** A project's index and systems over HTTP (contract: src/api/contract/knowledge-index.ts): answers and request bodies. */
import * as z from 'zod';
import {
  ASSIGNMENT_SOURCES,
  KNOWLEDGE_FILE_KINDS,
  KNOWLEDGE_INDEX_STATES,
  KNOWLEDGE_SEARCH_KINDS,
  KNOWLEDGE_SEARCH_MAX_LIMIT,
  KNOWLEDGE_SEARCH_MAX_SCOPES,
  KNOWLEDGE_SKIP_RULES,
  KNOWLEDGE_SYSTEM_KINDS,
  KNOWLEDGE_SYSTEM_STATUSES,
  KNOWLEDGE_VECTORS_STATES,
  SYMBOL_KINDS,
  SYSTEM_ROLES,
  SYSTEM_RULE_KINDS,
  SYSTEM_SOURCES,
  type knowledgeIndexApi,
} from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const relPath = z.string().min(1).max(1000);
const text = (max: number) => z.string().max(max);
const usd = z.number().min(0).max(1_000_000);

export const knowledgeIndexStatusSchema = z
  .object({
    projectId: id,
    knowledgeBaseId: id,
    status: z.enum(KNOWLEDGE_INDEX_STATES),
    offReason: text(500).nullable(),
    headCommit: z.string().max(80).nullable(),
    indexedAt: timestamp.nullable(),
    stale: z.boolean(),
    files: z.object({ total: count, indexed: count, pending: count, lexicalOnly: count, skipped: count }).readonly(),
    skipped: z.partialRecord(z.enum(KNOWLEDGE_SKIP_RULES), count).readonly(),
    truncatedPaths: z.array(relPath).readonly(),
    chunks: z.object({ total: count, embeddable: count, embedded: count }).readonly(),
    vectors: z
      .object({
        state: z.enum(KNOWLEDGE_VECTORS_STATES),
        model: text(300).nullable(),
        note: text(500).nullable(),
        estimateUsd: usd.nullable(),
      })
      .readonly(),
    symbols: z.object({ total: count, fallback: count, edges: count }).readonly(),
    systems: z.object({ confirmed: count, suggested: count, untaggedFiles: count }).readonly(),
    reranker: z.object({ id: text(300).nullable(), note: text(500).nullable() }).readonly(),
    lastError: text(2000).nullable(),
  })
  .readonly();

const systemKey = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9:.-]*$/);

export const knowledgeSystemRuleSchema = z
  .object({
    id,
    kind: z.enum(SYSTEM_RULE_KINDS),
    pattern: z.string().min(1).max(500),
    role: z.enum(SYSTEM_ROLES),
    source: z.enum(['detected', 'person']),
  })
  .readonly();

export const knowledgeSystemSchema = z
  .object({
    id,
    key: systemKey,
    name: z.string().min(1).max(200),
    description: text(2000),
    kind: z.enum(KNOWLEDGE_SYSTEM_KINDS),
    parentId: id.nullable(),
    areaId: id.nullable(),
    status: z.enum(KNOWLEDGE_SYSTEM_STATUSES),
    source: z.enum(SYSTEM_SOURCES),
    aliases: z.array(z.string().min(1).max(120)).readonly(),
    rules: z.array(knowledgeSystemRuleSchema).readonly(),
    counts: z.object({ files: count, symbols: count, chunks: count }).readonly(),
  })
  .readonly();

export const knowledgeSystemListSchema = z
  .object({ projectId: id, systems: z.array(knowledgeSystemSchema).readonly(), canManage: z.boolean() })
  .readonly();

export const knowledgeSystemInputSchema = z
  .object({
    key: systemKey,
    name: z.string().trim().min(1).max(200),
    description: text(2000),
    kind: z.enum(KNOWLEDGE_SYSTEM_KINDS),
    parentId: id.nullable(),
    aliases: z.array(z.string().trim().min(1).max(120)).max(50),
    rules: z
      .array(
        z
          .object({ kind: z.enum(SYSTEM_RULE_KINDS), pattern: z.string().min(1).max(500), role: z.enum(SYSTEM_ROLES) })
          .strict(),
      )
      .max(100),
  })
  .strict();

export const knowledgeItemSystemsSchema = z
  .object({
    path: relPath,
    systems: z
      .array(
        z
          .object({
            key: systemKey,
            role: z.enum(SYSTEM_ROLES),
            source: z.enum(ASSIGNMENT_SOURCES),
            confidence: z.number().min(0).max(1),
            evidence: text(500).nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const setKnowledgeItemSystemsRequestSchema = z
  .object({
    path: relPath,
    add: z.array(systemKey).max(KNOWLEDGE_SEARCH_MAX_SCOPES),
    remove: z.array(systemKey).max(KNOWLEDGE_SEARCH_MAX_SCOPES),
  })
  .strict();

export const knowledgeItemSystemsQuerySchema = z.object({ path: relPath }).strict();

export const setKnowledgeSystemStatusRequestSchema = z.object({ status: z.enum(KNOWLEDGE_SYSTEM_STATUSES) }).strict();

export const mergeKnowledgeSystemsRequestSchema = z.object({ into: id, from: z.array(id).min(1).max(50) }).strict();

export const detectKnowledgeSystemsResultSchema = z
  .object({ added: count, systems: z.array(knowledgeSystemSchema).readonly() })
  .readonly();

export const reindexKnowledgeRequestSchema = z.object({ mode: z.enum(['changed', 'full']) }).strict();

export const approveKnowledgeEmbeddingRequestSchema = z.object({ estimateUsd: usd }).strict();

/** The search input (the agent tool's and the panel's), shared by the route and the tool. */
export const knowledgeIndexSearchRequestSchema = z
  .object({
    query: z.string().trim().min(1).max(400),
    limit: z.number().int().min(1).max(KNOWLEDGE_SEARCH_MAX_LIMIT).exactOptional(),
    systems: z.array(z.string().trim().min(1).max(120)).max(KNOWLEDGE_SEARCH_MAX_SCOPES).exactOptional(),
    match: z.enum(['any', 'all']).exactOptional(),
    kinds: z.array(z.enum(KNOWLEDGE_SEARCH_KINDS)).max(KNOWLEDGE_SEARCH_KINDS.length).exactOptional(),
    paths: z.array(z.string().trim().min(1).max(500)).max(KNOWLEDGE_SEARCH_MAX_SCOPES).exactOptional(),
    scope: z.enum(['project', 'focus']).exactOptional(),
    rerank: z.boolean().exactOptional(),
    minConfidence: z.number().min(0).max(1).exactOptional(),
  })
  .strict();

export const knowledgeIndexHitSchema = z
  .object({
    chunkId: id,
    base: z.string().min(1).max(200),
    path: relPath.nullable(),
    document: z.string().max(500).nullable(),
    startLine: z.number().int().min(1).nullable(),
    endLine: z.number().int().min(1).nullable(),
    symbol: z
      .object({ name: z.string().max(300), qualifiedName: z.string().max(600), kind: z.enum(SYMBOL_KINDS) })
      .readonly()
      .nullable(),
    headingPath: text(600).nullable(),
    kind: z.enum(KNOWLEDGE_FILE_KINDS),
    systems: z.array(z.object({ key: systemKey, role: z.enum(SYSTEM_ROLES) }).readonly()).readonly(),
    snippet: z.string().max(4_000),
    score: z.number(),
    why: z.array(z.string().max(80)).readonly(),
  })
  .readonly();

const ms = z.number().min(0);

export const knowledgeSearchReportSchema = z
  .object({
    searched: z.array(z.string().max(200)).readonly(),
    scope: z
      .object({
        systems: z.array(z.string().max(120)).readonly(),
        match: z.enum(['any', 'all']),
        items: count,
        note: text(500).nullable(),
      })
      .readonly()
      .nullable(),
    candidates: z.object({ lexical: count, vector: count, symbol: count, path: count }).readonly(),
    reranked: z.boolean(),
    rerankNote: text(500).nullable(),
    vectors: z.enum(['on', 'partial', 'off']),
    vectorsNote: text(500).nullable(),
    index: z
      .object({
        headCommit: z.string().max(80).nullable(),
        indexedAt: timestamp.nullable(),
        pendingFiles: count,
        stale: z.boolean(),
      })
      .readonly(),
    truncated: z.boolean(),
    ms: z.object({ lexical: ms, vector: ms, rerank: ms, total: ms }).readonly(),
  })
  .readonly();

export const knowledgeIndexSearchResultSchema = z
  .object({ hits: z.array(knowledgeIndexHitSchema).readonly(), report: knowledgeSearchReportSchema })
  .readonly();

export const knowledgeIndexHttp = {
  getKnowledgeIndex: knowledgeIndexStatusSchema,
  reindexKnowledge: knowledgeIndexStatusSchema,
  approveKnowledgeEmbedding: knowledgeIndexStatusSchema,
  searchKnowledgeIndex: knowledgeIndexSearchResultSchema,
  listKnowledgeSystems: knowledgeSystemListSchema,
  saveKnowledgeSystem: knowledgeSystemSchema,
  setKnowledgeSystemStatus: knowledgeSystemSchema,
  mergeKnowledgeSystems: knowledgeSystemSchema,
  deleteKnowledgeSystem: z.object({ id }).readonly(),
  getKnowledgeItemSystems: knowledgeItemSystemsSchema,
  setKnowledgeItemSystems: knowledgeItemSystemsSchema,
  detectKnowledgeSystems: detectKnowledgeSystemsResultSchema,
} satisfies HttpRoutesFor<typeof knowledgeIndexApi>;
