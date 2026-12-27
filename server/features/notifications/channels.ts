/**
 * Delivery channels: where a notification goes besides the in-app center (which is the table itself). `notify`
 * enqueues one `notifications.deliver` job per enabled channel in the caller's transaction, so delivery happens
 * after commit, off the request, with the job queue's retries; a channel's `deliver` must therefore be idempotent
 * enough to run twice (at-least-once).
 *
 * The channels come from the set core assembles (server/core/notification-channels.ts): email there is one optional
 * channel, offered in the old hosted build only, and a module with its own tables adds its channel through the
 * `notificationChannels` hook (the push module does), gated per user with `channelAllowed`
 * (src/api/contract/push.ts › NotificationPreferences). This module never sends mail itself (L.3), so it runs where
 * there is none. Add a channel with no tables of its own (Slack, SMS…) as an entry below: an id, `enabled`
 * (configuration: a channel without credentials is off) and `deliver`. Recipe: docs/backend/README.md ›
 * Notifications.
 */
import type { NotificationChannel } from '../../core/events.ts';
import { desktopChannel } from './desktop.ts';

export type { NotificationChannel, Recipient } from '../../core/events.ts';

/**
 * This module's own channels, delivered after the set's (email is core's, push is the push module's): the desktop
 * OS notification (L.21, ./desktop.ts), on only where the desktop app launched the local engine.
 */
export const NOTIFICATION_CHANNELS: readonly NotificationChannel[] = [desktopChannel];
