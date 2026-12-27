/**
 * The project index's tables (migrations/0003_code_index.sql; docs/architecture/knowledge-index.md), folded into
 * `KnowledgeTables` (./repo.ts) so `knowledgeDb(db)` reaches them. The FTS5 tables (`knowledge_index_fts`,
 * `knowledge_names_trigram`, `knowledge_paths_trigram`) are contentless and written and read with raw `sql`
 * (./index/write.ts, ./search/lexical.ts), so they have no row type here.
 */
import type { Generated } from 'kysely';
import type {
  AssignmentSource,
  EdgeKind,
  KnowledgeFileKind,
  KnowledgeSkipRule,
  KnowledgeSystemKind,
  KnowledgeSystemStatus,
  SymbolKind,
  SystemRole,
  SystemRuleKind,
  SystemSource,
} from '../../../src/api/contract/index.ts';

export type IndexRootKind = 'git' | 'folder' | 'uploads';
export type IndexRunStatus = 'idle' | 'queued' | 'indexing' | 'failed';
export type FileState = 'pending' | 'indexed' | 'skipped';
export type EmbedPolicy = 'full' | 'lexical-only';
export type EdgeResolution = 'import-map' | 'same-file' | 'same-module' | 'unique-name' | 'suffix' | 'fuzzy' | 'scip';
export type ItemType = 'file' | 'chunk' | 'symbol';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type KnowledgeIndexTables = {
  /** An embedder change not re-indexed after: the id the organisation's vectors keep (./embedder-change.ts). */
  knowledge_embedder_keep: {
    org_id: string;
    vector_id: string;
    changed_at: Date;
  };
  knowledge_index_state: {
    knowledge_base_id: string;
    org_id: string;
    project_id: string | null;
    root_kind: IndexRootKind;
    status: IndexRunStatus;
    index_version: number;
    head_commit: string | null;
    dirty_hash: string | null;
    files_total: number;
    files_indexed: number;
    files_pending: number;
    files_skipped: number;
    chunks_total: number;
    chunks_embeddable: number;
    chunks_embedded: number;
    symbols_total: number;
    edges_total: number;
    embed_model: string | null;
    embed_dims: number | null;
    /**
     * While the base is re-embedded after a change of embedder: the embedder its vectors were made with (id and
     * dimensions); null otherwise. Search uses words and symbols for the base meanwhile (./index/embed.ts).
     */
    reembed_from_model: string | null;
    reembed_from_dims: number | null;
    vectors_off_reason: string | null;
    /** The spend guard (docs/architecture/knowledge-index.md › Spend): the first full embedding's estimate. */
    embed_estimate_usd: number | null;
    /** What a person approved (`approveKnowledgeEmbedding`): the server's estimate at the time; null: nothing. */
    embed_approved_usd: number | null;
    /** The vectors still to make, in tokens (characters / 4), when they wait for an OK; null: nothing waits. */
    embed_estimate_tokens: number | null;
    /** The tokens a person's OK covers (one remainder: cleared once it is embedded, or the model changes). */
    embed_approved_tokens: number | null;
    /** JSON `{rule id: count}`. */
    skipped_json: string;
    /**
     * The status's other counters (migrations/0008): words-only files, code files read by the line analyzer, indexed
     * files no system holds, and the truncated files' paths (JSON, at most 1,000). Written by `refreshCounters`.
     */
    files_lexical_only: Generated<number>;
    files_fallback: Generated<number>;
    files_untagged: Generated<number>;
    truncated_json: Generated<string>;
    /** When `refreshCounters` last wrote the counters; null: never (the status queues a refresh). */
    counted_at: Generated<Date | null>;
    last_error: string | null;
    started_at: Date | null;
    finished_at: Date | null;
    updated_at: Date;
  };
  knowledge_files: {
    /** The paths trigram's rowid (assigned on insert). */
    rowid_: Generated<number>;
    id: string;
    knowledge_base_id: string;
    org_id: string;
    /** Root-relative POSIX. */
    path: string;
    /** The git blob SHA, or `sha256:<hex>` outside git. */
    blob_sha: string;
    language: string | null;
    kind: KnowledgeFileKind;
    state: FileState;
    /** The rule that skipped it, or kept it by its words only. */
    skip_rule: KnowledgeSkipRule | null;
    embed_policy: EmbedPolicy;
    size_bytes: number;
    /** 1: larger than MAX_FILE_BYTES_INDEXED, only its head indexed. */
    truncated: number;
    analyzer: string | null;
    last_commit: string | null;
    last_author_day: string | null;
    indexed_at: Date | null;
  };
  knowledge_index_chunks: {
    /** The FTS5 rowid (assigned on insert when omitted). */
    rowid_: Generated<number>;
    id: string;
    knowledge_base_id: string;
    org_id: string;
    file_id: string | null;
    document_id: string | null;
    position: number;
    start_line: number | null;
    end_line: number | null;
    symbol_id: string | null;
    heading_path: string | null;
    /** Every symbol the chunk defines, space-separated (the FTS `symbols` column). */
    symbol_names: Generated<string>;
    /** sha256(index_text): the embedding key. */
    content_hash: string;
    embeddable: number;
    display_text: string;
    index_text: string;
    summary: string | null;
  };
  knowledge_embeddings: {
    content_hash: string;
    model: string;
    dims: number;
    /** Float32 little-endian, L2-normalized, dims * 4 bytes. */
    vec: Uint8Array;
    /** Sign bits, dims / 8 bytes (the resident coarse index). */
    bits: Uint8Array;
    created_at: Date;
  };
  knowledge_systems: {
    id: string;
    knowledge_base_id: string;
    org_id: string;
    key: string;
    name: string;
    description: string;
    kind: KnowledgeSystemKind;
    parent_id: string | null;
    area_id: string | null;
    status: KnowledgeSystemStatus;
    source: SystemSource;
    /** JSON array of strings. */
    aliases_json: string;
    created_at: Date;
    updated_at: Date;
    /** Its files, symbols and chunks at the last tagging (migrations/0009; systems/catalogue.ts). */
    files_count: Generated<number>;
    symbols_count: Generated<number>;
    chunks_count: Generated<number>;
  };
  knowledge_system_rules: {
    id: string;
    system_id: string;
    kind: SystemRuleKind;
    pattern: string;
    role: SystemRole;
    source: 'detected' | 'person';
    created_at: Date;
  };
  knowledge_item_systems: {
    item_type: ItemType;
    item_id: string;
    system_id: string;
    knowledge_base_id: string;
    role: SystemRole;
    source: AssignmentSource;
    confidence: number;
    evidence: string | null;
  };
  knowledge_symbols: {
    /** The names trigram's rowid (assigned on insert). */
    rowid_: Generated<number>;
    id: string;
    knowledge_base_id: string;
    file_id: string;
    name: string;
    qualified_name: string;
    kind: SymbolKind;
    signature: string | null;
    doc: string | null;
    start_line: number;
    end_line: number;
    exported: number;
    language: string;
  };
  knowledge_edges: {
    knowledge_base_id: string;
    from_type: 'file' | 'symbol';
    from_id: string;
    to_type: 'file' | 'symbol' | 'external';
    to_id: string;
    kind: EdgeKind;
    confidence: number;
    resolution: EdgeResolution;
    count: number;
  };
  knowledge_rerank_cache: {
    model: string;
    instruction_hash: string;
    query_hash: string;
    content_hash: string;
    score: number;
    created_at: Date;
  };
};
