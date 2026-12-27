/**
 * The notifications module: the in-app notification center (src/api/contract/notifications.ts) and the `notify`
 * hook other modules create notifications with (store → `notification.created` over realtime → the delivery
 * channels in ./channels.ts, as jobs).
 *
 * Both modes: in local mode (SQLite) it is the in-app center of the one person, with no delivery channel (no mail).
 *
 * Removing it: delete this folder and its line in server/features/index.ts (both lists); `notify` calls become
 * no-ops.
 */
import {
  markNotificationsReadRequestSchema,
  notificationCountSchema,
  notificationPageSchema,
} from '../../../src/api/worker/http/notifications.ts';
import { pageQuerySchema } from '../../../src/api/worker/schemas.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { notificationsDb } from './repo.ts';
import {
  countUnread,
  deliver,
  DELIVER_JOB,
  listNotifications,
  markRead,
  notify,
  type DeliverPayload,
  type Reader,
} from './service.ts';

/** The person a request reads notifications as: in their current organisation. */
const readerOf = (principal: Principal): Reader => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

export const notificationsModule = defineModule({
  id: 'notifications',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add(
      'listNotifications',
      { query: pageQuerySchema, response: notificationPageSchema },
      async ({ query, ctx }) => listNotifications(notificationsDb(ctx.db), readerOf(signedIn(ctx)), query),
    );
    routes.add('getNotificationCount', { response: notificationCountSchema }, async ({ ctx }) =>
      countUnread(notificationsDb(ctx.db), readerOf(signedIn(ctx))),
    );
    routes.add(
      'markNotificationsRead',
      { body: markNotificationsReadRequestSchema, response: notificationCountSchema },
      async ({ body, ctx }) => markRead(notificationsDb(ctx.db), services, readerOf(signedIn(ctx)), body),
    );
  },
  hooks: {
    async notify(db, notification, services) {
      await notify(db, notification, services);
    },
  },
  jobs: (services) => ({
    [DELIVER_JOB]: async (payload) => deliver(services, payload as DeliverPayload),
  }),
});
