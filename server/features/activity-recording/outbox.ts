/**
 * The local app's outbox producers (P.8 and P.15, the app halves; L.21's attention rows): every row a LINKED app keeps
 * for its hub goes through `enqueueActivityRow`, in the producer's own transaction, with the producer's own dedupe key
 * (`ledger:<ledger row id>`, `insight:<event>`, `attention:<item>`), so a producer that runs again (a relaunch's sweep,
 * a retried hook) adds nothing, and a rolled-back write leaves nothing. An app that is not linked keeps nothing.
 *
 * The rules are one replaceable table (`activitySeams`), like the ledger's: verify-local-outbox-rows weakens ONE (a
 * mutant) and proves its check catches it. Production never changes them; `resetActivitySeams()` puts them back.
 */
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { enqueueLinkRow } from '../../core/link/outbox.ts';
import { loadLink } from '../app-link/repo.ts';

export type ActivityRowKind = 'spend' | 'insight' | 'attention';

export interface ActivityRow {
  /**
   * Accounts phase 4b: the link whose hub the row is for (the link of the job it names); none: the primary link. A
   * link no longer here keeps nothing: a row naming one hub's job never goes to another hub.
   */
  readonly linkId?: string;
  readonly kind: ActivityRowKind;
  readonly occurredAt: Date;
  readonly payload: unknown;
  /** The event's own identity (`<ledger row id>`, `tool:<turn>:<call>`): the dedupe key is made from it. */
  readonly eventId: string;
}

export interface ActivitySeams {
  /** Runs the row's write in the producer's transaction `trx` (always: the write IS in it). */
  within(trx: Kysely<CoreTables>, write: (db: Kysely<CoreTables>) => Promise<boolean>): Promise<boolean>;
  /** The outbox dedupe key of an event: one per event, never one per attempt. */
  dedupeKey(kind: ActivityRowKind, eventId: string): string;
  /** Whether attention items are forwarded over the link (always). */
  forwardAttention(): boolean;
  /** Whether an insight row of a project linked to a hub job names the job and its business (always; P.15). */
  stampJob(): boolean;
  /** P.15: whether a test command is also recognised from the structured report in its output (always). */
  structuredTestSignal(): boolean;
  /** C4d.2: whether a lane merge is kept as a change mark the moment it happens, so it outlives a relaunch (always). */
  keepMergeAtMerge(): boolean;
}

function realSeams(): ActivitySeams {
  return {
    within: (trx, write) => write(trx),
    dedupeKey: (kind, eventId) => `${kind === 'spend' ? 'ledger' : kind}:${eventId}`.slice(0, 200),
    forwardAttention: () => true,
    stampJob: () => true,
    structuredTestSignal: () => true,
    keepMergeAtMerge: () => true,
  };
}

export const activitySeams: ActivitySeams = realSeams();

export function resetActivitySeams(): void {
  Object.assign(activitySeams, realSeams());
}

/** Whether this database holds the app link's tables (local mode with the app-link module). */
async function linkTables(db: Kysely<CoreTables>): Promise<boolean> {
  const { rows } = await sql<{ n: number }>`
    select count(*) as n from sqlite_master where type = 'table' and name in ('app_links', 'link_outbox')`.execute(db);
  return (rows[0]?.n ?? 0) === 2;
}

/**
 * Keeps `row` for the linked hub in `db`'s transaction; false when the app is not linked (nothing is kept) or when
 * the event is already kept.
 */
export async function enqueueActivityRow(db: Kysely<CoreTables>, row: ActivityRow): Promise<boolean> {
  if (row.kind === 'attention' && !activitySeams.forwardAttention()) return false;
  return activitySeams.within(db, async (handle) => {
    if (!(await linkTables(handle))) return false;
    const link = row.linkId === undefined ? await loadLink(handle) : await loadLink(handle, row.linkId);
    if (link === undefined) return false;
    return enqueueLinkRow(handle, link.install_id, {
      kind: row.kind,
      occurredAt: row.occurredAt,
      payload: row.payload,
      dedupeKey: activitySeams.dedupeKey(row.kind, row.eventId),
    });
  });
}

/** When this app was linked (rows since then are the hub's), or null when it is not linked. */
export async function linkedSince(db: Kysely<CoreTables>): Promise<Date | null> {
  if (!(await linkTables(db))) return null;
  const link = await loadLink(db);
  if (link === undefined) return null;
  return link.paired_at instanceof Date ? link.paired_at : new Date(link.paired_at);
}
