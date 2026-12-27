/**
 * The memory bridge between this app and a linked AutoHUB (P.17, the app's half): each side recalls what the person
 * may see on the OTHER side, through a scoped read over the link, never a copy.
 *
 *  - app → hub (`hubRecall`): a session's `recall_memory` also reads the AutoHUB person's notes, through the hub's
 *    scoped connector read `memory.read` (C4e.1). The HUB decides what that person may see there (their anchors and
 *    every category's permission keys, a category DENY included); the app only asks, and lists what came back apart
 *    from its own notes. The read rides the link's generic `api.call`-style operation (owned by the link, cc193), so
 *    it sits behind `HubMemoryReader`: until that operation is wired, a linked app answers `no-transport` (said to
 *    the model as such, never as "no notes").
 *  - hub → app (`answerHubRecall`): the hub asks this app's memory (the link's `memory.recall` request) and gets only
 *    what the app's person may see, over the projects the hub may reach (a project hidden from the hub is not
 *    searched), as a connection limited to named projects reads it (no admin view).
 */
import { sql, type Kysely } from 'kysely';
import { retrieve, type Anchor } from '@cuckcode/memory';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { localPrincipal } from '../auth/local.ts';
import { callerOf } from './engine.ts';
import { engineFor } from './engine-for.ts';

/** One note as the hub's `memory.read` answers it (already filtered by the hub to what the person may see). */
export interface HubMemoryNote {
  readonly id: string;
  readonly text: string;
  readonly kind: string;
  /** The hub's category name, for display only: the hub has already applied its permission keys. */
  readonly category: string | null;
}

export interface HubMemoryReadRequest {
  readonly query: string;
  readonly limit: number;
}

export type HubRecall =
  | { readonly kind: 'notes'; readonly notes: readonly HubMemoryNote[] }
  | { readonly kind: 'unavailable'; readonly reason: 'not-linked' | 'no-transport' | 'failed' };

/** How the app reads hub memory: whether it is linked, and the scoped read itself (the link's operation). */
export interface HubMemoryReader {
  linked(services: AppServices): Promise<boolean>;
  /** Null: the link has no operation that carries `memory.read` yet. */
  read:
    | ((services: AppServices, request: HubMemoryReadRequest, signal: AbortSignal) => Promise<readonly HubMemoryNote[]>)
    | null;
}

/**
 * The real reader: linked when the app-link module runs and holds its link row (read by table, so memory imports no
 * link code: the link module plants the read itself once its `api.call` operation exists).
 */
const LINK_READER: HubMemoryReader = {
  async linked(services) {
    if (!moduleRuns(services, 'app-link')) return false;
    // Any paired hub (accounts phase 4b: the first link may be gone while another stays).
    const found = await sql<{ n: number }>`select count(*) as n from app_links`.execute(services.db);
    return (found.rows[0]?.n ?? 0) > 0;
  },
  read: null,
};

let reader: HubMemoryReader = LINK_READER;

/** Wires the link's scoped read (the link module, once its `api.call` operation exists), or a proof's stand-in. */
export function setHubMemoryReader(next: HubMemoryReader | null): void {
  reader = next ?? LINK_READER;
}

const MAX_NOTES = 20;
const MAX_TEXT = 500;

/** What the hub's answer is allowed to contain: plain short notes, capped (anything else is dropped). */
export function cleanHubNotes(raw: unknown): readonly HubMemoryNote[] {
  if (!Array.isArray(raw)) return [];
  const out: HubMemoryNote[] = [];
  for (const item of raw as unknown[]) {
    const note = item as Partial<Record<keyof HubMemoryNote, unknown>> | null;
    if (typeof note?.id !== 'string' || typeof note.text !== 'string' || note.text.trim() === '') continue;
    out.push({
      id: note.id.slice(0, 100),
      text: note.text.slice(0, MAX_TEXT),
      kind: typeof note.kind === 'string' ? note.kind.slice(0, 40) : 'fact',
      category: typeof note.category === 'string' ? note.category.slice(0, 80) : null,
    });
    if (out.length >= MAX_NOTES) break;
  }
  return out;
}

/** app → hub: the AutoHUB person's notes for `request`, or why there are none. Never throws. */
export async function hubRecall(
  services: AppServices,
  request: HubMemoryReadRequest,
  signal: AbortSignal,
): Promise<HubRecall> {
  try {
    if (!(await reader.linked(services))) return { kind: 'unavailable', reason: 'not-linked' };
    if (reader.read === null) return { kind: 'unavailable', reason: 'no-transport' };
    const notes = await reader.read(
      services,
      { query: request.query, limit: Math.min(request.limit, MAX_NOTES) },
      signal,
    );
    return { kind: 'notes', notes: cleanHubNotes(notes) };
  } catch (error) {
    services.log.warn({ err: error }, 'memory: the hub did not answer a recall');
    return { kind: 'unavailable', reason: 'failed' };
  }
}

/** The hub's `memory.recall` request (the link's request down). */
export interface HubRecallRequest {
  readonly query: string;
  readonly projectId?: string;
  readonly limit?: number;
}

export interface HubRecallAnswer {
  readonly notes: readonly {
    readonly id: string;
    readonly text: string;
    readonly kind: string;
    readonly anchor: Anchor;
  }[];
  readonly searched: string;
}

/**
 * hub → app: this app's notes for the hub's person (local mode's one person: the app is linked as theirs), over
 * `reach` only (the projects the hub may reach), as a limited connection reads them (no admin view). A project the hub may not
 * reach answers no notes. A read: usage counts do not move.
 */
export async function answerHubRecall(
  services: AppServices,
  request: HubRecallRequest,
  /** The projects the hub may reach (the link's own list: every project but the hidden ones). */
  reach: readonly string[],
): Promise<HubRecallAnswer> {
  const principal = await localPrincipal(services.db, services.now());
  const orgId = principal.org?.id;
  const searched = 'only the notes of this app’s person, over the projects shared with the hub';
  if (orgId === undefined || !moduleRuns(services, 'memory')) return { notes: [], searched };
  if (request.projectId !== undefined && !reach.includes(request.projectId)) return { notes: [], searched };
  return withTenant(services.db, { userId: principal.userId, orgId }, async (db: Kysely<CoreTables>) => {
    const recalled = await retrieve(await engineFor(db, orgId, services, {}), {
      caller: callerOf(principal, reach, { limited: true }),
      message: request.query.slice(0, 500),
      ...(request.projectId === undefined ? {} : { anchors: [{ kind: 'project', id: request.projectId } as const] }),
      limit: Math.min(Math.max(request.limit ?? 8, 1), MAX_NOTES),
      recordUsage: false,
    });
    return {
      notes: recalled.memories.map((item) => ({
        id: item.memory.id,
        text: item.memory.text,
        kind: item.memory.kind,
        anchor: item.memory.anchor,
      })),
      searched,
    };
  });
}
