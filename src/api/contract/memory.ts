/**
 * Shared memory: the notes the assistant and the coding agents learned about a person, a project and the organization
 * (docs/design/DESIGN.md › Shared memory; engine: packages/memory). One list endpoint serves the three screens, told
 * apart by who asks and what they filter: Project memories (`anchorKind: 'project'`), My memories (`scope: 'mine'`)
 * and Settings › AI memory (every anchor, optionally of one kind: the local owner's view), and a machine's notes on
 * the Machines page (`anchorKind: 'machine'`, with that machine's profile). A note can be PINNED: it then rides every
 * turn's fixed block, within its budget (the page says how many fit).
 *
 * What a caller can see is decided by the server inside the query (never after it): a hidden memory is absent from
 * the list, the counts and the history. Text is data, shown as a note, never run as an instruction.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type SharedMemoryKind = 'fact' | 'preference' | 'procedure' | 'tool';
/** `review` waits below the confidence threshold; `superseded` and `forgotten` are history. */
export type SharedMemoryStatus = 'review' | 'published' | 'superseded' | 'forgotten';
/** `machine`: one computer the person reaches (its id is the machine's): its facts, specs and quirks. */
export type SharedMemoryAnchorKind = 'person' | 'project' | 'organization' | 'machine';
export type SharedMemorySourceKind = 'person' | 'tool-result' | 'file' | 'web-page' | 'model';

export interface SharedMemoryAnchor {
  readonly kind: SharedMemoryAnchorKind;
  readonly id: Id;
}

export interface SharedMemory {
  readonly id: Id;
  readonly anchor: SharedMemoryAnchor;
  readonly kind: SharedMemoryKind;
  readonly text: string;
  /**
   * The project area the note is about: a root-relative POSIX folder of its project (`plugins/tabletop`, see
   * ./areas.ts), null for the whole project. Always null when the anchor is not a project.
   */
  readonly area: string | null;
  readonly status: SharedMemoryStatus;
  /** Where it was learned (a person's own words, a tool result, a file or a web page, or the model's own summary). */
  readonly sourceKind: SharedMemorySourceKind;
  /** The extractor's confidence, 0..1. */
  readonly confidence: number;
  /** For `tool` memories. */
  readonly toolName: string | null;
  /** The newer memory that replaced this one, for `superseded`. */
  readonly supersededBy: Id | null;
  /** The person it came from (null for a system note). */
  readonly learnedFrom: Id | null;
  /** The viewer may edit, forget or publish it. */
  readonly canEdit: boolean;
  /** Always kept in mind: it rides every turn's fixed block (within its budget) instead of waiting to be retrieved. */
  readonly pinned: boolean;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

export interface SharedMemoryRevision {
  readonly id: Id;
  readonly change: 'create' | 'edit' | 'recategorize' | 'supersede' | 'merge' | 'publish' | 'forget' | 'pin' | 'unpin';
  /** `person`, `ai` or `system`. */
  readonly actorKind: 'person' | 'ai' | 'system';
  readonly before: string | null;
  readonly after: string | null;
  readonly at: IsoTimestamp;
}

export interface SharedMemoryCounts {
  readonly published: number;
  readonly review: number;
  readonly superseded: number;
  readonly forgotten: number;
}

/** Which notes: the viewer's own (`mine`), or by anchor. Absent = everything the viewer may see. */
export interface ListSharedMemoriesQuery {
  readonly scope?: 'mine';
  readonly anchorKind?: SharedMemoryAnchorKind;
  readonly anchorId?: Id;
  readonly kind?: SharedMemoryKind;
  readonly status?: SharedMemoryStatus;
  /** Case-insensitive substring of the note. */
  readonly q?: string;
  /** Only pinned notes. */
  readonly pinned?: boolean;
  readonly limit?: number;
  /** The previous page's `next`. */
  readonly after?: string;
}

/** The viewer's pinned notes and how many of them fit the fixed block's budget. */
export interface SharedMemoryPins {
  /** Published pinned notes the viewer may see. */
  readonly pinned: number;
  /** Of those, how many ride every turn (the oldest pins first); the rest are over the budget and wait. */
  readonly inBlock: number;
  /** The budget, in characters, and how much of it the pins in the block take. */
  readonly budgetChars: number;
  readonly usedChars: number;
}

export interface SharedMemoryPage {
  /** Newest first. */
  readonly memories: readonly SharedMemory[];
  readonly next: string | null;
  /** Counts over everything the viewer may see under the same anchor filter, by status. */
  readonly counts: SharedMemoryCounts;
  /** The viewer's pins (all of them, whatever the filter). */
  readonly pins: SharedMemoryPins;
  /**
   * When the query names one anchor (`anchorKind` and `anchorId`): the summary the fixed block and the machine tools
   * read for it (a machine's profile, a project's summary), written from its notes; null when none is written yet.
   */
  readonly profile: string | null;
}

export interface SharedMemoryDetail {
  readonly memory: SharedMemory;
  /** Oldest first. */
  readonly revisions: readonly SharedMemoryRevision[];
}

export interface CreateSharedMemoryRequest {
  readonly text: string;
  readonly kind: SharedMemoryKind;
  readonly scope: SharedMemoryAnchorKind;
  /** Required when `scope` is `project`. */
  readonly projectId?: Id;
  /** Required when `scope` is `machine`: a machine the person reaches. */
  readonly machineId?: Id;
  /** Only with `scope: 'project'`: the area of the project the note is about (a root-relative folder). Absent: the whole project. */
  readonly area?: string;
  readonly toolName?: string;
  /** Pin it at once (always keep it in mind). */
  readonly pinned?: boolean;
}

export interface EditSharedMemoryRequest {
  readonly text?: string;
  readonly kind?: SharedMemoryKind;
  /** Pin (true) or unpin (false) a published note. */
  readonly pinned?: boolean;
}

export interface DecideSharedMemoryRequest {
  readonly decision: 'publish' | 'reject';
}

// @gen:types

export const memoryApi = defineApi({
  endpoints: {
    listSharedMemories: endpoint.get('/v1/memory/items').query<ListSharedMemoriesQuery>().returns<SharedMemoryPage>(),
    getSharedMemory: endpoint.get('/v1/memory/items/:memoryId').returns<SharedMemoryDetail>(),
    createSharedMemory: endpoint.post('/v1/memory/items').body<CreateSharedMemoryRequest>().returns<SharedMemory>(),
    updateSharedMemory: endpoint
      .patch('/v1/memory/items/:memoryId')
      .body<EditSharedMemoryRequest>()
      .returns<SharedMemory>(),
    forgetSharedMemory: endpoint.delete('/v1/memory/items/:memoryId').returns<SharedMemory>(),
    decideSharedMemory: endpoint
      .post('/v1/memory/items/:memoryId/decision')
      .body<DecideSharedMemoryRequest>()
      .returns<SharedMemory>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The notes the viewer may see, filtered, newest first, with counts by status. */
    listSharedMemories: (query: ListSharedMemoriesQuery, options?: RequestOptions) =>
      request('listSharedMemories', { query }, options),
    /** One note with its history. */
    getSharedMemory: (memoryId: Id, options?: RequestOptions) =>
      request('getSharedMemory', { path: { memoryId } }, options),
    /** Saves a note at the person, a project they belong to, a machine they reach, or the organization. */
    createSharedMemory: (body: CreateSharedMemoryRequest, options?: RequestOptions) =>
      request('createSharedMemory', { body }, options),
    /** Edits a note's text or kind (the old text stays in its history), or pins or unpins it. */
    updateSharedMemory: (memoryId: Id, body: EditSharedMemoryRequest, options?: RequestOptions) =>
      request('updateSharedMemory', { path: { memoryId }, body }, options),
    /** Forgets a note: it stops surfacing everywhere. */
    forgetSharedMemory: (memoryId: Id, options?: RequestOptions) =>
      request('forgetSharedMemory', { path: { memoryId } }, options),
    /** Publishes a note waiting in the review queue, or rejects it. */
    decideSharedMemory: (memoryId: Id, body: DecideSharedMemoryRequest, options?: RequestOptions) =>
      request('decideSharedMemory', { path: { memoryId }, body }, options),
    // @gen:client
  }),
});
