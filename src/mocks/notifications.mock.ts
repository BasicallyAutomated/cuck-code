/**
 * Stub data for the in-app notification center (GET /v1/notifications …). ALL notification mock data lives
 * here. Ascending by (createdAt, id) like every collection; the newest few are unread.
 */
import type { AppNotification, CursorPage, NotificationCount } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { wholePage, type SortKey } from './paginate.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE = 60_000;
const at = (minutesAgo: number) => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE).toISOString();

/** Oldest first. */
const NOTIFICATIONS: readonly AppNotification[] = [
  {
    id: 'ntf-001',
    kind: 'system',
    title: 'Welcome to {appName}',
    body: 'Your workspace is ready. Start a conversation whenever you like.',
    createdAt: at(9 * 24 * 60),
    readAt: at(9 * 24 * 60 - 5),
  },
  {
    id: 'ntf-002',
    kind: 'message',
    title: 'Sam Rivera',
    body: 'Sent you the notes from Tuesday.',
    createdAt: at(26 * 60),
    readAt: at(25 * 60),
    actorId: 'person-sam',
  },
  {
    id: 'ntf-003',
    kind: 'reaction',
    title: 'Alex Chen reacted to your message',
    body: '👍 "Let us ship it on Friday."',
    createdAt: at(3 * 60),
    readAt: null,
    actorId: 'person-alex',
  },
  {
    id: 'ntf-004',
    kind: 'mention',
    title: 'Jordan Okafor mentioned you',
    body: '@Robin could you take a look at the draft?',
    createdAt: at(40),
    readAt: null,
    actorId: 'person-jordan',
  },
];

export const notificationKey = (item: AppNotification): SortKey => [item.createdAt, item.id];

export const listNotificationsMock = {
  populated: wholePage(NOTIFICATIONS),
  empty: wholePage<AppNotification>([]),
  error: apiError('unavailable', 'Notification service unavailable.', 'mock-req-list-notifications', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<CursorPage<AppNotification>>;

export const notificationCountMock = {
  populated: { unreadCount: NOTIFICATIONS.filter((item) => item.readAt === null).length },
  empty: { unreadCount: 0 },
  error: apiError('unavailable', 'Notification service unavailable.', 'mock-req-count-notifications', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<NotificationCount>;

export const markNotificationsReadMutation = {
  success: { unreadCount: 0 },
  error: apiError('server', 'Could not mark notifications read.', 'mock-req-read-notifications', true),
} satisfies MockMutationVariants<NotificationCount>;

export function createNotificationMocks() {
  return {
    listNotifications: listNotificationsMock,
    getNotificationCount: notificationCountMock,
    markNotificationsRead: markNotificationsReadMutation,
  };
}
