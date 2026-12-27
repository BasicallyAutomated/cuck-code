/**
 * The notification-channel set: where a notification goes besides the in-app center (the notifications module's
 * table). Core assembles it once per app (`services.hooks.notificationChannels()`): every module's own, through the
 * `notificationChannels` hook. The app sends no mail and has no web push of its own (L.11: the mail transport and
 * the push module are archived on archive/server-mode); desktop notifications and the linked hub's push are L.21's.
 *
 * The notifications module reads only this set (server/features/notifications/service.ts). A channel's `deliver`
 * runs as a job after commit, at least once: make it safe to run twice.
 */
import type { NotificationChannel } from './events.ts';
import type { ServerModule } from './module.ts';

/** The channels a configuration offers: every module's own. */
export function notificationChannelSet(modules: readonly ServerModule[]): readonly NotificationChannel[] {
  return modules.flatMap((module) => module.hooks?.notificationChannels ?? []);
}
