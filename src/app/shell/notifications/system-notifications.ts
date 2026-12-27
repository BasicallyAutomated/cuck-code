/**
 * System (OS) notifications for new notifications (capability `notifications.osNotifications`), through the platform
 * adapter (`Platform.notifications`). Shown only when all of these hold: the user turned them on for this device
 * (settings), the platform granted permission, and the app is in the background (a visible app has the bell).
 * Permission is only ever asked from the settings toggle — never on load.
 */
import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { AppNotification, Id, Mute } from '../../../api/contract/index.ts';
import { readVersioned, writeVersioned } from '../../../lib/storage.ts';
import { asSafeStorage, type NotificationPermissionState, type PlatformStorage } from '../../../platform/index.ts';
import { paths } from '../../route-paths.ts';
import { useServices } from '../../services.ts';
import { muteOf, useBlockedIds, useMutes } from '../../moderation/queries.ts';

const VERSION = 1;

interface Preference {
  readonly enabled: boolean;
}

const isPreference = (value: unknown): value is Preference =>
  typeof value === 'object' && value !== null && 'enabled' in value && typeof value.enabled === 'boolean';

/** Whether the user turned system notifications on for this device (default off). */
export function readSystemNotifications(storage: PlatformStorage): boolean {
  return readVersioned(STORAGE_KEYS.systemNotifications, {
    version: VERSION,
    validate: isPreference,
    fallback: { enabled: false },
    storage: asSafeStorage(storage),
  }).enabled;
}

export function writeSystemNotifications(storage: PlatformStorage, enabled: boolean): void {
  writeVersioned(STORAGE_KEYS.systemNotifications, VERSION, { enabled } satisfies Preference, asSafeStorage(storage));
}

/** The rule, without the browser (tests feed it every combination). */
export function shouldShowSystemNotification(state: {
  readonly capability: boolean;
  readonly enabled: boolean;
  readonly permission: NotificationPermissionState;
  readonly hidden: boolean;
}): boolean {
  return state.capability && state.enabled && state.permission === 'granted' && state.hidden;
}

/** Whether a notification comes from a muted conversation or person, or a blocked person (exported for tests). */
export function silenced(notification: AppNotification, mutes: readonly Mute[], blocked: ReadonlySet<Id>): boolean {
  const { conversationId, actorId } = notification;
  if (conversationId !== undefined && muteOf(mutes, { kind: 'conversation', id: conversationId }) !== undefined)
    return true;
  return (
    actorId !== undefined && (blocked.has(actorId) || muteOf(mutes, { kind: 'person', id: actorId }) !== undefined)
  );
}

/**
 * Shows a new notification as a system one when the rule allows; activating it brings the app forward on the
 * conversation it is about (when it names one).
 */
export function useSystemNotifier(): (notification: AppNotification) => void {
  const { platform } = useServices();
  const navigate = useNavigate();
  // Muted conversations and people, and blocked people, never notify (moderation.blockMute; the server sends
  // none either, this covers what is already on its way).
  const mutes = useMutes();
  const blocked = useBlockedIds();
  return useCallback(
    (notification) => {
      const adapter = platform.notifications;
      if (adapter === undefined) return;
      if (silenced(notification, mutes, blocked)) return;
      const show = shouldShowSystemNotification({
        capability: CAPABILITIES.notifications.osNotifications,
        enabled: readSystemNotifications(platform.storage),
        permission: adapter.permission(),
        hidden: document.visibilityState === 'hidden',
      });
      if (!show) return;
      const { conversationId } = notification;
      adapter.show({ title: notification.title, body: notification.body, tag: notification.id }, () => {
        if (conversationId !== undefined) void navigate(paths.conversation(conversationId));
      });
    },
    [platform, navigate, mutes, blocked],
  );
}
