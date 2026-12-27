/** The notifications module's table (./migrations) and its row ⇄ contract mapping. */
import type { Kysely } from 'kysely';
import type { AppNotification, NotificationKind, NotificationSubject } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { IdentityTables } from '../../core/db/identity.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type NotificationsTables = {
  notifications: {
    id: string;
    user_id: string;
    org_id: string | null;
    kind: NotificationKind;
    title: string;
    body: string;
    actor_id: string | null;
    conversation_id: string | null;
    message_id: string | null;
    subject: NotificationSubject | string | null;
    created_at: Date;
    read_at: Date | null;
  };
};

export type NotificationsSchema = CoreTables & IdentityTables & NotificationsTables;
export type NotificationsDb = Kysely<NotificationsSchema>;

export const notificationsDb = (db: Kysely<CoreTables>): NotificationsDb =>
  db.$extendTables<IdentityTables & NotificationsTables>();

export interface NotificationRow {
  readonly id: string;
  readonly kind: NotificationKind;
  readonly title: string;
  readonly body: string;
  readonly actor_id: string | null;
  readonly conversation_id: string | null;
  readonly message_id: string | null;
  readonly subject: NotificationSubject | string | null;
  readonly created_at: Date;
  readonly read_at: Date | null;
}

export const NOTIFICATION_COLUMNS = [
  'id',
  'kind',
  'title',
  'body',
  'actor_id',
  'conversation_id',
  'message_id',
  'subject',
  'created_at',
  'read_at',
] as const;

/** A row as the contract has it (optional fields absent, never undefined). */
export function toNotification(row: NotificationRow): AppNotification {
  const subject = typeof row.subject === 'string' ? (JSON.parse(row.subject) as NotificationSubject) : row.subject;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    createdAt: row.created_at.toISOString(),
    readAt: row.read_at === null ? null : row.read_at.toISOString(),
    ...(row.actor_id === null ? {} : { actorId: row.actor_id }),
    ...(row.conversation_id === null ? {} : { conversationId: row.conversation_id }),
    ...(row.message_id === null ? {} : { messageId: row.message_id }),
    ...(subject === null ? {} : { subject }),
  };
}
