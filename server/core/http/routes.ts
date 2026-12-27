/**
 * Routes are contract endpoints. A module registers a handler under an endpoint id (`routes.add('listOrgs', …)`) and
 * everything else comes from the contract (src/api/contract): the method, the path, whether it needs a session.
 * Bodies and answers are checked with the SAME zod schemas the client validates with (src/api/worker/http/*), so the
 * server and the app cannot disagree about a shape without a test failing.
 *
 * What one request goes through (in this order):
 *  1. the route's rate limit (`rateLimit`), on top of the global per-IP one (./rate-limit.ts);
 *  2. authentication, for every endpoint the contract does not mark `anonymous()` (401 `unauthorized` otherwise);
 *  3. body and query validation (400 `validation`, naming the fields, never echoing values);
 *  4. Idempotency-Key replay for writes that carry one (./idempotency.ts);
 *  5. the handler, with the request's own handle (`db: 'tenant'`, the default for signed-in endpoints): a LAZY
 *     transaction (../db/sqlite.ts `requestScope`). Its reads run on SQLite's read connections and wait on nobody;
 *     its first write takes the one writer and begins the transaction, which commits when the handler resolves and
 *     rolls back when it throws. So a GET that only reads never touches the writer, and a write route's slow work
 *     (files, git, storage, a model) before its first write holds nothing. A handler whose reads must be inside its
 *     write transaction (a check-then-insert with no unique key behind it) asks `transaction: 'eager'`, or wraps
 *     that part in `transaction(ctx.db, …)` (../db/tenancy.ts), which begins it there. `db: 'system'` (anonymous
 *     endpoints, ./local-routes.ts) is the bare handle: each query on its own. `ctx.read(fn)` is one reader's
 *     consistent snapshot. The rule for every write transaction: no file IO, network, model call, child process or
 *     wait on another chain inside it (../db/connection-guard.ts reports one held past 2 s; the tests fail it);
 *  6. the answer checked against `response` (VALIDATE_RESPONSES: on outside production), then sent: JSON, or 204
 *     for `response: null`.
 *
 * Streams (`routes.stream`, the contract's `.streams()` endpoints) go through 1–3 the same way, then the handler
 * runs OUTSIDE any transaction (a reply can take minutes: it must not pin a connection) and opens the
 * `text/event-stream` answer itself (`open()`), writing one JSON event per `data:` line. Its database work goes
 * through `ctx.tenant(fn)`: a short transaction each. Anything thrown before `open()` is an
 * ordinary error answer; after it, the handler reports failures as events of its own.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type * as z from 'zod';
import { ENDPOINTS, type EndpointId, type EndpointParams } from '../../../src/api/contract/index.ts';
import type { Principal } from '../auth/principal.ts';
import type { CoreTables } from '../db/database.ts';
import { labelled } from '../db/connection-guard.ts';
import { readSnapshot, requestScope } from '../db/sqlite.ts';
import { HttpError, unauthorized } from '../errors.ts';
import type { AppServices } from '../module.ts';
import {
  abandonIdempotent,
  beginIdempotent,
  finishIdempotent,
  IDEMPOTENCY_HEADER,
  requestHash,
} from './idempotency.ts';
import { rangeOf } from './ranges.ts';
import { consume, type RateLimitRule } from './rate-limit.ts';
import { traceOf } from './trace.ts';
import { requestClientKey } from './client-ip.ts';

type PathOf<E extends EndpointId> = EndpointParams<E> extends { readonly path: infer P } ? P : Record<string, never>;

export interface HandlerContext {
  /** The request's database handle: its lazy transaction, or the system handle (`db: 'system'`). */
  readonly db: Kysely<CoreTables>;
  /** The signed-in principal; null on anonymous endpoints. */
  readonly principal: Principal | null;
  readonly services: AppServices;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  /** This request as a W3C `traceparent` (hand it to jobs it enqueues). */
  readonly traceparent: string;
  /**
   * Runs `fn` in a new transaction (commits when it resolves). For work outside the request's own transaction: a
   * stream's steps, a write that must survive the handler throwing.
   */
  tenant<T>(fn: (trx: Kysely<CoreTables>) => Promise<T>): Promise<T>;
  /** Runs `fn` on one read connection's snapshot: every read sees the same moment, and nothing waits on the writer. */
  read<T>(fn: (snapshot: Kysely<CoreTables>) => Promise<T>): Promise<T>;
}

/** A route's rate limit: the rule, and what it counts per (default: the client IP). */
export interface RouteRateLimit extends RateLimitRule {
  readonly key?: (request: FastifyRequest, body: unknown) => string;
}

export interface RouteOptions<B extends z.ZodType | undefined, Q extends z.ZodType | undefined, R> {
  /** The request body's schema (from src/api/worker/http/<feature>.ts). */
  readonly body?: B;
  readonly query?: Q;
  /** The answer's schema (the client's), or null for a 204. */
  readonly response: R;
  /** Where the handler's `ctx.db` points; default: `tenant` for signed-in endpoints, `system` for anonymous ones. */
  readonly db?: 'tenant' | 'system';
  /**
   * When the request's write transaction begins (`db: 'tenant'`): at its first write (`lazy`, the default), or before
   * the handler runs (`eager`: its reads are inside it, for a check-then-insert no unique key protects).
   */
  readonly transaction?: 'lazy' | 'eager';
  readonly rateLimit?: RouteRateLimit;
  /** The largest body this route takes, in bytes (default: the app's 1 MiB). Raw bytes arrive as a Buffer. */
  readonly bodyLimit?: number;
  /**
   * Whether an `Idempotency-Key` is honoured (./idempotency.ts). Default: signed-in routes yes, anonymous ones no
   * (sign-in, refresh, reset… answer tokens, which must never be stored in the clear or replayed to another client
   * behind the same IP). Set false on a signed-in route whose answer carries a secret (a TOTP secret, recovery
   * codes): the header is then ignored.
   */
  readonly idempotent?: boolean;
}

/** A streaming route's options: its request body's schema, and the rate limit. */
export interface StreamRouteOptions<B extends z.ZodType | undefined> {
  readonly body?: B;
  readonly rateLimit?: RouteRateLimit;
}

/** The open `text/event-stream` answer of a streaming route. */
export interface EventStream {
  /** Writes one event: `data: <json>` and a blank line. Ignored once the stream ended. */
  send(event: unknown): void;
  /** Ends the answer (idempotent). */
  end(): void;
  /** Aborted when the client goes away (or the stream ended). */
  readonly signal: AbortSignal;
}

export interface StreamHandlerInput<E extends EndpointId, B> {
  readonly path: PathOf<E>;
  readonly body: In<B>;
  readonly ctx: SignedInContext;
  /** Sends the 200 `text/event-stream` head; from here on errors are events, not answers. */
  readonly open: () => EventStream;
}

type Out<R> = R extends z.ZodType ? z.input<R> : null;
type In<S> = S extends z.ZodType ? z.output<S> : undefined;

export interface HandlerInput<E extends EndpointId, B, Q> {
  readonly path: PathOf<E>;
  readonly body: In<B>;
  readonly query: In<Q>;
  readonly ctx: HandlerContext;
}

export interface SignedInContext extends HandlerContext {
  readonly principal: Principal;
}

/** What a bytes route's handler answers: the whole content and its type (the route cuts a `Range` out of it). */
export interface BytesAnswer {
  readonly bytes: Uint8Array;
  /** The `Content-Type` (a media type, never HTML: the answer is also sent `nosniff` and `sandbox`). */
  readonly type: string;
  /** A validator for `If-None-Match` and `If-Range` (quoted by the route). */
  readonly etag?: string;
}

export interface Routes {
  /**
   * Registers a raw-bytes endpoint (a `GET` the contract returns as a Blob): the same rate limit, session and query
   * checks as `add`, the handler inside the request's transaction, then the bytes sent with a correct type,
   * `Accept-Ranges: bytes` and HTTP `Range` (206, 416) so a video or audio element can seek.
   */
  bytes<E extends EndpointId, Q extends z.ZodType | undefined>(
    endpoint: E,
    options: { readonly query?: Q; readonly rateLimit?: RouteRateLimit },
    handler: (input: {
      readonly path: PathOf<E>;
      readonly query: In<Q>;
      readonly ctx: HandlerContext;
    }) => Promise<BytesAnswer>,
  ): void;
  add<
    E extends EndpointId,
    B extends z.ZodType | undefined,
    Q extends z.ZodType | undefined,
    R extends z.ZodType | null,
  >(
    endpoint: E,
    options: RouteOptions<B, Q, R>,
    handler: (input: HandlerInput<E, B, Q>) => Promise<Out<R>>,
  ): void;
  /** Registers a streaming endpoint (`.streams()` in the contract): see the module comment. */
  stream<E extends EndpointId, B extends z.ZodType | undefined>(
    endpoint: E,
    options: StreamRouteOptions<B>,
    handler: (input: StreamHandlerInput<E, B>) => Promise<void>,
  ): void;
}

/** What a registered endpoint takes: its kind and its request schemas. */
export interface RouteSpec {
  readonly kind: 'json' | 'bytes' | 'stream';
  readonly body?: z.ZodType;
  readonly query?: z.ZodType;
}

/** The signed-in principal of a handler's context (signed-in endpoints always have one). */
export function signedIn(ctx: HandlerContext): Principal {
  if (ctx.principal === null) throw unauthorized();
  return ctx.principal;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** A comment line every so often keeps proxies from closing a quiet stream (a model thinking). */
const KEEPALIVE_MS = 15_000;

function tenantRunner(
  services: AppServices,
  principal: Principal | null,
): <T>(fn: (trx: Kysely<CoreTables>) => Promise<T>) => Promise<T> {
  return (fn) => {
    if (principal === null) throw unauthorized();
    // Lazy, like the request's own: a step that only reads never takes the writer.
    return requestScope(services.db, (trx) => fn(trx));
  };
}

function readRunner(services: AppServices): <T>(fn: (snapshot: Kysely<CoreTables>) => Promise<T>) => Promise<T> {
  return (fn) => readSnapshot(services.db, (snapshot) => fn(snapshot));
}

/** What a report of a request's transaction names it by. */
const labelOf = (method: string, endpoint: EndpointId): string => `${method} ${endpoint}`;

/** Writes the SSE head (with the headers the hooks set: request id, trace, CORS) and answers the writer. */
function openEventStream(request: FastifyRequest, reply: FastifyReply): EventStream {
  const controller = new AbortController();
  const raw = reply.raw;
  reply.hijack();
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(reply.getHeaders())) {
    if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  raw.writeHead(200, {
    ...headers,
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
    connection: 'keep-alive',
  });
  let ended = false;
  const keepalive = setInterval(() => {
    if (!ended) raw.write(': keepalive\n\n');
  }, KEEPALIVE_MS);
  keepalive.unref();
  const finish = () => {
    if (ended) return;
    ended = true;
    clearInterval(keepalive);
    controller.abort();
  };
  raw.on('close', finish);
  request.raw.on('aborted', finish);
  return {
    signal: controller.signal,
    send(event) {
      if (ended || raw.writableEnded) return;
      raw.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    end() {
      if (!raw.writableEnded) raw.end();
      finish();
    },
  };
}

function issuesOf(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.code}`).join('; ');
}

function parse<S extends z.ZodType | undefined>(schema: S | undefined, value: unknown, what: string): In<S> {
  if (schema === undefined) return undefined as In<S>;
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError('validation', `Invalid ${what}: ${issuesOf(result.error)}`);
  return result.data as In<S>;
}

/** Creates the registrar a module's `routes` fills; `registered` lists what it added (coverage, the probes map). */
export function createRoutes(
  app: FastifyInstance,
  services: AppServices,
): Routes & { readonly registered: EndpointId[]; readonly specs: Map<EndpointId, RouteSpec> } {
  const registered: EndpointId[] = [];
  const specs = new Map<EndpointId, RouteSpec>();
  const register = (endpoint: EndpointId, spec: RouteSpec) => {
    if (registered.includes(endpoint)) throw new Error(`server: '${endpoint}' is registered twice`);
    registered.push(endpoint);
    specs.set(endpoint, spec);
  };
  return {
    registered,
    specs,
    stream(endpoint, options, handler) {
      const row = ENDPOINTS[endpoint];
      if (row.kind !== 'stream') throw new Error(`server: '${endpoint}' is not a stream in the contract`);
      register(endpoint, { kind: 'stream', ...(options.body === undefined ? {} : { body: options.body }) });
      app.route({
        method: row.method,
        url: row.path,
        handler: async (request, reply) => {
          if (options.rateLimit !== undefined) {
            const key =
              options.rateLimit.key?.(request, request.body) ?? requestClientKey(request, services.config.TRUST_PROXY);
            await consume(services.db, options.rateLimit, key, services.now());
          }
          const principal = await services.hooks.authenticate(request);
          if (principal === null) throw unauthorized();
          const body = parse(options.body, request.body ?? {}, 'body');
          const path = (request.params ?? {}) as PathOf<typeof endpoint>;
          const traceparent = traceOf(request.raw).traceparent;
          let stream: EventStream | undefined;
          const ctx: SignedInContext = {
            db: services.db,
            principal,
            services,
            request,
            reply,
            traceparent,
            tenant: tenantRunner(services, principal),
            read: readRunner(services),
          };
          try {
            await labelled(labelOf(row.method, endpoint), () =>
              handler({
                path,
                body,
                ctx,
                open: () => {
                  stream ??= openEventStream(request, reply);
                  return stream;
                },
              }),
            );
          } catch (error) {
            if (stream === undefined) throw error;
            request.log.error({ err: error, endpoint }, 'stream failed after it opened');
          } finally {
            stream?.end();
          }
          return reply;
        },
      });
    },
    bytes(endpoint, options, handler) {
      const row = ENDPOINTS[endpoint];
      if (row.method !== 'GET' || row.anonymous) throw new Error(`server: '${endpoint}' must be a signed-in GET`);
      register(endpoint, { kind: 'bytes', ...(options.query === undefined ? {} : { query: options.query }) });
      app.route({
        method: 'GET',
        url: row.path,
        handler: async (request, reply) => {
          const { db } = services;
          if (options.rateLimit !== undefined) {
            const key = requestClientKey(request, services.config.TRUST_PROXY);
            await consume(db, options.rateLimit, key, services.now());
          }
          const principal = await services.hooks.authenticate(request);
          if (principal === null) throw unauthorized();
          const query = parse(options.query, request.query, 'query');
          const path = (request.params ?? {}) as PathOf<typeof endpoint>;
          const traceparent = traceOf(request.raw).traceparent;
          const answer = await requestScope(
            db,
            (trx) =>
              handler({
                path,
                query,
                ctx: {
                  db: trx,
                  principal,
                  services,
                  request,
                  reply,
                  traceparent,
                  tenant: tenantRunner(services, principal),
                  read: readRunner(services),
                },
              }),
            { label: labelOf('GET', endpoint) },
          );
          const total = answer.bytes.length;
          const tag = answer.etag === undefined ? undefined : `"${answer.etag}"`;
          reply
            .header('content-type', answer.type)
            .header('accept-ranges', 'bytes')
            .header('x-content-type-options', 'nosniff')
            .header('content-security-policy', 'sandbox')
            .header('cache-control', 'private, no-cache');
          if (tag !== undefined) reply.header('etag', tag);
          if (tag !== undefined && request.headers['if-none-match'] === tag) return reply.code(304).send();
          const ifRange = request.headers['if-range'];
          const range = rangeOf(request.headers.range, total, ifRange === undefined || ifRange === tag);
          if (range.kind === 'unsatisfiable') {
            return reply
              .code(416)
              .header('content-range', `bytes */${String(total)}`)
              .send();
          }
          if (range.kind === 'partial') {
            return reply
              .code(206)
              .header('content-range', `bytes ${String(range.start)}-${String(range.end)}/${String(total)}`)
              .send(Buffer.from(answer.bytes.subarray(range.start, range.end + 1)));
          }
          return reply.code(200).send(Buffer.from(answer.bytes));
        },
      });
    },
    add(endpoint, options, handler) {
      const row = ENDPOINTS[endpoint];
      register(endpoint, {
        kind: 'json',
        ...(options.body === undefined ? {} : { body: options.body }),
        ...(options.query === undefined ? {} : { query: options.query }),
      });
      const scope = options.db ?? (row.anonymous ? 'system' : 'tenant');
      if (row.anonymous && scope === 'tenant') {
        throw new Error(`server: '${endpoint}' is anonymous in the contract; it cannot run in the tenant scope`);
      }
      app.route({
        method: row.method,
        url: row.path,
        ...(options.bodyLimit === undefined ? {} : { bodyLimit: options.bodyLimit }),
        handler: async (request, reply) => {
          const { db } = services;
          if (options.rateLimit !== undefined) {
            const key =
              options.rateLimit.key?.(request, request.body) ?? requestClientKey(request, services.config.TRUST_PROXY);
            await consume(db, options.rateLimit, key, services.now());
          }
          const principal = row.anonymous ? null : await services.hooks.authenticate(request);
          if (!row.anonymous && principal === null) throw unauthorized();
          const body = parse(options.body, request.body ?? {}, 'body');
          const query = parse(options.query, request.query, 'query');
          const path = (request.params ?? {}) as PathOf<typeof endpoint>;

          const keyHeader = request.headers[IDEMPOTENCY_HEADER];
          const idempotent = (options.idempotent ?? !row.anonymous) && principal !== null;
          const idempotencyKey =
            idempotent && WRITE_METHODS.has(row.method) && typeof keyHeader === 'string' ? keyHeader : null;
          const idempotencyScope = `user:${principal?.userId ?? ''}`;
          if (idempotencyKey !== null) {
            const start = await beginIdempotent(
              db,
              idempotencyScope,
              idempotencyKey,
              requestHash(row.method, request.url, request.body),
            );
            if (start.kind === 'replay') {
              return reply
                .code(start.answer.status)
                .header('idempotent-replayed', 'true')
                .type(start.answer.type)
                .send(start.answer.body === '' ? undefined : start.answer.body);
            }
          }

          const traceparent = traceOf(request.raw).traceparent;
          const run = (trx: Kysely<CoreTables>) =>
            handler({
              path,
              body,
              query,
              ctx: {
                db: trx,
                principal,
                services,
                request,
                reply,
                traceparent,
                tenant: tenantRunner(services, principal),
                read: readRunner(services),
              },
            });
          const label = labelOf(row.method, endpoint);
          let result: unknown;
          try {
            result =
              scope === 'tenant' && principal !== null
                ? await requestScope(db, (trx) => run(trx), { label, eager: options.transaction === 'eager' })
                : await labelled(label, () => run(db));
            if (options.response !== null && services.config.VALIDATE_RESPONSES) {
              const checked = options.response.safeParse(result);
              if (!checked.success) {
                request.log.error({ endpoint, issues: issuesOf(checked.error) }, 'answer does not match the contract');
                throw new HttpError('server', `The answer of '${endpoint}' does not match the contract.`);
              }
            }
          } catch (error) {
            if (idempotencyKey !== null) {
              const status = error instanceof HttpError ? error.status : 500;
              if (status >= 500) await abandonIdempotent(db, idempotencyScope, idempotencyKey);
              else if (error instanceof HttpError) {
                await finishIdempotent(db, idempotencyScope, idempotencyKey, {
                  status,
                  body: JSON.stringify(error.body(request.id)),
                  type: 'application/json',
                });
              }
            }
            throw error;
          }
          const status = options.response === null ? 204 : 200;
          const payload = options.response === null ? '' : JSON.stringify(result);
          if (idempotencyKey !== null) {
            await finishIdempotent(db, idempotencyScope, idempotencyKey, {
              status,
              body: payload,
              type: 'application/json',
            });
          }
          if (status === 204) return reply.code(204).send();
          return reply.code(200).type('application/json').send(payload);
        },
      });
    },
  };
}
