/**
 * The lifecycle module: GET /v1/status (src/api/contract/lifecycle.ts) — the service's state and the oldest app
 * version it serves, from the configuration (STATUS_STATE, MIN_CLIENT_VERSION, …; server/core/config.ts). Anonymous
 * and database-free, so it answers while sign-in or the database is broken.
 */
import { serviceStatusQuerySchema, serviceStatusSchema } from '../../../src/api/worker/http/lifecycle.ts';
import { defineModule } from '../../core/module.ts';

export const lifecycleModule = defineModule({
  id: 'lifecycle',
  routes(routes, { config }) {
    routes.add('getServiceStatus', { query: serviceStatusQuerySchema, response: serviceStatusSchema }, () =>
      Promise.resolve({
        state: config.STATUS_STATE,
        minClientVersion: config.MIN_CLIENT_VERSION ?? null,
        latestVersion: config.LATEST_CLIENT_VERSION ?? null,
        until: null,
        statusUrl: config.STATUS_URL ?? null,
        updateUrl: null,
      }),
    );
  },
});
