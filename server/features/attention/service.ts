/**
 * The inbox itself (A2b.7): filing an item once per source, listing, the badge, read and dismissed. Where items come
 * from is ./sync.ts (approvals through their service, sessions) and ./questions.ts (batched questions). Every call
 * takes the person's tenant handle, so row-level security keeps it to their own rows in their organisation.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { AttentionItem, AttentionKind, AttentionSource } from '../../../src/api/contract/attention.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { attentionDb, toItem, type AttentionDb } from './repo.ts';
import { ATTENTION_RULES, MAX_ITEMS, type AttentionRules } from './rules.ts';

/** Whose inbox: the person, and the organisation they are working in. */
export interface Owner {
  readonly userId: string;
  readonly orgId: string | null;
}

export interface ItemSpec {
  readonly kind: AttentionKind;
  /** One per source: filing it again is one row (`approval:<id>`, `session:<id>:turn:<id>`, `batch:<id>`). */
  readonly dedupeKey: string;
  readonly projectId: string;
  readonly source: AttentionSource;
  readonly title: string;
  readonly partId: string | null;
  readonly urgency: 'normal' | 'high';
  /** Tell the person on their phone and in the bell when it is new (an approval already does, through its module). */
  readonly push: boolean;
}

export interface Filed {
  readonly id: string;
  readonly created: boolean;
}

/** Files one item; a source already in the inbox is left as it is (its read and dismissed marks stay). */
export async function fileItem(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  spec: ItemSpec,
  rules: AttentionRules = ATTENTION_RULES,
): Promise<Filed> {
  const handle = attentionDb(db);
  const id = randomUUID();
  const inserted = await handle
    .insertInto('attention_items')
    .values({
      id,
      user_id: owner.userId,
      org_id: owner.orgId,
      kind: spec.kind,
      // Without dedupe (a mutant) every filing is its own row.
      dedupe_key: rules.dedupe ? spec.dedupeKey : `${spec.dedupeKey}#${id}`,
      project_id: spec.projectId,
      source: JSON.stringify(spec.source),
      title: spec.title.slice(0, 300),
      part_id: spec.partId,
      urgency: spec.urgency,
      status: 'open',
      read_at: null,
      created_at: services.now(),
      resolved_at: null,
    })
    .onConflict((conflict) => conflict.columns(['user_id', 'dedupe_key']).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (inserted === undefined) {
    const existing = await handle
      .selectFrom('attention_items')
      .select('id')
      .where('user_id', '=', owner.userId)
      .where('dedupe_key', '=', spec.dedupeKey)
      .executeTakeFirstOrThrow();
    return { id: existing.id, created: false };
  }
  if (spec.push) {
    await services.hooks.notify(db, {
      userId: owner.userId,
      orgId: owner.orgId,
      kind: 'review',
      title: 'Needs your attention',
      body: spec.title,
      subject: { kind: 'attention', id },
    });
  }
  return { id, created: true };
}

/** Marks the open items of a source family whose source is gone (a decided approval, a permission answered) done. */
export async function resolveMissing(
  db: Kysely<CoreTables>,
  services: AppServices,
  owner: Owner,
  prefix: string,
  stillOpen: ReadonlySet<string>,
): Promise<number> {
  const handle = attentionDb(db);
  const open = await handle
    .selectFrom('attention_items')
    .select(['id', 'dedupe_key'])
    .where('user_id', '=', owner.userId)
    .where('status', '=', 'open')
    .where('dedupe_key', 'like', `${prefix}%`)
    .execute();
  const gone = open.filter((row) => !stillOpen.has(row.dedupe_key)).map((row) => row.id);
  if (gone.length === 0) return 0;
  await handle
    .updateTable('attention_items')
    .set({ status: 'done', resolved_at: services.now() })
    .where('id', 'in', gone)
    .execute();
  return gone.length;
}

export interface Badge {
  /** Open and not read: the number on the bell. */
  readonly unread: number;
  /** Open, read or not. */
  readonly open: number;
}

/** The badge: two counts in one query (the bell is polled, so it reads no rows). */
export async function badgeOf(db: AttentionDb, rules: AttentionRules = ATTENTION_RULES): Promise<Badge> {
  const row = await db
    .selectFrom('attention_items')
    .select((eb) => [eb.fn.countAll<number | string>().as('open'), eb.fn.count<number | string>('read_at').as('read')])
    .where('status', '=', 'open')
    .executeTakeFirst();
  const open = Number(row?.open ?? 0);
  return { open, unread: rules.badgeCountsUnreadOnly ? open - Number(row?.read ?? 0) : open };
}

export interface ListQuery {
  readonly state: 'open' | 'all';
  readonly kind?: AttentionKind;
}

export type InboxItem = AttentionItem & { readonly read: boolean };

export async function listItems(db: AttentionDb, query: ListQuery): Promise<InboxItem[]> {
  let select = db.selectFrom('attention_items').selectAll();
  if (query.state === 'open') select = select.where('status', '=', 'open');
  if (query.kind !== undefined) select = select.where('kind', '=', query.kind);
  const rows = await select.orderBy('created_at', 'desc').orderBy('id', 'desc').limit(MAX_ITEMS).execute();
  return rows.map(toItem);
}

/** Marks items read (some, or every open one); answers the badge after. */
export async function markRead(
  db: AttentionDb,
  services: AppServices,
  request: { readonly ids: readonly string[] } | { readonly all: true },
  rules: AttentionRules = ATTENTION_RULES,
): Promise<Badge> {
  if (rules.remember && ('all' in request || request.ids.length > 0)) {
    let update = db
      .updateTable('attention_items')
      .set({ read_at: services.now() })
      .where('read_at', 'is', null)
      .where('status', '=', 'open');
    if ('ids' in request) update = update.where('id', 'in', request.ids);
    await update.execute();
  }
  return badgeOf(db, rules);
}

/** Dismisses one item: it leaves the open list for good and stays in the history. */
export async function dismissItem(
  db: AttentionDb,
  services: AppServices,
  id: string,
  rules: AttentionRules = ATTENTION_RULES,
): Promise<Badge> {
  const row = await db.selectFrom('attention_items').select(['id', 'status']).where('id', '=', id).executeTakeFirst();
  if (row === undefined) throw notFound('That item');
  if (row.status === 'open' && rules.remember) {
    await db
      .updateTable('attention_items')
      .set({ status: 'dismissed', resolved_at: services.now(), read_at: services.now() })
      .where('id', '=', id)
      .execute();
  }
  return badgeOf(db, rules);
}
