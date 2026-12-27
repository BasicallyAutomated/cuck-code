/**
 * The notification center's data (capability `notifications.center`): the unread count (always, for the bell), the
 * newest page of notifications (while the center is open), marking read (optimistic: the list and the count change
 * at once and roll back if the server refuses), and live updates from `notification.created`.
 */
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type {
  AppNotification,
  CursorPage,
  MarkNotificationsReadRequest,
  NotificationCount,
} from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import { useAnnounce, useToast } from '@cuckcode/ui';
import { useServices } from '../../services.ts';

export const NOTIFICATIONS_KEY = ['notifications'] as const;
export const NOTIFICATION_COUNT_KEY = ['notifications', 'count'] as const;
export const NOTIFICATION_LIST_KEY = ['notifications', 'list'] as const;

/** The newest notifications the center lists. */
export const NOTIFICATION_PAGE_SIZE = 30;

export function useNotificationCount(): UseQueryResult<NotificationCount> {
  const { api } = useServices();
  return useQuery({
    queryKey: NOTIFICATION_COUNT_KEY,
    queryFn: ({ signal }) => api.getNotificationCount({ signal }),
    staleTime: 60_000,
  });
}

/** The newest page, newest first (the API pages oldest first). */
export function useNotificationList(enabled: boolean): UseQueryResult<readonly AppNotification[]> {
  const { api } = useServices();
  return useQuery({
    queryKey: NOTIFICATION_LIST_KEY,
    queryFn: ({ signal }) => api.listNotifications({ limit: NOTIFICATION_PAGE_SIZE }, { signal }),
    select: (page: CursorPage<AppNotification>) => page.data.toReversed(),
    enabled,
    staleTime: 30_000,
  });
}

const isRead = (request: MarkNotificationsReadRequest, item: AppNotification): boolean =>
  'all' in request || request.ids.includes(item.id);

/** Marks some (`{ ids }`) or all (`{ all: true }`) read. */
export function useMarkNotificationsRead() {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (request: MarkNotificationsReadRequest) => api.markNotificationsRead(request),
    onMutate: async (request) => {
      await queryClient.cancelQueries({ queryKey: NOTIFICATIONS_KEY });
      const list = queryClient.getQueryData<CursorPage<AppNotification>>(NOTIFICATION_LIST_KEY);
      const count = queryClient.getQueryData<NotificationCount>(NOTIFICATION_COUNT_KEY);
      const now = new Date().toISOString();
      if (list !== undefined) {
        const marked = list.data.filter((item) => item.readAt === null && isRead(request, item)).length;
        queryClient.setQueryData<CursorPage<AppNotification>>(NOTIFICATION_LIST_KEY, {
          ...list,
          data: list.data.map((item) =>
            item.readAt === null && isRead(request, item) ? { ...item, readAt: now } : item,
          ),
        });
        if (count !== undefined) {
          const unreadCount = 'all' in request ? 0 : Math.max(0, count.unreadCount - marked);
          queryClient.setQueryData<NotificationCount>(NOTIFICATION_COUNT_KEY, { unreadCount });
        }
      } else if (count !== undefined && 'all' in request) {
        queryClient.setQueryData<NotificationCount>(NOTIFICATION_COUNT_KEY, { unreadCount: 0 });
      }
      return { list, count };
    },
    onError: (_error, _request, context) => {
      if (context?.list !== undefined) queryClient.setQueryData(NOTIFICATION_LIST_KEY, context.list);
      if (context?.count !== undefined) queryClient.setQueryData(NOTIFICATION_COUNT_KEY, context.count);
      toast.show({ title: t('shell.notifications.markFailed'), tone: 'warning' });
    },
    onSuccess: (count) => {
      // The server's count is the truth once it answers.
      queryClient.setQueryData(NOTIFICATION_COUNT_KEY, count);
    },
  });
}

/**
 * Live updates while mounted: a `notification.created` joins the top of the cached list, raises the count and is
 * announced politely; `onCreated` (system notifications) sees it too. A `realtime.resync` refetches both.
 */
export function useNotificationsLive(onCreated?: (notification: AppNotification) => void): void {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const announce = useAnnounce();
  const latest = useRef(onCreated);
  useEffect(() => {
    latest.current = onCreated;
  });

  useEffect(
    () =>
      api.subscribe((event) => {
        if (event.type === 'realtime.resync') {
          void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
          return;
        }
        if (event.type !== 'notification.created') return;
        const { notification } = event;
        const list = queryClient.getQueryData<CursorPage<AppNotification>>(NOTIFICATION_LIST_KEY);
        if (list !== undefined && !list.data.some((item) => item.id === notification.id)) {
          queryClient.setQueryData<CursorPage<AppNotification>>(NOTIFICATION_LIST_KEY, {
            ...list,
            data: [...list.data, notification],
          });
        }
        if (notification.readAt === null) {
          const count = queryClient.getQueryData<NotificationCount>(NOTIFICATION_COUNT_KEY);
          if (count === undefined) void queryClient.invalidateQueries({ queryKey: NOTIFICATION_COUNT_KEY });
          else queryClient.setQueryData(NOTIFICATION_COUNT_KEY, { unreadCount: count.unreadCount + 1 });
        }
        announce(t('shell.notifications.arrived', { title: notification.title }));
        latest.current?.(notification);
      }),
    [api, queryClient, announce],
  );
}
