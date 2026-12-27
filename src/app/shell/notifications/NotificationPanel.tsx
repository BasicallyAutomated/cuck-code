/**
 * The notification center's content (in the rail's popover or the compact sheet): "Mark all as read" and the
 * newest notifications through StateView (loading, error with retry, "all caught up", the list). Opening one marks
 * it read and, when it is about a conversation or a feature's item (a task), goes there (the caller closes the panel).
 */
import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import type { AppNotification, NotificationKind } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  Inline,
  NotificationList,
  Stack,
  StateView,
  type IconName,
  type NotificationItemData,
} from '@cuckcode/ui';
import type { AppNotificationKind } from '../../features/derive.ts';
import { APP_FEATURES } from '../../features/registry.ts';
import { paths } from '../../route-paths.ts';
import { toAsyncState } from '../async-state.ts';
import { useMarkNotificationsRead, useNotificationCount, useNotificationList } from './use-notifications.ts';

const KIND_ICONS: Readonly<Record<NotificationKind, IconName>> = {
  mention: 'mention',
  reply: 'reply',
  reaction: 'emoji',
  message: 'routeChat',
  system: 'info',
  assignment: 'routeTasks',
  review: 'review',
  invite: 'invite',
};

/** Where a notification about a feature's item leads: the enabled feature that declares its subject kind. */
function subjectPath(notification: AppNotification, kinds: readonly AppNotificationKind[]): string | null {
  const { subject } = notification;
  if (subject === undefined) return null;
  const owner = kinds.find((kind) => kind.subject === subject.kind && kind.open !== undefined);
  return owner?.open?.(subject) ?? null;
}

const toItem = (notification: AppNotification): NotificationItemData => ({
  id: notification.id,
  title: notification.title,
  body: notification.body,
  at: notification.createdAt,
  unread: notification.readAt === null,
  icon: KIND_ICONS[notification.kind],
});

export function NotificationPanel({
  onDone,
  kinds = APP_FEATURES.notificationKinds,
}: {
  readonly onDone: () => void;
  /** The enabled features' notification kinds (what opens a notification about their items). */
  readonly kinds?: readonly AppNotificationKind[];
}) {
  const t = useCopy();
  const navigate = useNavigate();
  const list = useNotificationList(true);
  const count = useNotificationCount();
  const mark = useMarkNotificationsRead();
  const { refetch } = list;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const unread = count.data?.unreadCount ?? list.data?.filter((item) => item.readAt === null).length ?? 0;

  const open = (id: string): void => {
    const notification = list.data?.find((item) => item.id === id);
    if (notification === undefined) return;
    if (notification.readAt === null) mark.mutate({ ids: [id] });
    const to =
      notification.conversationId === undefined
        ? subjectPath(notification, kinds)
        : paths.conversation(notification.conversationId);
    if (to !== null) {
      onDone();
      void navigate(to);
    }
  };

  return (
    <Stack gap="3">
      <Inline gap="2" justify="end">
        <Button
          variant="ghost"
          size="sm"
          icon="checkCheck"
          onClick={() => {
            // Never disabled: it would drop focus to the page the moment it worked.
            if (unread > 0) mark.mutate({ all: true });
          }}
        >
          {t('shell.notifications.markAllRead')}
        </Button>
      </Inline>
      <StateView
        state={toAsyncState(list, retry)}
        label={t('shell.notifications.regionLabel')}
        errorTitle={t('shell.notifications.errorTitle')}
        isEmpty={(items) => items.length === 0}
        empty={{
          icon: 'notifications',
          title: t('shell.notifications.empty.title'),
          description: t('shell.notifications.empty.description'),
        }}
      >
        {(items) => (
          <NotificationList
            label={t('shell.notifications.listLabel')}
            items={items.map(toItem)}
            onOpen={open}
            onMarkRead={(id) => {
              mark.mutate({ ids: [id] });
            }}
          />
        )}
      </StateView>
    </Stack>
  );
}
