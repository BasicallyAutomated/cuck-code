/**
 * Notifications: creating them (the `notify` hook: store, push live as `notification.created`, enqueue the
 * delivery channels) and the center's endpoints (list, count, mark read). Every read runs in the user's tenant
 * transaction: row-level security limits it to their own notifications in the current organisation. Local mode
 * (SQLite) has no row-level security and one person: the reads also name the person and their organisation
 * (`own`), so the same rule holds by predicate. Its channel set has no mail (server/core/notification-channels.ts):
 * a notification there is the in-app center, its `notification.created` event, a desktop OS notification when the
 * desktop app launched the engine (./desktop.ts, L.21) and, when the app is linked to a hub, an `attention` row in
 * the link's outbox in this same transaction (../activity-recording/attention.ts).
 */
import { randomUUID } from 'node:crypto';
import type { Expression, ExpressionBuilder, Kysely, SqlBool } from 'kysely';
import type {
  AppNotification,
  CursorPage,
  MarkNotificationsReadRequest,
  NotificationCount,
  PageQuery,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { keysetPage } from '../../core/db/paging.ts';
import type { NewNotification } from '../../core/events.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { forwardNotification } from '../activity-recording/attention.ts';
import { NOTIFICATION_CHANNELS } from './channels.ts';
import {
  NOTIFICATION_COLUMNS,
  notificationsDb,
  toNotification,
  type NotificationsDb,
  type NotificationsSchema,
} from './repo.ts';

export const DELIVER_JOB = 'notifications.deliver';

/** The set core assembles (email in the old hosted build, then any module's: push), then this module's own (none ship). */
const channelsOf = (services: AppServices) => [...services.hooks.notificationChannels(), ...NOTIFICATION_CHANNELS];

export interface DeliverPayload {
  readonly notificationId: string;
  readonly channel: string;
}

/** The `notify` hook: one notification for one user, in the caller's transaction. */
export async function notify(
  db: Kysely<CoreTables>,
  input: NewNotification,
  services: AppServices,
): Promise<AppNotification> {
  const id = randomUUID();
  const createdAt = services.now();
  // No `returning`: the row may be someone else's, which this transaction cannot read back.
  await notificationsDb(db)
    .insertInto('notifications')
    .values({
      id,
      user_id: input.userId,
      org_id: input.orgId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      actor_id: input.actorId ?? null,
      conversation_id: input.conversationId ?? null,
      message_id: input.messageId ?? null,
      subject: input.subject === undefined ? null : JSON.stringify(input.subject),
      created_at: createdAt,
      read_at: null,
    })
    .execute();
  const notification: AppNotification = {
    id,
    kind: input.kind,
    title: input.title,
    body: input.body,
    createdAt: createdAt.toISOString(),
    readAt: null,
    ...(input.actorId === undefined ? {} : { actorId: input.actorId }),
    ...(input.conversationId === undefined ? {} : { conversationId: input.conversationId }),
    ...(input.messageId === undefined ? {} : { messageId: input.messageId }),
    ...(input.subject === undefined ? {} : { subject: input.subject }),
  };
  await services.hooks.publishRealtime(
    db,
    input.orgId === null ? { users: [input.userId] } : { users: [input.userId], org: input.orgId },
    { type: 'notification.created', notification },
  );
  // L.21: the item travels to a linked hub (its web push) with the notification, or not at all.
  await forwardNotification(db, notification);
  for (const channel of channelsOf(services)) {
    if (!channel.enabled(services)) continue;
    const payload: DeliverPayload = { notificationId: id, channel: channel.id };
    await enqueue(db, DELIVER_JOB, payload, { dedupeKey: `${id}:${channel.id}` });
  }
  return notification;
}

/** Whose notifications a request reads: the person, in their current organisation (or org-less ones). */
export interface Reader {
  readonly userId: string;
  readonly orgId: string | null;
}

/**
 * The reader's own rows, by predicate: what row-level security selects on the old hosted database (where it is said twice), and
 * the only rule on SQLite.
 */
const own =
  (reader: Reader) =>
  (eb: ExpressionBuilder<NotificationsSchema, 'notifications'>): Expression<SqlBool> =>
    eb.and([
      eb('user_id', '=', reader.userId),
      reader.orgId === null
        ? eb('org_id', 'is', null)
        : eb.or([eb('org_id', 'is', null), eb('org_id', '=', reader.orgId)]),
    ]);

export async function listNotifications(
  db: NotificationsDb,
  reader: Reader,
  query: PageQuery,
): Promise<CursorPage<AppNotification>> {
  return keysetPage(
    query,
    [
      { ref: 'created_at', kind: 'timestamp' },
      { ref: 'id', kind: 'uuid' },
    ],
    (slice) =>
      db
        .selectFrom('notifications')
        .select(NOTIFICATION_COLUMNS)
        .where(own(reader))
        .where(slice.where)
        .orderBy(slice.order)
        .limit(slice.limit)
        .execute(),
    (row) => [row.created_at, row.id],
    toNotification,
  );
}

export async function countUnread(db: NotificationsDb, reader: Reader): Promise<NotificationCount> {
  const row = await db
    .selectFrom('notifications')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where(own(reader))
    .where('read_at', 'is', null)
    .executeTakeFirstOrThrow();
  return { unreadCount: row.count };
}

/** Marks some (unknown ids are ignored) or all read; answers the unread count after. */
export async function markRead(
  db: NotificationsDb,
  services: AppServices,
  reader: Reader,
  request: MarkNotificationsReadRequest,
): Promise<NotificationCount> {
  const ids = 'ids' in request ? request.ids.filter(isUuid) : null;
  if (ids === null || ids.length > 0) {
    let update = db
      .updateTable('notifications')
      .set({ read_at: services.now() })
      .where(own(reader))
      .where('read_at', 'is', null);
    if (ids !== null) update = update.where('id', 'in', ids);
    await update.execute();
  }
  return countUnread(db, reader);
}

/** The `notifications.deliver` job: one notification on one channel (system scope: the job has no tenant). */
export async function deliver(services: AppServices, payload: DeliverPayload): Promise<void> {
  const channel = channelsOf(services).find((candidate) => candidate.id === payload.channel);
  if (!channel?.enabled(services)) return;
  const db = notificationsDb(services.db);
  const row = await db
    .selectFrom('notifications')
    .innerJoin('users', 'users.id', 'notifications.user_id')
    .select([
      ...NOTIFICATION_COLUMNS.map((column) => `notifications.${column}` as const),
      'notifications.user_id',
      'notifications.org_id',
      'users.email',
      'users.display_name',
    ])
    .where('notifications.id', '=', payload.notificationId)
    .executeTakeFirst();
  // Gone (the user or the notification was deleted) or already read: nothing to deliver.
  if (row?.read_at !== null) return;
  // A module may keep a user's kind off a channel (push: their notification preferences).
  if (!(await services.hooks.channelAllowed({ userId: row.user_id, kind: row.kind }, channel.id))) return;
  await channel.deliver(
    toNotification(row),
    { userId: row.user_id, email: row.email, displayName: row.display_name, orgId: row.org_id },
    services,
  );
}
