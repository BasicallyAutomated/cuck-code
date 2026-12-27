/**
 * What a memory is (docs/design/DESIGN.md § Shared memory › What a memory is). Pure data: no I/O, no host types.
 * A host (the app's server, local mode, AutoHUB) stores these through the ports in ./ports.ts.
 *
 * Contract rules every implementation keeps:
 *  - A correction SUPERSEDES: the old memory gets `supersededAt` and `supersededBy`, the new one starts at `validFrom`.
 *    Nothing is overwritten, so history stays and a stale fact stops surfacing.
 *  - Every edit, re-sort, merge or supersession writes a `MemoryRevision` (who, when, what changed, why).
 *  - Ids are opaque strings chosen by the storage port (uuid, ulid, a row id): the engine never parses them.
 */

/**
 * What a memory is about. Hosts add kinds of their own (AutoHUB: `launchsite-project`, `department`, `business`).
 * `machine` is one computer the person reaches (its id is the host's machine id): its quirks, specs and how to reach
 * it, so an agent that works on it learns that computer.
 */
export type AnchorKind =
  | 'person'
  | 'project'
  | 'organization'
  | 'server'
  | 'machine'
  // Host-defined anchors (AutoHUB's Launch Site project, department, business, hub) as `host:<name>`.
  | `host:${string}`;

export interface Anchor {
  readonly kind: AnchorKind;
  readonly id: string;
}

/**
 * - `fact`: something true about the anchor;
 * - `preference`: how a person likes to work;
 * - `procedure`: how a task gets done here;
 * - `tool`: when to use which tool, and what is available (attached only to tools the person can already use).
 */
export type MemoryKind = 'fact' | 'preference' | 'procedure' | 'tool';
export const MEMORY_KINDS: readonly MemoryKind[] = ['fact', 'preference', 'procedure', 'tool'];

/** Where the content came from. File and web content becomes a memory only as a summarised, attributed fact. */
export type SourceKind = 'person' | 'tool-result' | 'file' | 'web-page' | 'model';

export interface Provenance {
  /** The person the memory was learned from (or who wrote it), when there is one. */
  readonly personId: string | null;
  /** The conversation, session or run it came from. */
  readonly sourceId: string | null;
  readonly sourceKind: SourceKind;
  /** The extractor's confidence, 0..1. Below the host's threshold a memory waits in the review queue. */
  readonly confidence: number;
}

/**
 * - `review`: below the confidence threshold; visible only to the person it came from and to admins;
 * - `published`: visible at its anchor and category to whoever passes the visibility port;
 * - `superseded`: replaced by a newer memory (kept for history, never retrieved);
 * - `forgotten`: removed by `forget` or an admin (kept as a tombstone until the host purges it).
 */
export type MemoryStatus = 'review' | 'published' | 'superseded' | 'forgotten';

export interface Memory {
  readonly id: string;
  readonly anchor: Anchor;
  readonly kind: MemoryKind;
  /** The host's category id (a business's editable list in AutoHUB; null when the host has none). */
  readonly categoryId: string | null;
  /** The note as the model reads it: framed as notes, never instructions. */
  readonly text: string;
  /**
   * The AREA of the project the note is about: a root-relative POSIX folder path inside the memory's project anchor
   * (`plugins/tabletop`, `apps/server`): no leading or trailing slash, no `.` or `..` segment, no backslash. Null: the
   * whole project (and always null for an anchor that is not a project). An area is a folder of ONE project (a
   * workspace package, a plugin): a monorepo stays one project, and each sub-project is an area with its own memory
   * scope (docs/design/DESIGN.md § Shared memory › Areas). Retrieval may rank or filter by it; storage only keeps it.
   * When an area is promoted to its own project, its notes move to the new project's anchor, re-based onto the
   * promoted folder (`plugins/tabletop` → null, `plugins/tabletop/web` → `web`).
   */
  readonly area: string | null;
  readonly status: MemoryStatus;
  readonly provenance: Provenance;
  /** ISO 8601. */
  readonly validFrom: string;
  readonly supersededAt: string | null;
  readonly supersededBy: string | null;
  /** For `tool` memories: the tool's name (shown only when that tool is in the caller's filtered list). */
  readonly toolName: string | null;
  /** Usage feedback (A1b.10): cited raises rank, retrieved-and-ignored or contradicted lowers it. */
  readonly usage: MemoryUsage;
  /**
   * The person asked to always keep it in mind: it rides the fixed block of every turn (within its budget) instead
   * of waiting to be retrieved. Absent: a store without pins (never pinned).
   */
  readonly pinned?: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface MemoryUsage {
  readonly retrieved: number;
  readonly cited: number;
  readonly ignored: number;
  readonly contradicted: number;
  readonly lastUsedAt: string | null;
}

/** Who changed a memory: a person, the AI (with the run that did it) or the host itself (a migration). */
export type RevisionActor =
  | { readonly kind: 'person'; readonly personId: string }
  | { readonly kind: 'ai'; readonly runId: string }
  | { readonly kind: 'system'; readonly reason: string };

export type RevisionChange =
  'create' | 'edit' | 'recategorize' | 'supersede' | 'merge' | 'publish' | 'forget' | 'pin' | 'unpin';

export interface MemoryRevision {
  readonly id: string;
  readonly memoryId: string;
  readonly change: RevisionChange;
  readonly actor: RevisionActor;
  /** The fields as they were before the change (absent for `create`). */
  readonly before: Partial<
    Pick<Memory, 'text' | 'kind' | 'categoryId' | 'status' | 'anchor' | 'pinned' | 'area'>
  > | null;
  readonly after: Partial<Pick<Memory, 'text' | 'kind' | 'categoryId' | 'status' | 'anchor' | 'pinned' | 'area'>>;
  /** The memory a merge or supersession points at. */
  readonly relatedMemoryId: string | null;
  readonly at: string;
}

/** A new memory as the engine asks storage to create it (storage assigns id and timestamps). */
export interface MemoryDraft {
  readonly anchor: Anchor;
  readonly kind: MemoryKind;
  readonly categoryId: string | null;
  readonly text: string;
  /**
   * The project area the note is about (see `Memory.area`): a root-relative POSIX folder, null for the whole project.
   * Absent means null. A non-null area needs a `project` anchor (`validateDraft` refuses it on any other).
   */
  readonly area?: string | null;
  readonly provenance: Provenance;
  readonly toolName: string | null;
  /** `review` parks the memory below the confidence threshold (A1b.5); absent means `published`. */
  readonly status?: 'review' | 'published';
  /** Pinned at birth (the person asked to always keep it in mind); absent means not pinned. */
  readonly pinned?: boolean;
}

/** A retrieved memory with the scores that ranked it (A1b.7); the id is what the model cites. */
export interface ScoredMemory {
  readonly memory: Memory;
  readonly relevance: number;
  readonly recency: number;
  readonly usage: number;
  readonly score: number;
}
