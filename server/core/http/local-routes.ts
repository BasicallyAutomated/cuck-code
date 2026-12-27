/**
 * Local mode's routes on the system handle (L.5). SQLite had ONE connection, and a signed-in handler's `ctx.db` was a
 * transaction holding it from the start, so a read on the system handle (`services.db`, a hook such as
 * `onlineUsers`) meanwhile waited for it forever. A module whose handlers did that registered through
 * `localRoutes(routes, services)`: every route of it runs on the system handle (`db: 'system'`), each query on its own.
 *
 * Since 2026-11-25 that wait is gone for every route (../db/sqlite.ts: a read runs on a reader, and a request takes
 * the one writer only at its first write), so `localRoutes` is no longer needed against hangs. It stays for what its
 * modules came to rely on: their writes commit at once, so a row written before a refusal is kept (the incidents
 * trail's `rollback_refused`, ../../features/incidents). A module moves off it one route at a time, wrapping what
 * must be atomic in `transaction(ctx.db, …)`.
 */
import type { AppServices } from '../module.ts';
import type { Routes } from './routes.ts';

export function localRoutes(routes: Routes, _services: AppServices): Routes {
  return {
    add(endpoint, options, handler) {
      routes.add(endpoint, { ...options, db: 'system' }, handler);
    },
    bytes(endpoint, options, handler) {
      routes.bytes(endpoint, options, handler);
    },
    stream(endpoint, options, handler) {
      routes.stream(endpoint, options, handler);
    },
  };
}
