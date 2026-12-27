/**
 * Where inbox items come from, filed idempotently each time the person's inbox is read (and by the sweep):
 *   - approvals: read through the approvals service (`listApprovals`), never its tables; an approval decided
 *     elsewhere leaves the inbox at the next sync;
 *   - sessions: a permission prompt waiting, a parked session, and a session whose latest turn finished or failed
 *     (one item per session, re-opened by a later turn, never by a finish while a failure is unread; read
 *     incrementally from a per-person high-water mark that only a committed sync advances). A
 *     turn's status is the session module's; its rows are the person's own through row-level security.
 * Batched questions file their own item when they are asked (./questions.ts). A run or an automation files through
 * `fileItem` with its own source when its lane lands.
 */
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { approvalsDb } from '../approvals/repo.ts';
import { listApprovals, viewerOf } from '../approvals/service.ts';
import type { SessionTables } from '../sessions/store.ts';
import type { AttentionTables } from './repo.ts';
import { fileItem, resolveMissing, type Owner } from './service.ts';
import { ATTENTION_RULES, FINISHED_WINDOW_DAYS, type AttentionRules } from './rules.ts';

const DAY_MS = 86_400_000;
const APPROVAL_PAGE = 100;

export interface SyncCounts {
  readonly filed: number;
  readonly resolved: number;
}

/** The pending approvals assigned to the person become items; decided ones leave. */
export async function syncApprovals(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  rules: AttentionRules = ATTENTION_RULES,
): Promise<SyncCounts> {
  if (principal.org === null) return { filed: 0, resolved: 0 };
  const owner: Owner = { userId: principal.userId, orgId: principal.org.id };
  const page = await listApprovals(approvalsDb(db), viewerOf(principal), {
    state: 'pending',
    assignee: 'me',
    limit: APPROVAL_PAGE,
  });
  let filed = 0;
  const open = new Set<string>();
  for (const approval of page.data) {
    const key = `approval:${approval.id}`;
    open.add(key);
    const result = await fileItem(
      db,
      services,
      owner,
      {
        kind: 'permission',
        dedupeKey: key,
        // An approval belongs to the organisation, not to one project: the item names the organisation.
        projectId: principal.org.id,
        source: { kind: 'run', runId: approval.run?.id ?? approval.id },
        title: approval.title,
        partId: approval.id,
        urgency: approval.risk === 'low' ? 'normal' : 'high',
        // The approvals module already notifies its assignee (and the push channel carries it): no second push.
        push: false,
      },
      rules,
    );
    if (result.created) filed += 1;
  }
  // Only a complete page may say an approval is gone: with more than a page pending, an older one is merely unseen.
  const resolved =
    rules.resolveDecided && page.nextCursor === null ? await resolveMissing(db, services, owner, 'approval:', open) : 0;
  return { filed, resolved };
}

/** What sessions the person has become items: a permission waiting, a parked session, a turn that finished or failed. */
export async function syncSessions(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  rules: AttentionRules = ATTENTION_RULES,
): Promise<SyncCounts> {
  const handle = db.$extendTables<SessionTables & AttentionTables>();
  const inOrg = (row: { readonly org_id: string | null }): boolean => row.org_id === owner.orgId;
  let filed = 0;

  const pending = (
    await handle
      .selectFrom('agent_pending as p')
      .innerJoin('agent_sessions as s', 's.id', 'p.session_id')
      .select([
        'p.id as id',
        'p.part as part',
        's.id as session_id',
        's.title as title',
        's.project_id as project_id',
        's.org_id as org_id',
      ])
      .where('p.status', '=', 'pending')
      .where('p.kind', '=', 'permission')
      .execute()
  ).filter(inOrg);
  const permissions = new Set<string>();
  for (const row of pending) {
    const key = `permission:${row.id}`;
    permissions.add(key);
    const partId = (row.part as { readonly id?: unknown } | null)?.id;
    const result = await fileItem(
      db,
      services,
      owner,
      {
        kind: 'permission',
        dedupeKey: key,
        projectId: row.project_id,
        source: { kind: 'session', sessionId: row.session_id },
        title: `Permission needed: ${row.title === '' ? 'a session' : row.title}`,
        partId: typeof partId === 'string' ? partId : row.id,
        urgency: 'high',
        push: true,
      },
      rules,
    );
    if (result.created) filed += 1;
  }

  const parked = (
    await handle
      .selectFrom('agent_sessions as s')
      .select(['s.id as id', 's.title as title', 's.project_id as project_id', 's.org_id as org_id'])
      .where('s.status', '=', 'parked')
      .where('s.parent_id', 'is', null)
      .execute()
  ).filter(inOrg);
  const parkedKeys = new Set<string>();
  for (const row of parked) {
    const key = `parked:${row.id}`;
    parkedKeys.add(key);
    const result = await fileItem(
      db,
      services,
      owner,
      {
        kind: 'parked',
        dedupeKey: key,
        projectId: row.project_id,
        source: { kind: 'session', sessionId: row.id },
        title: `Waiting for you: ${row.title === '' ? 'a session' : row.title}`,
        partId: null,
        urgency: 'normal',
        push: true,
      },
      rules,
    );
    if (result.created) filed += 1;
  }

  filed += await syncFinishedSessions(db, services, owner, rules);
  const resolved =
    (await resolveMissing(db, services, owner, 'permission:', permissions)) +
    (await resolveMissing(db, services, owner, 'parked:', parkedKeys));
  return { filed, resolved };
}

/**
 * How far each person's finished turns have been filed, in this process: the newest `agent_turns.updated_at` already
 * seen (the next sync reads only turns at or after it). Empty after a restart, so the first sync reads the whole
 * window once; filing is idempotent, so reading a turn twice changes nothing.
 */
const finishedMarks = new Map<string, Date>();
/** People whose per-turn items (the old `turn:<id>` keys, one per turn) were folded into per-session items. */
const folded = new Set<string>();
const ownerKey = (owner: Owner): string => `${owner.userId}:${owner.orgId ?? ''}`;
/** Sessions filed per batch before the sync gives the event loop back (SQLite runs on it). */
const SESSION_BATCH = 25;
const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** Forgets the high-water marks (tests). */
export function resetFinishedMarks(): void {
  finishedMarks.clear();
  folded.clear();
}

/**
 * The turns that finished or failed since the last sync become ONE item per session (`finished:<sessionId>`), for
 * the session's newest such turn: a later turn re-opens it (unread again, its title and kind follow the new turn),
 * filing the same turn again changes nothing. Reads only turns updated since this person's high-water mark, and
 * yields between batches, so a long history costs one read of what is new.
 */
async function syncFinishedSessions(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  rules: AttentionRules,
): Promise<number> {
  const handle = db.$extendTables<SessionTables & AttentionTables>();
  const key = ownerKey(owner);
  const windowStart = new Date(services.now().getTime() - FINISHED_WINDOW_DAYS * DAY_MS);
  const mark = finishedMarks.get(key);
  const since = mark !== undefined && mark > windowStart ? mark : windowStart;
  // A request's transaction may still roll back: only a sync that commits as it goes (the badge's, the sweep's)
  // records how far it got. A sync inside a transaction reads from the last committed mark again (idempotent).
  const commits = !db.isTransaction;
  if (!folded.has(key)) {
    // One item per session replaces one per turn: the per-turn items still open are done (history keeps them),
    // except a failure the person has not read yet, which stays until they have.
    await handle
      .updateTable('attention_items')
      .set({ status: 'done', resolved_at: services.now() })
      .where('user_id', '=', owner.userId)
      .where('status', '=', 'open')
      .where('dedupe_key', 'like', 'turn:%')
      .where((eb) => eb.or([eb('urgency', '!=', 'high'), eb('read_at', 'is not', null)]))
      .execute();
    if (commits) folded.add(key);
  }
  const turns = await handle
    .selectFrom('agent_turns as t')
    .innerJoin('agent_sessions as s', 's.id', 't.session_id')
    .select([
      't.id as id',
      't.status as status',
      't.updated_at as updated_at',
      's.id as session_id',
      's.title as title',
      's.project_id as project_id',
      's.org_id as org_id',
    ])
    .where('t.status', 'in', ['done', 'failed', 'interrupted'])
    .where('t.rewound_at', 'is', null)
    .where('t.updated_at', '>=', since)
    .where('s.parent_id', 'is', null)
    .orderBy('t.updated_at', 'asc')
    .orderBy('t.started_at', 'asc')
    .execute();
  // Each session's newest finished turn, and its newest failed one (rows come oldest first: later ones replace).
  type Row = (typeof turns)[number];
  const latest = new Map<string, { last: Row; failure: Row | null }>();
  let newest = mark;
  for (const row of turns) {
    if (newest === undefined || row.updated_at > newest) newest = row.updated_at;
    if (row.org_id !== owner.orgId) continue;
    const failure = row.status === 'done' ? (latest.get(row.session_id)?.failure ?? null) : row;
    latest.set(row.session_id, { last: row, failure });
  }
  let filed = 0;
  let inBatch = 0;
  for (const { last, failure } of latest.values()) {
    const result = await fileSessionFinish(db, services, owner, rules, last, failure);
    if (result) filed += 1;
    inBatch += 1;
    // A yield inside a transaction would hold SQLite's writer across a turn of the event loop: only a sync that
    // commits as it goes gives the loop back.
    if (inBatch >= SESSION_BATCH && commits) {
      inBatch = 0;
      await yieldToLoop();
    }
  }
  if (newest !== undefined && commits) finishedMarks.set(key, newest);
  return filed;
}

/** A finished turn, as the sync reads it. */
interface FinishedTurn {
  readonly id: string;
  readonly status: string;
  readonly updated_at: Date;
  readonly session_id: string;
  readonly title: string;
  readonly project_id: string;
}

/** The session item a turn files: a failure is urgent and pushed, a finish is a review. */
function finishSpec(row: FinishedTurn): Parameters<typeof fileItem>[3] & { readonly partId: string } {
  const failed = row.status !== 'done';
  const name = row.title === '' ? 'A session' : row.title;
  return {
    // The contract has no "failed" or "finished" kind: a failure is the harness's finding, a finish is a review.
    kind: failed ? 'supervisor' : 'review',
    dedupeKey: `finished:${row.session_id}`,
    projectId: row.project_id,
    source: { kind: 'session', sessionId: row.session_id },
    title: failed ? `${name} stopped with a failure` : `${name} finished`,
    partId: row.id,
    urgency: failed ? 'high' : 'normal',
    push: failed,
  };
}

/**
 * Files (or re-opens) a session's finished item: new → filed; the item for an earlier turn → re-opened for this
 * one; already this turn → nothing. A failure is never hidden by a finish after it: a failure newer than the item's
 * turn is filed even when a later turn finished in the same sync, and an open, unread failure is not replaced by a
 * finish until the person has read it. True when it was filed or re-opened.
 */
async function fileSessionFinish(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  rules: AttentionRules,
  last: FinishedTurn,
  failure: FinishedTurn | null,
): Promise<boolean> {
  const handle = db.$extendTables<AttentionTables & SessionTables>();
  const existing = rules.dedupe
    ? await handle
        .selectFrom('attention_items')
        .select(['id', 'part_id', 'urgency', 'status', 'read_at'])
        .where('user_id', '=', owner.userId)
        .where('dedupe_key', '=', `finished:${last.session_id}`)
        .executeTakeFirst()
    : undefined;
  if (failure !== null && failure.id !== last.id && existing?.part_id !== failure.id) {
    // Is the failure newer than the turn the item already shows? Then the person has not seen it.
    const shown =
      existing?.part_id === undefined || existing.part_id === null
        ? undefined
        : await handle
            .selectFrom('agent_turns')
            .select('updated_at')
            .where('id', '=', existing.part_id)
            .executeTakeFirst();
    if (existing === undefined || shown === undefined || failure.updated_at > shown.updated_at) {
      return fileOrReopen(db, services, owner, rules, existing, finishSpec(failure));
    }
  }
  const spec = finishSpec(last);
  const unreadFailure = existing?.status === 'open' && existing.read_at === null && existing.urgency === 'high';
  if (unreadFailure && spec.urgency !== 'high') return false;
  return fileOrReopen(db, services, owner, rules, existing, spec);
}

async function fileOrReopen(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  rules: AttentionRules,
  existing: { readonly id: string; readonly part_id: string | null } | undefined,
  spec: Parameters<typeof fileItem>[3] & { readonly partId: string },
): Promise<boolean> {
  const handle = db.$extendTables<AttentionTables>();
  if (existing === undefined) return (await fileItem(db, services, owner, spec, rules)).created;
  if (existing.part_id === spec.partId) return false;
  await handle
    .updateTable('attention_items')
    .set({
      kind: spec.kind,
      title: spec.title.slice(0, 300),
      part_id: spec.partId,
      urgency: spec.urgency,
      status: 'open',
      read_at: null,
      resolved_at: null,
      created_at: services.now(),
    })
    .where('id', '=', existing.id)
    .execute();
  if (spec.push) {
    await services.hooks.notify(db, {
      userId: owner.userId,
      orgId: owner.orgId,
      kind: 'review',
      title: 'Needs your attention',
      body: spec.title,
      subject: { kind: 'attention', id: existing.id },
    });
  }
  return true;
}

/** Everything the inbox reads: approvals, then sessions. */
export async function syncInbox(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  rules: AttentionRules = ATTENTION_RULES,
): Promise<SyncCounts> {
  const owner: Owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const approvals = await syncApprovals(db, services, principal, rules);
  const sessions = await syncSessions(db, services, owner, rules);
  return { filed: approvals.filed + sessions.filed, resolved: approvals.resolved + sessions.resolved };
}
