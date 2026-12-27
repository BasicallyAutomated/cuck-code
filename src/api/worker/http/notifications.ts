/** Notifications over HTTP. */
import * as z from 'zod';
import type { NotificationKind, notificationsApi } from '../../contract/index.ts';
import { count, cursorPageSchema, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const KINDS = [
  'mention',
  'reply',
  'reaction',
  'message',
  'system',
  'assignment',
  'review',
  'invite',
] as const satisfies readonly NotificationKind[];

export const notificationSubjectSchema = z
  .object({ kind: z.string().min(1), id, parentId: id.exactOptional() })
  .readonly();

export const notificationSchema = z
  .object({
    id,
    kind: z.enum(KINDS),
    title: z.string(),
    body: z.string(),
    createdAt: timestamp,
    readAt: timestamp.nullable(),
    actorId: id.exactOptional(),
    conversationId: id.exactOptional(),
    messageId: id.exactOptional(),
    subject: notificationSubjectSchema.exactOptional(),
  })
  .readonly();

export const notificationPageSchema = cursorPageSchema(notificationSchema);

export const notificationCountSchema = z.object({ unreadCount: count }).readonly();

export const markNotificationsReadRequestSchema = z.union([
  z.object({ ids: z.array(id).readonly() }).readonly(),
  z.object({ all: z.literal(true) }).readonly(),
]);

export const notificationsHttp = {
  listNotifications: notificationPageSchema,
  getNotificationCount: notificationCountSchema,
  markNotificationsRead: notificationCountSchema,
} satisfies HttpRoutesFor<typeof notificationsApi>;
