/**
 * Attention items (L.21): what waits on the person or should reach them while they are not looking. Each one becomes
 * a desktop OS notification (../notifications/desktop.ts) and, when the app is linked, an `attention` row for the
 * hub's web push (C1e.11):
 *
 *  - every in-app notification (an approval waiting, a question, a review), in the notification's own transaction;
 *  - a session turn that ended: `finished` when it is done, `failure` when it failed (stopped and interrupted turns
 *    were the person's own doing, or a drain the next launch resumes, and say nothing).
 */
import type { AgentSession, Turn } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import { APPROVAL_SUBJECT_KIND, type AppNotification } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { enqueueActivityRow } from './outbox.ts';
import { attentionPayload, type AttentionCategory, type AttentionPayload } from './payloads.ts';

/** The attention inbox's own items (questions an agent asks, the supervisor's notes: server/features/attention). */
const ATTENTION_SUBJECT_KIND = 'attention';

export function attentionCategoryOf(notification: Pick<AppNotification, 'kind' | 'subject'>): AttentionCategory {
  const subject = notification.subject?.kind;
  if (subject === APPROVAL_SUBJECT_KIND) return 'approval';
  if (subject === ATTENTION_SUBJECT_KIND) return 'question';
  if (notification.kind === 'review' || notification.kind === 'assignment') return 'review';
  return 'notice';
}

/** The attention item an in-app notification is. */
export function notificationAttention(notification: AppNotification): AttentionPayload {
  const ref =
    notification.subject !== undefined
      ? { kind: notification.subject.kind, id: notification.subject.id }
      : notification.conversationId !== undefined
        ? { kind: 'conversation', id: notification.conversationId }
        : null;
  return attentionPayload({
    category: attentionCategoryOf(notification),
    title: notification.title,
    body: notification.body,
    ref,
    notificationId: notification.id,
    at: notification.createdAt,
  });
}

/** Forwards an in-app notification over the link, in the notification's own transaction `db`. */
export function forwardNotification(db: Kysely<CoreTables>, notification: AppNotification): Promise<boolean> {
  return enqueueActivityRow(db, {
    kind: 'attention',
    occurredAt: new Date(notification.createdAt),
    payload: notificationAttention(notification),
    eventId: `notification:${notification.id}`,
  });
}

/** The attention item a session turn's end is, or null when it says nothing. */
export function turnAttention(
  session: Pick<AgentSession, 'id' | 'title'>,
  turn: Turn,
  at: Date,
): AttentionPayload | null {
  if (turn.status !== 'done' && turn.status !== 'failed') return null;
  const failed = turn.status === 'failed';
  return attentionPayload({
    category: failed ? 'failure' : 'finished',
    title: failed ? `A turn failed in "${session.title}"` : `Work finished in "${session.title}"`,
    body: failed ? 'The agent stopped with an error. Open the session to see what happened.' : 'The agent replied.',
    ref: { kind: 'session', id: session.id },
    notificationId: null,
    at: at.toISOString(),
  });
}

/** Forwards a turn's end over the link (once per turn). */
export function forwardTurnEnd(db: Kysely<CoreTables>, turn: Turn, item: AttentionPayload): Promise<boolean> {
  return enqueueActivityRow(db, {
    kind: 'attention',
    occurredAt: new Date(item.at),
    payload: item,
    eventId: `turn:${turn.id}`,
  });
}
