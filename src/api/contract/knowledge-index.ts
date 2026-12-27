/**
 * The project index (docs/architecture/knowledge-index.md): every tracked text file of a code project searchable by
 * words, by meaning and by symbol, scoped to the project's SYSTEMS (named parts such as `launchsite` or `cutcor`; a
 * file, a chunk or a symbol may belong to several), then reranked. Served by server/features/knowledge-bases (the
 * index, the search) and server/features/knowledge-systems (the systems catalogue); the agent tools in the
 * `knowledge-bases` tool folder read the same search.
 *
 * Rules every implementation keeps:
 *  - Nothing is silently capped: every file the index leaves out is counted under the rule that excluded it
 *    (`KnowledgeIndexStatus.skipped`), and every file cut at the size bound is listed (`truncatedPaths`).
 *  - A hit is a POINTER (path, lines, symbol, systems) to verify by reading the file, never an answer.
 *  - A missing index, a filter matching no system and a reranker that did not run are said in words (`report`),
 *    never an empty list.
 *  - Paths are root-relative POSIX. A project the caller cannot see is `not_found`.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** What a file is, from its path and its first lines (server/features/knowledge-bases/index/classify.ts). */
export type KnowledgeFileKind = 'code' | 'doc' | 'config' | 'test' | 'data' | 'generated' | 'vendored' | 'other';
export const KNOWLEDGE_FILE_KINDS = [
  'code',
  'doc',
  'config',
  'test',
  'data',
  'generated',
  'vendored',
  'other',
] as const satisfies readonly KnowledgeFileKind[];

/**
 * Why a file is left out, or kept by its words only. Skipped: `app-data`, `submodule`, `symlink` (a link is never
 * followed: it could point outside the project), `binary`, `lockfile`, `vendored`, `unreadable` (the file could not
 * be read, or failed to index: it is tried again when it changes). Words only (never embedded): `generated`,
 * `data-large`, `minified`. `truncated`: only its first MAX_FILE_BYTES_INDEXED are indexed.
 */
export type KnowledgeSkipRule =
  | 'app-data'
  | 'submodule'
  | 'symlink'
  | 'binary'
  | 'lockfile'
  | 'vendored'
  | 'unreadable'
  | 'generated'
  | 'data-large'
  | 'minified'
  | 'truncated';
export const KNOWLEDGE_SKIP_RULES = [
  'app-data',
  'submodule',
  'symlink',
  'binary',
  'lockfile',
  'vendored',
  'unreadable',
  'generated',
  'data-large',
  'minified',
  'truncated',
] as const satisfies readonly KnowledgeSkipRule[];

export type SymbolKind =
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'const'
  | 'variable'
  | 'module'
  | 'route'
  | 'table'
  | 'column'
  | 'test'
  | 'component'
  | 'macro'
  | 'struct'
  | 'trait'
  | 'impl'
  | 'namespace'
  | 'other';
export const SYMBOL_KINDS = [
  'function',
  'method',
  'class',
  'interface',
  'type',
  'enum',
  'const',
  'variable',
  'module',
  'route',
  'table',
  'column',
  'test',
  'component',
  'macro',
  'struct',
  'trait',
  'impl',
  'namespace',
  'other',
] as const satisfies readonly SymbolKind[];

export type EdgeKind =
  'imports' | 'calls' | 'references' | 'contains' | 'extends' | 'implements' | 'tests' | 'co-changes' | 'routes-to';
export const EDGE_KINDS = [
  'imports',
  'calls',
  'references',
  'contains',
  'extends',
  'implements',
  'tests',
  'co-changes',
  'routes-to',
] as const satisfies readonly EdgeKind[];

/** Where a system came from: an Area, a workspace package, a module folder, a CLAUDE.md, a manifest, … or a person. */
export type SystemSource = 'area' | 'workspace' | 'module-dir' | 'doc' | 'manifest' | 'alias' | 'community' | 'person';
export const SYSTEM_SOURCES = [
  'area',
  'workspace',
  'module-dir',
  'doc',
  'manifest',
  'alias',
  'community',
  'person',
] as const satisfies readonly SystemSource[];

/** Why an item belongs to a system (each assignment records its source and a confidence 0–1). */
export type AssignmentSource =
  'path-rule' | 'import-graph' | 'reference' | 'co-change' | 'doc-mention' | 'llm' | 'person' | 'inherited';
export const ASSIGNMENT_SOURCES = [
  'path-rule',
  'import-graph',
  'reference',
  'co-change',
  'doc-mention',
  'llm',
  'person',
  'inherited',
] as const satisfies readonly AssignmentSource[];

export type KnowledgeSystemKind =
  'area' | 'module' | 'package' | 'plugin' | 'app' | 'service' | 'layer' | 'concept' | 'other';
export const KNOWLEDGE_SYSTEM_KINDS = [
  'area',
  'module',
  'package',
  'plugin',
  'app',
  'service',
  'layer',
  'concept',
  'other',
] as const satisfies readonly KnowledgeSystemKind[];

/** `suggested`: detected, waiting for a person (it still tags); `confirmed`: kept; `ignored`: never tags. */
export type KnowledgeSystemStatus = 'suggested' | 'confirmed' | 'ignored';
export const KNOWLEDGE_SYSTEM_STATUSES = [
  'suggested',
  'confirmed',
  'ignored',
] as const satisfies readonly KnowledgeSystemStatus[];

/** `home`: the system the item lives in; `touches`: one it uses or is used by. */
export type SystemRole = 'home' | 'touches';
export const SYSTEM_ROLES = ['home', 'touches'] as const satisfies readonly SystemRole[];

export type SystemRuleKind = 'path-glob' | 'path-exclude' | 'name-pattern' | 'import-spec';
export const SYSTEM_RULE_KINDS = [
  'path-glob',
  'path-exclude',
  'name-pattern',
  'import-spec',
] as const satisfies readonly SystemRuleKind[];

export type KnowledgeIndexState = 'idle' | 'queued' | 'indexing' | 'failed' | 'off';
export const KNOWLEDGE_INDEX_STATES = [
  'idle',
  'queued',
  'indexing',
  'failed',
  'off',
] as const satisfies readonly KnowledgeIndexState[];

/**
 * `waiting-approval`: the vectors still to make are estimated above the spend guard (or, with an embedder whose price is
 * unknown, above its token bound) and wait for a person's OK.
 */
export type KnowledgeVectorsState = 'on' | 'partial' | 'off' | 'waiting-approval';
export const KNOWLEDGE_VECTORS_STATES = [
  'on',
  'partial',
  'off',
  'waiting-approval',
] as const satisfies readonly KnowledgeVectorsState[];

/** How far a project's index got, and everything it left out. */
export interface KnowledgeIndexStatus {
  readonly projectId: Id;
  readonly knowledgeBaseId: Id;
  readonly status: KnowledgeIndexState;
  /** Why it is `off` (the capability switch, no folder …); null otherwise. */
  readonly offReason: string | null;
  /** The commit the index was built from (null outside git, or before the first run). */
  readonly headCommit: string | null;
  readonly indexedAt: IsoTimestamp | null;
  /** The checkout moved (HEAD or the uncommitted files) since the last run: a refresh is queued. */
  readonly stale: boolean;
  readonly files: {
    readonly total: number;
    readonly indexed: number;
    readonly pending: number;
    /** Indexed by their words only (generated, large data, minified). */
    readonly lexicalOnly: number;
    readonly skipped: number;
  };
  /** Per rule, the files it left out or kept by words only. */
  readonly skipped: Readonly<Partial<Record<KnowledgeSkipRule, number>>>;
  /** Every file cut at MAX_FILE_BYTES_INDEXED (no silent cap). */
  readonly truncatedPaths: readonly string[];
  readonly chunks: { readonly total: number; readonly embeddable: number; readonly embedded: number };
  readonly vectors: {
    readonly state: KnowledgeVectorsState;
    readonly model: string | null;
    /** Why vectors are off or partial (no embedder, a block, the spend cap …). */
    readonly note: string | null;
    /** The estimate waiting for approval, in US dollars (null: none waits, or the embedder's price is unknown). */
    readonly estimateUsd: number | null;
  };
  readonly symbols: { readonly total: number; readonly fallback: number; readonly edges: number };
  readonly systems: { readonly confirmed: number; readonly suggested: number; readonly untaggedFiles: number };
  readonly reranker: { readonly id: string | null; readonly note: string | null };
  readonly lastError: string | null;
}

/** A system rule: a path glob (home or touches), an exclusion, a name pattern or an import specifier. */
export interface KnowledgeSystemRule {
  readonly id: Id;
  readonly kind: SystemRuleKind;
  readonly pattern: string;
  readonly role: SystemRole;
  readonly source: 'detected' | 'person';
}

/** A named part of a project (`launchsite`, `cutcor`): roots, aliases, an optional parent (systems may nest). */
export interface KnowledgeSystem {
  readonly id: Id;
  /** Normalized: lower case, `[a-z0-9:.-]`, 1–80 characters, unique per project. */
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly kind: KnowledgeSystemKind;
  readonly parentId: Id | null;
  /** The project area it was seeded from (`ProjectArea.id`), if any. */
  readonly areaId: Id | null;
  readonly status: KnowledgeSystemStatus;
  readonly source: SystemSource;
  readonly aliases: readonly string[];
  readonly rules: readonly KnowledgeSystemRule[];
  readonly counts: { readonly files: number; readonly symbols: number; readonly chunks: number };
}

export interface KnowledgeSystemRuleInput {
  readonly kind: SystemRuleKind;
  readonly pattern: string;
  readonly role: SystemRole;
}

/** A person's version of a system (`saveKnowledgeSystem`; the path id `new` creates one). */
export interface KnowledgeSystemInput {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly kind: KnowledgeSystemKind;
  readonly parentId: Id | null;
  readonly aliases: readonly string[];
  readonly rules: readonly KnowledgeSystemRuleInput[];
}

export interface KnowledgeSystemList {
  readonly projectId: Id;
  /** Sorted by key. */
  readonly systems: readonly KnowledgeSystem[];
  /** The right to work on the project (edit, confirm, merge, delete). */
  readonly canManage: boolean;
}

/** One system an item belongs to, and why. */
export interface KnowledgeItemSystem {
  readonly key: string;
  readonly role: SystemRole;
  readonly source: AssignmentSource;
  readonly confidence: number;
  /** In words (`imports launchsite/router.ts (3 edges)`), or null. */
  readonly evidence: string | null;
}

export interface KnowledgeItemSystems {
  readonly path: string;
  readonly systems: readonly KnowledgeItemSystem[];
}

export interface KnowledgeItemSystemsQuery {
  readonly path: string;
}

/** A person adds or removes systems on a file (a removal blocks automatic re-adding). */
export interface SetKnowledgeItemSystemsRequest {
  readonly path: string;
  readonly add: readonly string[];
  readonly remove: readonly string[];
}

export interface SetKnowledgeSystemStatusRequest {
  readonly status: KnowledgeSystemStatus;
}

export interface MergeKnowledgeSystemsRequest {
  /** The system kept. */
  readonly into: Id;
  /** The systems folded into it (their rules and aliases move, their assignments follow). */
  readonly from: readonly Id[];
}

export interface DetectKnowledgeSystemsResult {
  /** How many systems were new. */
  readonly added: number;
  readonly systems: readonly KnowledgeSystem[];
}

export interface ReindexKnowledgeRequest {
  /** `changed`: only what moved since the last run; `full`: every file read again (vectors reused by content). */
  readonly mode: 'changed' | 'full';
}

/**
 * A person's OK for the vectors waiting on the spend guard: the estimate they saw, in US dollars (0 when the status
 * shows none: the embedder's price is unknown). The server approves its OWN stored estimate, never this number; one
 * lower than the stored estimate is refused (the estimate grew: look again). The OK covers that remainder only.
 */
export interface ApproveKnowledgeEmbeddingRequest {
  readonly estimateUsd: number;
}

/** File kinds a search may be narrowed to. */
export type KnowledgeSearchKind = Exclude<KnowledgeFileKind, 'vendored' | 'other'>;
export const KNOWLEDGE_SEARCH_KINDS = [
  'code',
  'doc',
  'config',
  'test',
  'data',
  'generated',
] as const satisfies readonly KnowledgeSearchKind[];

/** Most hits one search answers. */
export const KNOWLEDGE_SEARCH_MAX_LIMIT = 12;
/** Most systems or path globs one search names. */
export const KNOWLEDGE_SEARCH_MAX_SCOPES = 8;

/** One search over a project's index (the panel's search box, the agent tool, the eval). */
export interface KnowledgeIndexSearchRequest {
  /** 1–400 characters. */
  readonly query: string;
  /** 1–KNOWLEDGE_SEARCH_MAX_LIMIT (default 6). */
  readonly limit?: number;
  /** System keys or aliases (at most KNOWLEDGE_SEARCH_MAX_SCOPES). */
  readonly systems?: readonly string[];
  /** `any`: an item in any of the systems; `all`: in every one (default `any`). */
  readonly match?: 'any' | 'all';
  readonly kinds?: readonly KnowledgeSearchKind[];
  /** Root-relative path globs (at most KNOWLEDGE_SEARCH_MAX_SCOPES). */
  readonly paths?: readonly string[];
  /** `project`: the whole project; `focus`: the session's area (default when there is one). */
  readonly scope?: 'project' | 'focus';
  /** Default true. False: fused order only. */
  readonly rerank?: boolean;
  /** Lowest assignment confidence a system scope counts (default 0.5). */
  readonly minConfidence?: number;
}

/** One hit: a pointer to verify by reading. */
export interface KnowledgeIndexHit {
  readonly chunkId: Id;
  /** The knowledge base's name. */
  readonly base: string;
  /** Root-relative path; null for an uploaded document (then `document`). */
  readonly path: string | null;
  readonly document: string | null;
  readonly startLine: number | null;
  readonly endLine: number | null;
  readonly symbol: { readonly name: string; readonly qualifiedName: string; readonly kind: SymbolKind } | null;
  /** The Markdown heading path or the scope chain (`Architecture › Uploads`). */
  readonly headingPath: string | null;
  readonly kind: KnowledgeFileKind;
  readonly systems: readonly { readonly key: string; readonly role: SystemRole }[];
  /** The chunk's text, bounded (cut marked with `…`). */
  readonly snippet: string;
  /** The rerank score, or the fused score when not reranked. */
  readonly score: number;
  /** Which lists found it and where (`lexical#2`, `vector#9`, `symbol#1`, `rerank 0.91`). */
  readonly why: readonly string[];
}

/** How the search ran: what it searched, what it could not do, and how long each stage took. */
export interface KnowledgeSearchReport {
  /** Base names. */
  readonly searched: readonly string[];
  readonly scope: {
    readonly systems: readonly string[];
    readonly match: 'any' | 'all';
    /** Items the scope holds (files, before the words). */
    readonly items: number;
    /** In words: an unknown system, a near match, the session's focus … */
    readonly note: string | null;
  } | null;
  readonly candidates: {
    readonly lexical: number;
    readonly vector: number;
    readonly symbol: number;
    readonly path: number;
  };
  readonly reranked: boolean;
  /** Why it was not reranked (`no reranker configured`, `reranking is off here: …`), or null. */
  readonly rerankNote: string | null;
  readonly vectors: 'on' | 'partial' | 'off';
  readonly vectorsNote: string | null;
  readonly index: {
    readonly headCommit: string | null;
    readonly indexedAt: IsoTimestamp | null;
    readonly pendingFiles: number;
    readonly stale: boolean;
  };
  /** Hits or text were cut to stay within the answer's bounds. */
  readonly truncated: boolean;
  readonly ms: { readonly lexical: number; readonly vector: number; readonly rerank: number; readonly total: number };
}

export interface KnowledgeIndexSearchResult {
  readonly hits: readonly KnowledgeIndexHit[];
  readonly report: KnowledgeSearchReport;
}

// @gen:types

export const knowledgeIndexApi = defineApi({
  endpoints: {
    /** The project's index status (the first read of a project with a folder queues its index). */
    getKnowledgeIndex: endpoint.get('/v1/code/projects/:projectId/knowledge-index').returns<KnowledgeIndexStatus>(),
    reindexKnowledge: endpoint
      .post('/v1/code/projects/:projectId/knowledge-index/reindex')
      .body<ReindexKnowledgeRequest>()
      .returns<KnowledgeIndexStatus>(),
    approveKnowledgeEmbedding: endpoint
      .post('/v1/code/projects/:projectId/knowledge-index/approve-embedding')
      .body<ApproveKnowledgeEmbeddingRequest>()
      .returns<KnowledgeIndexStatus>(),
    searchKnowledgeIndex: endpoint
      .post('/v1/code/projects/:projectId/knowledge-index/search')
      .body<KnowledgeIndexSearchRequest>()
      .returns<KnowledgeIndexSearchResult>(),
    listKnowledgeSystems: endpoint.get('/v1/code/projects/:projectId/knowledge-systems').returns<KnowledgeSystemList>(),
    saveKnowledgeSystem: endpoint
      .put('/v1/code/projects/:projectId/knowledge-systems/:systemId')
      .body<KnowledgeSystemInput>()
      .returns<KnowledgeSystem>(),
    setKnowledgeSystemStatus: endpoint
      .post('/v1/code/projects/:projectId/knowledge-systems/:systemId/status')
      .body<SetKnowledgeSystemStatusRequest>()
      .returns<KnowledgeSystem>(),
    mergeKnowledgeSystems: endpoint
      .post('/v1/code/projects/:projectId/knowledge-systems/merge')
      .body<MergeKnowledgeSystemsRequest>()
      .returns<KnowledgeSystem>(),
    deleteKnowledgeSystem: endpoint
      .delete('/v1/code/projects/:projectId/knowledge-systems/:systemId')
      .returns<{ readonly id: Id }>(),
    getKnowledgeItemSystems: endpoint
      .get('/v1/code/projects/:projectId/knowledge-items/systems')
      .query<KnowledgeItemSystemsQuery>()
      .returns<KnowledgeItemSystems>(),
    setKnowledgeItemSystems: endpoint
      .put('/v1/code/projects/:projectId/knowledge-items/systems')
      .body<SetKnowledgeItemSystemsRequest>()
      .returns<KnowledgeItemSystems>(),
    detectKnowledgeSystems: endpoint
      .post('/v1/code/projects/:projectId/knowledge-systems/detect')
      .returns<DetectKnowledgeSystemsResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The project's index status. */
    getKnowledgeIndex: (projectId: Id, options?: RequestOptions) =>
      request('getKnowledgeIndex', { path: { projectId } }, options),
    /** Indexes again (changed files only, or every file). */
    reindexKnowledge: (projectId: Id, body: ReindexKnowledgeRequest, options?: RequestOptions) =>
      request('reindexKnowledge', { path: { projectId }, body }, options),
    /** Lets the first full embedding run at the estimate shown. */
    approveKnowledgeEmbedding: (projectId: Id, body: ApproveKnowledgeEmbeddingRequest, options?: RequestOptions) =>
      request('approveKnowledgeEmbedding', { path: { projectId }, body }, options),
    /** Searches the project's index. */
    searchKnowledgeIndex: (projectId: Id, body: KnowledgeIndexSearchRequest, options?: RequestOptions) =>
      request('searchKnowledgeIndex', { path: { projectId }, body }, options),
    /** The project's systems. */
    listKnowledgeSystems: (projectId: Id, options?: RequestOptions) =>
      request('listKnowledgeSystems', { path: { projectId } }, options),
    /** Saves a system (`systemId` `new` creates one). */
    saveKnowledgeSystem: (projectId: Id, systemId: Id, body: KnowledgeSystemInput, options?: RequestOptions) =>
      request('saveKnowledgeSystem', { path: { projectId, systemId }, body }, options),
    /** Confirms, ignores or sends a system back to suggested. */
    setKnowledgeSystemStatus: (
      projectId: Id,
      systemId: Id,
      body: SetKnowledgeSystemStatusRequest,
      options?: RequestOptions,
    ) => request('setKnowledgeSystemStatus', { path: { projectId, systemId }, body }, options),
    /** Folds systems into one. */
    mergeKnowledgeSystems: (projectId: Id, body: MergeKnowledgeSystemsRequest, options?: RequestOptions) =>
      request('mergeKnowledgeSystems', { path: { projectId }, body }, options),
    /** Deletes a system (its assignments go with it). */
    deleteKnowledgeSystem: (projectId: Id, systemId: Id, options?: RequestOptions) =>
      request('deleteKnowledgeSystem', { path: { projectId, systemId } }, options),
    /** The systems one file belongs to, and why. */
    getKnowledgeItemSystems: (projectId: Id, query: KnowledgeItemSystemsQuery, options?: RequestOptions) =>
      request('getKnowledgeItemSystems', { path: { projectId }, query }, options),
    /** Adds or removes systems on one file. */
    setKnowledgeItemSystems: (projectId: Id, body: SetKnowledgeItemSystemsRequest, options?: RequestOptions) =>
      request('setKnowledgeItemSystems', { path: { projectId }, body }, options),
    /** Detects systems again (new ones arrive as suggestions; a person's decisions stay). */
    detectKnowledgeSystems: (projectId: Id, options?: RequestOptions) =>
      request('detectKnowledgeSystems', { path: { projectId } }, options),
    // @gen:client
  }),
});
