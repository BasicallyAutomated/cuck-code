/**
 * A server module: one folder per feature (`server/features/<id>/`), mirroring the client's feature folders, listed
 * once in server/features/index.ts. It brings its own routes (contract endpoints), migrations, background jobs,
 * hooks and demo data. Removing one: delete the folder and its list entry (docs/backend/README.md › Removing a
 * module; `pnpm feature:remove` does not reach server/ yet).
 * Recipe: docs/recipes/add-a-server-module.md.
 */
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type {
  AuditEntry,
  NewNotification,
  NotificationChannel,
  PlatformEvent,
  ProjectRelease,
  UsageReport,
  PublishOptions,
  RealtimeActionContext,
  RealtimeAudience,
  RealtimeEvent,
  RealtimeAction,
} from './events.ts';
import type { ServerConfig } from './config.ts';
import type { CoreTables, Db } from './db/database.ts';
import type { Principal } from './auth/principal.ts';
import type { Routes } from './http/routes.ts';
import type { JobHandler } from './jobs/queue.ts';
import type { ModelGateway } from './llm/gateway.ts';
import type { ObjectStorage } from './storage/storage.ts';

/** What every module and handler can use. */
export interface AppServices {
  readonly config: ServerConfig;
  /** The bare handle, outside the request's transaction (the job worker, local mode's system-handle routes). */
  readonly db: Db;
  /** File bytes (STORAGE_DRIVER: local disk or S3-compatible). */
  readonly storage: ObjectStorage;
  /** The models (LLM_MODELS) and the providers serving them, with fallbacks. */
  readonly models: ModelGateway;
  readonly log: FastifyBaseLogger;
  /** Now (tests move it). */
  readonly now: () => Date;
  readonly hooks: ComposedHooks;
}

/**
 * The extension points between modules. Core composes them across LOCAL_MODULES; a module provides the hooks it
 * owns. `authenticate` is tried in module order, the first principal wins (the local identity first), and core accepts
 * only the one local person (core/auth/principal.ts › isLocalPerson).
 */
/** Something reported (src/api/contract/moderation.ts › ReportTarget). */
export interface ReportTargetRef {
  readonly kind: 'message' | 'person' | 'conversation' | 'app' | 'file';
  readonly id: string;
  readonly conversationId?: string;
}

/** What the moderators see of a reported target, read when it is reported (the reporter can see it then). */
export interface ReportTargetInfo {
  /** In a few words: a name, the start of a message, a title. */
  readonly label: string;
  /** The person it is about (the target itself, or the content's author); null when none (an assistant reply). */
  readonly subjectId: string | null;
  /** The reported text; empty when there is none. */
  readonly excerpt: string;
  /** Messages around a reported message, oldest first (CaseContextMessage); empty for other targets. */
  readonly context: readonly {
    readonly id: string;
    readonly author: { readonly id: string; readonly displayName: string; readonly avatarUrl: string | null };
    readonly text: string;
    readonly createdAt: string;
    readonly reported: boolean;
  }[];
}

/** Where a request counts against the API's rate limit (`ModuleHooks.rateLimitBucket`). */
export interface RateLimitPlacement {
  /** Names the counter (`app-link`). */
  readonly bucket: string;
  /** Whose count it is within the bucket (hashed before it is stored). */
  readonly key: string;
  /** Requests a minute (0: not limited). */
  readonly limit: number;
}

export interface ModuleHooks {
  /**
   * Turns a request's credentials into a Principal (null: not signed in, refused, or not this module's kind of
   * credential: the next module's hook is tried). It reads only `headers` and `ip`: the same hook authenticates the
   * token of a realtime `hello` frame (`ComposedHooks.authenticateToken`).
   */
  readonly authenticate?: (request: FastifyRequest, services: AppServices) => Promise<Principal | null>;
  /**
   * Adds to a signed-in principal (e.g. what a request's own credential carries). `request` is the request (or
   * the realtime frame's view of one: `headers` and `ip`) the principal was authenticated from.
   */
  readonly enrichPrincipal?: (
    principal: Principal,
    services: AppServices,
    request: FastifyRequest,
  ) => Promise<Principal>;
  /**
   * Places a `/v1` request in a rate-limit bucket of its own instead of the global per-client one
   * (RATE_LIMIT_PER_MINUTE, keyed by `request.ip`); null: not this module's to place. App-link puts the hub link's
   * in-process calls in theirs, so the link and the person's own page can never lock each other out (2026-11-23).
   * The first module that answers wins. Runs before authentication: decide from what a client cannot forge.
   */
  readonly rateLimitBucket?: (request: FastifyRequest, services: AppServices) => RateLimitPlacement | null;

  // ── Cross-module events (./events.ts). Each has at most one provider; with none, a call is a no-op, so a module
  // can always call them and removing the provider never breaks a caller.

  /** Sends a realtime event (the realtime module). In the caller's transaction: it goes out only if that commits. */
  readonly publishRealtime?: (
    db: Kysely<CoreTables>,
    audience: RealtimeAudience,
    event: RealtimeEvent,
    options: PublishOptions,
    services: AppServices,
  ) => Promise<void>;
  /** Stores an in-app notification and delivers it (the notifications module). In the caller's transaction. */
  readonly notify?: (db: Kysely<CoreTables>, notification: NewNotification, services: AppServices) => Promise<void>;
  /** Appends to the organisation's audit log (the audit module). In the caller's transaction. */
  readonly recordAudit?: (db: Kysely<CoreTables>, entry: AuditEntry, services: AppServices) => Promise<void>;
  /**
   * Who may see `resource` (`<kind>:<id>`, `conversation:c-1`): the user ids, or null when the kind is not this
   * module's. `db` is the asking user's tenant transaction, so a resource they cannot see answers `[]`. The first
   * module answering non-null wins. Realtime uses it to address `typing` and to check `viewing`.
   */
  readonly resolveAudience?: (
    db: Kysely<CoreTables>,
    resource: string,
    services: AppServices,
  ) => Promise<readonly string[] | null>;
  /**
   * A realtime action from a client (voice, calls, code…): true when this module handled it. The realtime module
   * handles `typing` and `viewing` itself; an action no module claims is dropped.
   */
  readonly realtimeAction?: (action: RealtimeAction, context: RealtimeActionContext) => Promise<boolean>;
  /**
   * What these users may access changed: sessions revoked or signed out, a password reset, a switched or lost
   * organisation. Whatever holds their credentials open (realtime: its WebSocket connections) checks them again now,
   * instead of at its next periodic check. In the caller's transaction: it goes out only if that commits. Every
   * module's runs. Call it from any change that ends or narrows a user's access.
   */
  readonly accessChanged?: (db: Kysely<CoreTables>, userIds: readonly string[], services: AppServices) => Promise<void>;
  /**
   * Which of `userIds` are online now (the realtime module: they hold an open connection). Presence is the person's
   * own, the same in every organisation. At most one provider; with none, everyone is `offline`. Modules that answer
   * a `Person` (the directory, participants, contacts, the calendar's people) set `presence` from it.
   */
  readonly onlineUsers?: (userIds: readonly string[], services: AppServices) => Promise<ReadonlySet<string>>;
  /**
   * May this notification reach its user? (Moderation: not from someone they blocked, nor from a person or a
   * conversation they muted.) Every module's runs; any false drops it before it is stored. System scope.
   */
  readonly notificationAllowed?: (notification: NewNotification, services: AppServices) => Promise<boolean>;
  /**
   * A platform event happened (`message.created`, `app.published`…): the module that delivers events outside
   * (developers: webhooks) records and queues them. In the caller's transaction, so an event exists only if the work
   * that caused it committed. At most one provider; with none, a call is a no-op.
   */
  readonly emitEvent?: (db: Kysely<CoreTables>, event: PlatformEvent, services: AppServices) => Promise<void>;
  /**
   * Work that counts against a plan was done (chat: a reply, its tokens): the billing module adds it to the
   * organisation's usage for the period. In the caller's transaction. At most one provider; with none, a no-op.
   */
  readonly meterUsage?: (db: Kysely<CoreTables>, usage: UsageReport, services: AppServices) => Promise<void>;
  /** Delivery channels this module adds to the set (push; core/notification-channels.ts). Every module's are used. */
  readonly notificationChannels?: readonly NotificationChannel[];
  /**
   * May this notification be delivered on this channel to this user? (Push: their per-kind preferences.) Every
   * module's runs; any false skips the channel. System scope.
   */
  readonly channelAllowed?: (
    notification: { readonly userId: string; readonly kind: string },
    channelId: string,
    services: AppServices,
  ) => Promise<boolean>;
  /** The people `userId` blocked (moderation). At most one provider; with none, nobody is blocked. System scope. */
  readonly blockedBy?: (userId: string, services: AppServices) => Promise<ReadonlySet<string>>;
  /**
   * A report's target as the reporter sees it (`db`: their tenant transaction), or null when the kind is not this
   * module's. The module owning the kind answers; one it cannot see throws `not_found`. The first non-null wins.
   */
  readonly describeReportTarget?: (
    db: Kysely<CoreTables>,
    target: ReportTargetRef,
    services: AppServices,
  ) => Promise<ReportTargetInfo | null>;
  /**
   * A moderator removes reported content for everyone (moderation's `removeContent`): true when this module owned
   * the target and removed it. The first true wins.
   */
  readonly removeContent?: (db: Kysely<CoreTables>, target: ReportTargetRef, services: AppServices) => Promise<boolean>;
  /**
   * A coding project is being deleted (`deleteCodeProject`, server/features/code/projects-delete.ts), after its checks
   * and before its rows go: a module holding something about it OUTSIDE this database lets go of it now (app-link:
   * the hub's job link). Answers what it let go of, or null when it held nothing. System scope, outside any
   * transaction (it may call the network); a failure is answered (`ok: false`), not thrown. Every module's runs.
   */
  readonly releaseProject?: (projectId: string, services: AppServices) => Promise<ProjectRelease | null>;
}

export interface ComposedHooks {
  authenticate(request: FastifyRequest): Promise<Principal | null>;
  /** The principal of a bearer token that did not come in a header (the realtime `hello` frame). */
  authenticateToken(
    token: string,
    from: { readonly ip: string; readonly headers: FastifyRequest['headers'] },
  ): Promise<Principal | null>;
  publishRealtime(
    db: Kysely<CoreTables>,
    audience: RealtimeAudience,
    event: RealtimeEvent,
    options?: PublishOptions,
  ): Promise<void>;
  notify(db: Kysely<CoreTables>, notification: NewNotification): Promise<void>;
  recordAudit(db: Kysely<CoreTables>, entry: AuditEntry): Promise<void>;
  /** Null: no module knows the resource's kind. */
  resolveAudience(db: Kysely<CoreTables>, resource: string): Promise<readonly string[] | null>;
  realtimeAction(action: RealtimeAction, context: RealtimeActionContext): Promise<boolean>;
  accessChanged(db: Kysely<CoreTables>, userIds: readonly string[]): Promise<void>;
  /** The subset of `userIds` online now (empty without a provider). */
  onlineUsers(userIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** The people `userId` blocked (empty without a provider). */
  blockedBy(userId: string): Promise<ReadonlySet<string>>;
  /** Hands a platform event to whoever delivers events outside (a no-op without one). */
  emitEvent(db: Kysely<CoreTables>, event: PlatformEvent): Promise<void>;
  /** Counts work against the organisation's plan (a no-op without a billing module). */
  meterUsage(db: Kysely<CoreTables>, usage: UsageReport): Promise<void>;
  /** The delivery channels: every module's own (core/notification-channels.ts). */
  notificationChannels(): readonly NotificationChannel[];
  /** Whether `channelId` may deliver a notification of this kind to this user (true without a gate). */
  channelAllowed(notification: { readonly userId: string; readonly kind: string }, channelId: string): Promise<boolean>;
  /** Null: no module knows the target's kind. */
  describeReportTarget(db: Kysely<CoreTables>, target: ReportTargetRef): Promise<ReportTargetInfo | null>;
  /** False: no module removed it. */
  removeContent(db: Kysely<CoreTables>, target: ReportTargetRef): Promise<boolean>;
  /** What every module let go of for a project being deleted (empty: none held anything outside the database). */
  releaseProject(projectId: string): Promise<readonly ProjectRelease[]>;
}

export interface ServerModule {
  /** The client feature id it serves (`projects`), or a core area (`auth`, `orgs`). Also its migrations' namespace. */
  readonly id: string;
  /** Its migrations folder (`new URL('./migrations/', import.meta.url)`), if it has tables. */
  readonly migrations?: URL;
  /** Registers its routes: each one a contract endpoint (`routes.add('listOrgs', …)`). */
  readonly routes?: (routes: Routes, services: AppServices) => void;
  /** Its background jobs, by type (`<id>.<what>`); a function when the handlers need the services. */
  readonly jobs?:
    Readonly<Record<string, JobHandler>> | ((services: AppServices) => Readonly<Record<string, JobHandler>>);
  readonly hooks?: ModuleHooks;
  /**
   * Plain HTTP beside the contract, for what is not an endpoint: a signed download link's bytes, a WebSocket upgrade
   * on `app.server`, a lifecycle hook (`app.addHook('preClose', …)`: end open streams before shutdown). Called once,
   * after every module's routes. Keep it rare: endpoints go through `routes`.
   */
  readonly http?: (app: FastifyInstance, services: AppServices) => void;
  /**
   * A one-time data step after the migrations and before the engine listens (no request, no session answering yet):
   * the project-folders module's folder move (L.14). Runs at every start, so it must be a no-op once done; it should
   * log and not throw, since a throw stops the start.
   */
  readonly afterMigrate?: (services: AppServices) => Promise<void>;
}

/** Declares a module (identity: it only checks the shape). */
export function defineModule(module: ServerModule): ServerModule {
  return module;
}
