/**
 * The realtime module: the WebSocket of `GET /v1/realtime` (./hub.ts) and the `publishRealtime` hook every module
 * sends events through (./service.ts). It handles the `typing` and `viewing` actions itself; other actions go to the
 * modules' `realtimeAction` hooks, and `typing` needs a module that resolves `conversation:<id>` audiences (chat).
 *
 * Both modes: in local mode (SQLite, one engine process) there is no LISTEN/NOTIFY and the socket answers only the
 * local guard (a loopback Host and the launch token: ./hub.ts).
 *
 * Removing it: delete this folder and its lines in server/features/index.ts (both lists). Every `publishRealtime` call becomes a
 * no-op and `GET /v1/realtime` answers 404; the app then stays `offline` (its pages refetch as usual).
 */
import { HttpError } from '../../core/errors.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { PRUNE_JOB, RealtimeHub, STALE_MS } from './hub.ts';
import { accessChanged, onlineUsers, prune, publish } from './service.ts';

/** Each app's hub (tests build several apps in one process, and reach theirs through this). */
const hubs = new WeakMap<AppServices, RealtimeHub>();
export const hubOf = (services: AppServices): RealtimeHub | undefined => hubs.get(services);

export const realtimeModule = defineModule({
  id: 'realtime',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes) {
    // A plain GET (no `Upgrade: websocket`) reaches here; the upgrade itself is the hub's (attach below).
    routes.add('realtime', { response: null }, () => {
      return Promise.reject(
        new HttpError('validation', 'Connect with a WebSocket (Upgrade: websocket).', { status: 426 }),
      );
    });
  },
  hooks: {
    publishRealtime: publish,
    accessChanged,
    onlineUsers: (userIds, services) => onlineUsers(services, userIds, STALE_MS),
  },
  jobs: (services) => ({
    [PRUNE_JOB]: async () => {
      await prune(services, STALE_MS);
    },
  }),
  http(app, services) {
    const hub = new RealtimeHub(services);
    hubs.set(services, hub);
    hub.attach(app);
  },
});
