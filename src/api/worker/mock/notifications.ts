/**
 * Notifications' mock fragment: the backend's inbox (./inbox.ts, which other fragments add to); marking read sets
 * `readAt`.
 */
import type { notificationsApi } from '../../contract/index.ts';
import { notificationKey } from '../../../mocks/notifications.mock.ts';
import { arraySequence } from '../../../mocks/paginate.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature } from './context.ts';

export const createNotificationsMock: MockFeature<typeof notificationsApi> = (mock) => {
  const { listNotifications, getNotificationCount, markNotificationsRead } = mock.data.endpoints;
  const { inbox } = mock;

  return {
    listNotifications: (params, ctx) =>
      mock.query('listNotifications', undefined, logParamsOf(params), ctx, listNotifications, (mode) =>
        mode === 'empty'
          ? listNotifications.empty
          : mock.page(arraySequence(inbox.items, notificationKey), params.query),
      ),
    getNotificationCount: (_params, ctx) =>
      mock.query('getNotificationCount', undefined, null, ctx, getNotificationCount, (mode) =>
        mode === 'empty' ? getNotificationCount.empty : inbox.count(),
      ),
    markNotificationsRead: ({ body }, ctx) =>
      mock.mutation('markNotificationsRead', null, ctx, markNotificationsRead, () => {
        const listed = (body as { readonly ids?: readonly string[] }).ids;
        inbox.markRead(listed ? new Set(listed) : undefined, mock.iso());
        return inbox.count();
      }),
  };
};
