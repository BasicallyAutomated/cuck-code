import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/**
 * The notification-channel set and the preference shapes (were in ./push.ts, removed in L.11): the server's
 * notifications module reads them (server/core/notification-channels.ts).
 */
/** Where a notification can reach the user: the in-app center, a push (web or mobile), an email. */
export const NOTIFICATION_CHANNELS = ['inApp', 'push', 'email'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** Per channel, on or off. */
export type NotificationChannels = Readonly<Record<NotificationChannel, boolean>>;

/**
 * One kind's preference. `kind` is a core `NotificationKind` (`mention`) or a feature's manifest notification kind id
 * (`projects.assignment`); the server answers every kind it knows, with its defaults where the user chose nothing.
 */
export interface NotificationKindPreference {
  readonly kind: string;
  readonly channels: NotificationChannels;
}

/** The user's notification preferences. A kind the client shows but the server omits uses the client's defaults. */
export interface NotificationPreferences {
  readonly kinds: readonly NotificationKindPreference[];
}

/** One kind's change: the channels given change, the others keep their value. */
export interface NotificationKindPatch {
  readonly kind: string;
  readonly channels: Partial<NotificationChannels>;
}

/** Change some kinds' channels; kinds left out keep theirs. Answers the whole result. */
export interface UpdateNotificationPreferencesRequest {
  readonly kinds: readonly NotificationKindPatch[];
}

// @gen:types

/** What a notification is about (features own their kinds; the notification center groups and labels by it). */
export type NotificationKind =
  | 'mention'
  | 'reply'
  | 'reaction'
  | 'message'
  | 'system'
  /** Something was assigned or delegated to the user, or the user's delegated work moved on. */
  | 'assignment'
  /** Someone (a person or an agent) asks the user to review their work, or answered the user's request. */
  | 'review'
  /** The user was invited to an organisation. */
  | 'invite';

/**
 * What a notification is about beyond chat: a feature's item (`kind` is the feature's own word, `task`, and
 * `parentId` its container, the project). The feature that declares a manifest notification kind with this
 * `subject` opens it (src/app/features/manifest.ts › FeatureNotificationKind); with that feature removed, the
 * notification still lists, it just opens nothing.
 */
export interface NotificationSubject {
  readonly kind: string;
  readonly id: Id;
  readonly parentId?: Id;
}

/** One item of the in-app notification center. Text fields are data, rendered as-is. */
export interface AppNotification {
  readonly id: Id;
  readonly kind: NotificationKind;
  readonly title: string;
  readonly body: string;
  readonly createdAt: IsoTimestamp;
  /** Null while unread. */
  readonly readAt: IsoTimestamp | null;
  /** The person who caused it (a mention's author), when there is one. */
  readonly actorId?: Id;
  /** Where it leads, when it is about a conversation or a message in one. */
  readonly conversationId?: Id;
  readonly messageId?: Id;
  /** Where it leads when it is about a feature's item (a task). */
  readonly subject?: NotificationSubject;
}

/** Mark some notifications read, or all of them. */
export type MarkNotificationsReadRequest = { readonly ids: readonly Id[] } | { readonly all: true };

export interface NotificationCount {
  readonly unreadCount: number;
}

export const notificationsApi = defineApi({
  endpoints: {
    /** Ascending by (createdAt, id) like every collection; the center lists newest first. */
    listNotifications: endpoint.get('/v1/notifications').query<PageQuery>().returns<CursorPage<AppNotification>>(),
    getNotificationCount: endpoint.get('/v1/notifications/count').returns<NotificationCount>(),
    /** Answers the unread count after the change. Unknown ids are ignored. */
    markNotificationsRead: endpoint
      .post('/v1/notifications/read')
      .body<MarkNotificationsReadRequest>()
      .returns<NotificationCount>(),
  },
  client: ({ request }) => ({
    listNotifications: (query: PageQuery, options?: RequestOptions) => request('listNotifications', { query }, options),
    getNotificationCount: (options?: RequestOptions) => request('getNotificationCount', {}, options),
    markNotificationsRead: (body: MarkNotificationsReadRequest, options?: RequestOptions) =>
      request('markNotificationsRead', { body }, options),
  }),
});
