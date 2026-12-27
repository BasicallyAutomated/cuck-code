/**
 * The ports a host implements to run the memory engine (A1b.1–A1b.3, A1b.8). The engine owns the decisions
 * (supersession, ranking, consolidation); the host owns storage, who may see what, what is never learned from,
 * embeddings and background work. The app ships its own implementations (project / organization / personal
 * scopes, the old hosted database or SQLite); AutoHUB implements them over its categories, permission keys and four tiers (C1b).
 *
 * The one rule a host must never break: **visibility is applied by storage, before ranking.** `search` receives the
 * caller's `VisibilityFilter` and returns only rows the caller may see, so a hidden memory never reaches a model,
 * a score or a count (`verify-memory-access`).
 */
import type { Anchor, Memory, MemoryDraft, MemoryKind, MemoryRevision, MemoryStatus, RevisionActor } from './types.ts';

/** Who is asking: the person and the run, plus whatever the host's visibility port needs (opaque to the engine). */
export interface MemoryCaller {
  readonly personId: string | null;
  /** True for an impersonated session: nothing is learned and nothing is written (the host enforces both). */
  readonly impersonating: boolean;
  /** The host's own context (scopes, permission keys, business): passed through untouched. */
  readonly host: unknown;
}

/**
 * The visibility port's answer for one caller: a filter storage applies in its query. Opaque to the engine, so a
 * host can compile it to SQL (RLS, a WHERE clause) or to an in-memory predicate (local mode, tests).
 */
export interface VisibilityFilter {
  readonly brand: 'memory-visibility-filter';
  /** The host's compiled form (a SQL fragment, a predicate, a list of anchor ids). */
  readonly host: unknown;
}

export interface VisibilityPort {
  /** The filter for this caller. Storage applies it before any ranking or count. */
  filterFor(caller: MemoryCaller): Promise<VisibilityFilter>;
  /** May this caller see this one memory (used for direct reads by id, `correct`, `forget`)? */
  canSee(caller: MemoryCaller, memory: Memory): Promise<boolean>;
  /** May this caller write a memory at this anchor and category (the `remember` tool, an admin edit)? */
  canWrite(caller: MemoryCaller, anchor: Anchor, categoryId: string | null): Promise<boolean>;
}

/** A source the extractor is about to learn from. */
export interface LearningSource {
  readonly kind: 'conversation' | 'session' | 'message' | 'file' | 'tool-result' | 'web-page';
  readonly id: string;
  readonly personId: string | null;
}

/**
 * Exclusion hooks (A1b.3): sources a host marks as never learned from (AutoHUB: private chats, private Drill Down
 * messages, vaulted and content-blocked items, Personal Health, anything said while impersonating).
 */
export interface ExclusionPort {
  /** Null: the source may be learned from. A reason: it may not, and nothing derived from it is written. */
  excluded(source: LearningSource): Promise<string | null>;
}

export interface MemoryQuery {
  /** Full-text query (the latest message plus a short summary of the conversation). */
  readonly text: string;
  /** The query's embedding when the embedder answered; null falls back to full-text only. */
  readonly vector: readonly number[] | null;
  readonly anchors?: readonly Anchor[];
  readonly kinds?: readonly MemoryKind[];
  /** For tool memories: only these tool names (the caller's already-filtered tool list). */
  readonly toolNames?: readonly string[];
  readonly statuses?: readonly MemoryStatus[];
  readonly limit: number;
}

/** One candidate from storage, before the engine's re-ranking. */
export interface MemoryCandidate {
  readonly memory: Memory;
  /** Full-text rank (higher is better), null when it did not match the text. */
  readonly textRank: number | null;
  /** Vector similarity 0..1, null when no vector was given or the row has none. */
  readonly vectorSimilarity: number | null;
}

export interface MemoryStoragePort {
  get(id: string, visibility: VisibilityFilter): Promise<Memory | null>;
  /** Candidates restricted to `visibility` IN THE QUERY (never filtered after the fact). */
  search(query: MemoryQuery, visibility: VisibilityFilter): Promise<readonly MemoryCandidate[]>;
  create(draft: MemoryDraft, actor: RevisionActor): Promise<Memory>;
  /** Applies a change and records its revision in one transaction. */
  update(
    id: string,
    change: Partial<Pick<Memory, 'text' | 'kind' | 'categoryId' | 'status' | 'anchor' | 'pinned' | 'area'>>,
    actor: RevisionActor,
  ): Promise<Memory>;
  /**
   * Marks `oldId` superseded by `newId` and records both revisions, atomically. `reason` is `supersede` (a
   * correction, the default) or `merge` (a duplicate folded into `newId`): it names the revision's `change`.
   */
  supersede(oldId: string, newId: string, actor: RevisionActor, reason?: 'supersede' | 'merge'): Promise<void>;
  revisions(id: string, visibility: VisibilityFilter): Promise<readonly MemoryRevision[]>;
  /** Stores (or clears) a memory's embedding. */
  setEmbedding(id: string, vector: readonly number[] | null, model: string | null): Promise<void>;
  recordUsage(id: string, event: 'retrieved' | 'cited' | 'ignored' | 'contradicted'): Promise<void>;
}

export interface EmbedderPort {
  /** The embedding model's id (recorded beside each vector, so a model change re-embeds). */
  readonly model: string;
  readonly dimensions: number;
  /**
   * One vector per text, in order. Rejects when the embedder is down: the engine then searches full-text only,
   * so memory degrades instead of breaking.
   */
  embed(texts: readonly string[], signal?: AbortSignal): Promise<readonly (readonly number[])[]>;
}

export type MemoryJob =
  | { readonly kind: 'extract'; readonly source: LearningSource }
  | { readonly kind: 'consolidate'; readonly anchor: Anchor }
  | { readonly kind: 'embed'; readonly memoryId: string }
  /** `area`: one (project, area) profile (./areas.ts); absent or null: the anchor's own. */
  | { readonly kind: 'profile'; readonly anchor: Anchor; readonly area?: string | null };

/**
 * Background work, never in the turn: the old hosted database queue in the old hosted build, an in-process scheduler over SQLite in local
 * mode (A1.2's jobs port).
 */
export interface JobsPort {
  enqueue(job: MemoryJob, options?: { readonly runAfter?: string; readonly dedupeKey?: string }): Promise<void>;
}

/** Everything the engine needs from its host. */
export interface MemoryHost {
  readonly storage: MemoryStoragePort;
  readonly visibility: VisibilityPort;
  readonly exclusions: ExclusionPort;
  /** Null: no embedder configured (full-text only). */
  readonly embedder: EmbedderPort | null;
  readonly jobs: JobsPort;
  /** ISO 8601 "now" (injected so tests are deterministic). */
  readonly now: () => string;
}
