/**
 * The app factory: one Fastify instance with the core behaviour (request ids, traces, structured logs, CORS, the
 * global rate limit, the error envelope, health and readiness) and every module's routes, hooks and jobs. It does not
 * listen, migrate or start the job worker: ./server.ts does that for the real process, tests call `buildApp` and use
 * `app.inject`.
 */
import { LOG_REDACT_PATHS, scrubDeep } from './secrets/redact.ts';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import type { ServerConfig } from './config.ts';
import type { MigrationSource } from './db/migrate.ts';
import type { DbHandle } from './db/port.ts';
import { HttpError, STATUS_OF } from './errors.ts';
import { registerCors } from './http/cors.ts';
import { pruneIdempotencyKeys } from './http/idempotency.ts';
import { consume, pruneRateLimits } from './http/rate-limit.ts';
import { closeUnusedConnectionsOnClose } from './http/unused-connections.ts';
import { createRoutes, type RouteSpec } from './http/routes.ts';
import { requestIdOf, traceOf } from './http/trace.ts';
import { pruneFinishedJobs } from './jobs/prune.ts';
import { JobWorker, type JobHandler } from './jobs/queue.ts';
import { pruneDeliveredLinkRows } from './link/outbox.ts';
import { configuredProviders, createGateway, type ModelGateway } from './llm/gateway.ts';
import { createLiveCatalogue } from './llm/live-catalogue.ts';
import { notificationChannelSet } from './notification-channels.ts';
import type { ProjectRelease } from './events.ts';
import type { AppServices, ComposedHooks, RateLimitPlacement, ServerModule } from './module.ts';
import { requestClientKey } from './http/client-ip.ts';
import { setRunningModules } from './running-modules.ts';
import { isKnownPerson, type Principal } from './auth/principal.ts';
import { createStorage, type ObjectStorage } from './storage/storage.ts';
import type { ApiErrorCode } from '../../src/api/contract/errors.ts';
import { ENDPOINTS, MCP_OAUTH_CALLBACK_PATH, type EndpointId } from '../../src/api/contract/index.ts';

export const CORE_MIGRATIONS: MigrationSource = { module: 'core', dir: new URL('./db/migrations/', import.meta.url) };

/** Every migration source, core first, then the modules in order. */
export function migrationSources(modules: readonly ServerModule[]): MigrationSource[] {
  return [
    CORE_MIGRATIONS,
    ...modules.flatMap((module) =>
      module.migrations === undefined ? [] : [{ module: module.id, dir: module.migrations }],
    ),
  ];
}

export interface BuildOptions {
  readonly config: ServerConfig;
  /** The storage port's handle (./db/port.ts). */
  readonly database: DbHandle;
  readonly modules: readonly ServerModule[];
  /** Overrides STORAGE_DRIVER. */
  readonly storage?: ObjectStorage;
  /** Overrides the configured providers (tests stub one). */
  readonly models?: ModelGateway;
  /** Overrides the logger (tests pass a silent one). */
  readonly logger?: FastifyBaseLogger;
  readonly now?: () => Date;
}

export interface BuiltApp {
  readonly app: FastifyInstance;
  readonly services: AppServices;
  readonly worker: JobWorker;
  /** The contract endpoints the modules registered. */
  readonly endpoints: readonly EndpointId[];
  /** Each registered endpoint's request schemas (the hang hunter builds a call of each from them). */
  readonly routeSpecs: ReadonlyMap<EndpointId, RouteSpec>;
  /** Readiness turns false (shutdown started). */
  drain(): void;
}

const REDACT = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  // Credential-named fields of anything logged (AI-account keys and the like): server/core/secrets/redact.ts.
  ...LOG_REDACT_PATHS,
];

/**
 * What every log line goes through: credential-named fields are removed (`redact`), and a key-shaped string anywhere in
 * what remains is censored (`formatters.log`). Exported so the verifier can build a logger that does exactly this.
 */
export const LOG_CENSORING = {
  redact: REDACT,
  formatters: { log: censorLine },
  // The request and reply as a line shows them, censored like the rest. They are serialised here and left alone by
  // `formatters.log`, which runs first: scrubbing the raw request copied only its own fields (method, url, ip and
  // statusCode are getters), so every request line read `"req":{"remoteAddress":""}` (overnight 2026-11-19).
  serializers: {
    req: (request: { method?: string; url?: string; ip?: string }) =>
      scrubDeep({
        method: request.method,
        url: loggableUrl(request.url ?? ''),
        remoteAddress: request.ip ?? '',
      }) as Record<string, unknown>,
    res: (reply: { statusCode?: number }) => ({ statusCode: reply.statusCode ?? 0 }),
  },
  // The message and printf-style arguments never pass through `formatters.log`: censor the strings here.
  hooks: {
    logMethod(this: unknown, args: unknown[], method: (...rest: never[]) => void): void {
      (method as (...rest: unknown[]) => void).apply(
        this,
        args.map((arg) => (typeof arg === 'string' ? scrubDeep(arg) : arg)),
      );
    },
  },
} as const;

/** A line's fields censored (see LOG_CENSORING), the request and reply left to their serialisers. */
function censorLine(object: Record<string, unknown>): Record<string, unknown> {
  const { req, res, ...rest } = object;
  const censored = scrubDeep(rest) as Record<string, unknown>;
  return {
    ...censored,
    ...(req === undefined ? {} : { req }),
    ...(res === undefined ? {} : { res }),
  };
}

/** Path parameters that are credentials (an invitation link's `:token`): never in a log line. */
const SECRET_PARAMS = new Set(['token']);
const SECRET_SEGMENTS: readonly RegExp[] = Object.values(ENDPOINTS).flatMap((row) => {
  const parts = row.path.split('/');
  const secret = parts.findIndex((part) => part.startsWith(':') && SECRET_PARAMS.has(part.slice(1)));
  if (secret < 0) return [];
  const prefix = parts
    .slice(0, secret)
    .map((part) => (part.startsWith(':') ? '[^/?]+' : part))
    .join('/');
  return [new RegExp(`^(${prefix}/)[^/?]+`)];
});

/** Routes whose QUERY is a credential (an OAuth callback's `code` and `state`): logged without it. */
const SECRET_QUERY_PATHS: readonly string[] = [MCP_OAUTH_CALLBACK_PATH];

/** The request URL as logs show it: credential segments replaced. */
export function loggableUrl(url: string): string {
  const path = url.split('?')[0] ?? '';
  if (SECRET_QUERY_PATHS.includes(path) && path !== url) return `${path}?[redacted]`;
  for (const pattern of SECRET_SEGMENTS) if (pattern.test(url)) return url.replace(pattern, '$1[redacted]');
  return url;
}

function codeOfStatus(status: number): ApiErrorCode {
  const match = (Object.entries(STATUS_OF) as [ApiErrorCode, number][]).find(
    ([code, value]) => value === status && code !== 'reauth_required' && code !== 'quota_exceeded',
  );
  if (match !== undefined) return match[0];
  if (status === 413 || status === 415 || status === 422) return 'validation';
  return status >= 500 ? 'server' : 'unknown';
}

export function buildApp(options: BuildOptions): BuiltApp {
  const { config, modules } = options;
  const database = options.database;
  const loggerOptions: FastifyServerOptions =
    options.logger === undefined
      ? {
          logger: {
            level: config.LOG_LEVEL,
            // A file instead of stdout (the local engine in a terminal: core/app-folder/boot.ts).
            ...(config.LOG_FILE === undefined || config.LOG_FILE === '' ? {} : { file: config.LOG_FILE }),
            ...LOG_CENSORING,
          },
        }
      : { loggerInstance: options.logger };
  const app = Fastify({
    ...loggerOptions,
    trustProxy: config.TRUST_PROXY,
    genReqId: (raw) => requestIdOf(raw.headers['x-request-id']),
    childLoggerFactory: (logger, bindings, childOptions, raw) =>
      logger.child({ ...bindings, traceId: traceOf(raw).traceId }, childOptions),
    bodyLimit: 1_048_576,
    // Path parameters may be long (an app's storage key is up to 200 characters, more once percent-encoded).
    routerOptions: { maxParamLength: 1_024 },
    return503OnClosing: true,
  });
  // A connection a client opened and never used does not hold the stop (./http/unused-connections.ts).
  closeUnusedConnectionsOnClose(app);

  // In module order; the first that answers a principal wins (the local identity: the one person of this machine).
  // Whoever answers, core accepts only what ./auth/person.ts built (`isKnownPerson`): any other is refused as unsigned.
  const authenticators = modules.flatMap((module) =>
    module.hooks?.authenticate === undefined ? [] : [module.hooks.authenticate],
  );
  const enrichers = modules.flatMap((module) =>
    module.hooks?.enrichPrincipal === undefined ? [] : [module.hooks.enrichPrincipal],
  );
  const rateBucketers = modules.flatMap((module) =>
    module.hooks?.rateLimitBucket === undefined ? [] : [module.hooks.rateLimitBucket],
  );
  /** The one provider of a hook (two is a wiring mistake: fail at start). */
  type SingleHook =
    'publishRealtime' | 'notify' | 'recordAudit' | 'onlineUsers' | 'blockedBy' | 'emitEvent' | 'meterUsage';
  const single = <K extends SingleHook>(name: K) => {
    const found = modules.flatMap((module) => (module.hooks?.[name] === undefined ? [] : [module.hooks[name]]));
    if (found.length > 1) throw new Error(`server: more than one module provides the \`${name}\` hook`);
    return found[0];
  };
  const publishRealtime = single('publishRealtime');
  const notify = single('notify');
  const recordAudit = single('recordAudit');
  const onlineUsers = single('onlineUsers');
  const blockedBy = single('blockedBy');
  const emitEvent = single('emitEvent');
  const meterUsage = single('meterUsage');
  // Every module's own channels (core/notification-channels.ts); the app sends no mail (L.11).
  const channels = notificationChannelSet(modules);
  const channelGates = modules.flatMap((module) =>
    module.hooks?.channelAllowed === undefined ? [] : [module.hooks.channelAllowed],
  );
  const notificationGates = modules.flatMap((module) =>
    module.hooks?.notificationAllowed === undefined ? [] : [module.hooks.notificationAllowed],
  );
  const targetDescribers = modules.flatMap((module) =>
    module.hooks?.describeReportTarget === undefined ? [] : [module.hooks.describeReportTarget],
  );
  const contentRemovers = modules.flatMap((module) =>
    module.hooks?.removeContent === undefined ? [] : [module.hooks.removeContent],
  );
  const audienceResolvers = modules.flatMap((module) =>
    module.hooks?.resolveAudience === undefined ? [] : [module.hooks.resolveAudience],
  );
  const actionHandlers = modules.flatMap((module) =>
    module.hooks?.realtimeAction === undefined ? [] : [module.hooks.realtimeAction],
  );
  const accessWatchers = modules.flatMap((module) =>
    module.hooks?.accessChanged === undefined ? [] : [module.hooks.accessChanged],
  );
  const projectReleasers = modules.flatMap((module) =>
    module.hooks?.releaseProject === undefined ? [] : [module.hooks.releaseProject],
  );
  const refuseStranger = (principal: Principal): null => {
    services.log.error({ userId: principal.userId }, 'refused a principal that principalFor did not build');
    return null;
  };
  const hooks: ComposedHooks = {
    async authenticateToken(token, from) {
      // The same credential as `Authorization: Bearer`, carried elsewhere (a WebSocket frame): an `authenticate` hook
      // reads only `headers` and `ip` (ModuleHooks.authenticate), so it gets a request view of just those.
      const view = { headers: { ...from.headers, authorization: `Bearer ${token}` }, ip: from.ip };
      return hooks.authenticate(view as FastifyRequest);
    },
    async publishRealtime(db, audience, event, options = {}) {
      await publishRealtime?.(db, audience, event, options, services);
    },
    async notify(db, notification) {
      for (const allowed of notificationGates) if (!(await allowed(notification, services))) return;
      await notify?.(db, notification, services);
    },
    async recordAudit(db, entry) {
      await recordAudit?.(db, entry, services);
    },
    async resolveAudience(db, resource) {
      for (const resolve of audienceResolvers) {
        const answer = await resolve(db, resource, services);
        if (answer !== null) return answer;
      }
      return null;
    },
    async realtimeAction(action, context) {
      for (const handle of actionHandlers) if (await handle(action, context)) return true;
      return false;
    },
    async accessChanged(db, userIds) {
      if (userIds.length === 0) return;
      for (const watch of accessWatchers) await watch(db, userIds, services);
    },
    async onlineUsers(userIds) {
      if (userIds.length === 0 || onlineUsers === undefined) return new Set();
      return onlineUsers(userIds, services);
    },
    async blockedBy(userId) {
      return blockedBy === undefined ? new Set() : blockedBy(userId, services);
    },
    async emitEvent(db, event) {
      await emitEvent?.(db, event, services);
    },
    async meterUsage(db, usage) {
      await meterUsage?.(db, usage, services);
    },
    notificationChannels: () => channels,
    async channelAllowed(notification, channelId) {
      for (const allowed of channelGates) if (!(await allowed(notification, channelId, services))) return false;
      return true;
    },
    async describeReportTarget(db, target) {
      for (const describe of targetDescribers) {
        const answer = await describe(db, target, services);
        if (answer !== null) return answer;
      }
      return null;
    },
    async removeContent(db, target) {
      for (const remove of contentRemovers) if (await remove(db, target, services)) return true;
      return false;
    },
    async releaseProject(projectId) {
      const released: ProjectRelease[] = [];
      for (const release of projectReleasers) {
        // One module failing to let go never stops the others (or the delete): it is logged, and not reported.
        const answer = await release(projectId, services).catch((error: unknown) => {
          services.log.warn({ err: error, projectId }, 'a module could not let go of a deleted project');
          return null;
        });
        if (answer !== null) released.push(answer);
      }
      return released;
    },
    async authenticate(request) {
      let principal: Principal | null = null;
      for (const authenticate of authenticators) {
        principal = await authenticate(request, services);
        if (principal !== null) break;
      }
      if (principal === null) return null;
      // Checked as authenticated (before any module adds to it) and as it leaves (after).
      if (!isKnownPerson(principal)) return refuseStranger(principal);
      for (const enrich of enrichers) principal = await enrich(principal, services, request);
      return isKnownPerson(principal) ? principal : refuseStranger(principal);
    },
  };
  // The vendors' own model lists ask no vendor once the engine stops (./llm/live-catalogue.ts › stop).
  const live = options.models === undefined ? createLiveCatalogue(config, { log: app.log }) : undefined;
  if (live !== undefined) {
    app.addHook('onClose', (_instance, done) => {
      live.stop();
      done();
    });
  }
  const services: AppServices = {
    config,
    db: database.db,
    storage: options.storage ?? createStorage(config),
    models: options.models ?? createGateway(config, configuredProviders(config), live === undefined ? {} : { live }),
    log: app.log,
    now: options.now ?? (() => new Date()),
    hooks,
  };
  // A query that would wait on its own transaction, or a wait past the guard's limit (./db/connection-guard.ts), is
  // an error, logged here with its stack.
  database.reportGuard((error, kind) => {
    app.log.error({ err: error, kind }, 'the database guard refused a query or reported a long hold');
  });
  database.strictHolds(config.STRICT_DB_HOLDS);
  // Local mode runs a subset of the modules: a piece of one module that needs another asks (./running-modules.ts).
  setRunningModules(
    services,
    modules.map((module) => module.id),
  );

  // Every answer names its request; the trace is echoed for the caller's tooling.
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('traceparent', traceOf(request.raw).traceparent);
  });
  registerCors(app, config.CORS_ORIGINS);
  if (config.RATE_LIMIT_PER_MINUTE > 0) {
    app.addHook('onRequest', async (request) => {
      if (!request.url.startsWith('/v1/')) return;
      // A module may place the request in a bucket of its own (the hub link's in-process calls); else the client's.
      let placed: RateLimitPlacement | null = null;
      for (const bucketer of rateBucketers) {
        placed = bucketer(request, services);
        if (placed !== null) break;
      }
      const { bucket, key, limit } = placed ?? {
        bucket: 'global',
        // The client, also through the LAN page (it forwards on loopback and names the client: ./http/client-ip.ts).
        key: requestClientKey(request, config.TRUST_PROXY),
        limit: config.RATE_LIMIT_PER_MINUTE,
      };
      try {
        await consume(database.db, { bucket, limit, windowSeconds: 60 }, key, services.now());
      } catch (error) {
        // Over the limit: refused. The counter store unreachable: let it through (GET /v1/status must still answer;
        // the routes that need the database fail on their own), and say so.
        if (error instanceof HttpError) throw error;
        request.log.warn({ err: error }, 'global rate limit unavailable');
      }
    });
  }

  app.setErrorHandler(async (error, request, reply) => {
    if (error instanceof HttpError) {
      if (error.status >= 500) request.log.error({ err: error }, 'request failed');
      return reply.code(error.status).headers(error.headers).send(error.body(request.id));
    }
    const status =
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    if (status >= 500) {
      request.log.error({ err: error }, 'request failed');
      const body = new HttpError('server', 'Internal error.').body(request.id);
      return reply.code(500).send(body);
    }
    // Fastify's own 4xx (a malformed JSON body, a wrong content type, a body too large): no detail echoed back.
    const code = codeOfStatus(status);
    const message = error instanceof Error && 'code' in error ? `Bad request (${String(error.code)}).` : 'Bad request.';
    return reply.code(status).send(new HttpError(code, message, { status }).body(request.id));
  });
  app.setNotFoundHandler(async (request, reply) =>
    reply
      .code(404)
      .send(
        new HttpError('not_found', `No route ${request.method} ${request.url.split('?')[0] ?? ''}.`).body(request.id),
      ),
  );

  // Liveness: the process answers. Readiness: it can serve (database reachable, schema current, not shutting down).
  let draining = false;
  const sources = migrationSources(modules);
  app.get('/healthz', (_request, reply) => reply.send({ status: 'ok' }));
  app.get('/readyz', async (request, reply) => {
    const problems: string[] = [];
    if (draining) problems.push('shutting down');
    try {
      await database.ping();
      const pending = await database.pendingMigrations(sources);
      if (pending.length > 0) problems.push(`${String(pending.length)} migrations pending`);
    } catch (error) {
      request.log.warn({ err: error }, 'readiness: database unreachable');
      problems.push('database unreachable');
    }
    if (problems.length === 0) return { status: 'ready' };
    return reply.code(503).send(new HttpError('unavailable', `Not ready: ${problems.join(', ')}.`).body(request.id));
  });

  // Raw bytes (an upload's chunks): the route's own `bodyLimit` caps them.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });
  const routes = createRoutes(app, services);
  for (const module of modules) module.routes?.(routes, services);
  for (const module of modules) module.http?.(app, services);

  const handlers: Record<string, JobHandler> = {
    'core.housekeeping': async () => {
      await pruneRateLimits(database.db, services.now());
      await pruneIdempotencyKeys(database.db, services.now());
      // a window of rows per statement, the event loop's turn between (./jobs/prune.ts): a backlog never stalls the app
      await pruneFinishedJobs(database.db, services.now());
      await pruneDeliveredLinkRows(database.db, services.now());
    },
  };
  for (const module of modules) {
    const jobs = typeof module.jobs === 'function' ? module.jobs(services) : (module.jobs ?? {});
    for (const [type, handler] of Object.entries(jobs)) {
      if (type in handlers) throw new Error(`server: two modules handle the job type '${type}'`);
      handlers[type] = handler;
    }
  }
  const worker = new JobWorker({
    db: database.db,
    handlers,
    log: app.log.child({ component: 'jobs' }),
    concurrency: config.JOBS_CONCURRENCY,
    pollMs: config.JOBS_POLL_MS,
  });

  return {
    app,
    services,
    worker,
    endpoints: routes.registered,
    routeSpecs: routes.specs,
    drain() {
      draining = true;
    },
  };
}
