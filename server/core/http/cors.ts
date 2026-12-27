/**
 * CORS for the browser app when it is served from another origin than the API (dev: Vite on :5173). Only the origins
 * in CORS_ORIGINS get the headers, with credentials (the refresh cookie). A same-origin deployment (a reverse proxy
 * in front of both) needs none of it: leave CORS_ORIGINS empty.
 */
import type { FastifyInstance } from 'fastify';

/**
 * `x-cuck-account`: the organisation the device chose (accounts phase 2e, ./client-ip.ts › ACCOUNT_HEADER), on every
 * request of a window that chose one: without it here, the browser's preflight would refuse them all.
 */
const ALLOW_HEADERS =
  'authorization, content-type, accept, idempotency-key, traceparent, x-request-id, x-cuck-person-press, x-cuck-account';
const EXPOSE_HEADERS = 'x-request-id, retry-after, idempotent-replayed, traceparent';
const ALLOW_METHODS = 'GET, POST, PUT, PATCH, DELETE';

export function registerCors(app: FastifyInstance, origins: readonly string[]): void {
  if (origins.length === 0) return;
  const allowed = new Set(origins);
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (origin === undefined || !allowed.has(origin)) return;
    reply.header('access-control-allow-origin', origin);
    reply.header('access-control-allow-credentials', 'true');
    reply.header('access-control-expose-headers', EXPOSE_HEADERS);
    reply.header('vary', 'Origin');
    if (request.method === 'OPTIONS' && request.headers['access-control-request-method'] !== undefined) {
      reply.header('access-control-allow-methods', ALLOW_METHODS);
      reply.header('access-control-allow-headers', ALLOW_HEADERS);
      reply.header('access-control-max-age', '600');
      await reply.code(204).send();
    }
  });
}
