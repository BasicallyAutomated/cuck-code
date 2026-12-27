/**
 * What modules tell each other about, through the hooks in ./module.ts (`services.hooks.publishRealtime`, `notify`,
 * `recordAudit`, `resolveAudience`, `realtimeAction`). The shapes live here, in core, so a module that sends a
 * notification or records an audit event does not import the module that stores it: removing the provider (its
 * folder and its line in server/features/index.ts) turns the calls into no-ops, nothing else changes.
 *
 *   await ctx.services.hooks.recordAudit(ctx.db, { orgId, action: 'member.removed', … });
 *   await ctx.services.hooks.notify(ctx.db, { userId, orgId, kind: 'mention', title, body, conversationId });
 *   await ctx.services.hooks.publishRealtime(ctx.db, { users: participantIds }, { type: 'message.created', message });
 *
 * Pass the request's transaction (`ctx.db`): each one writes in it, so the event exists only if the change commits.
 */
import type { Kysely } from 'kysely';
import type {
  AppNotification,
  AuditAction,
  AuditTargetKind,
  EventPayloads,
  EventType,
  NotificationKind,
  NotificationSubject,
  RealtimeAction,
  RealtimeEvent,
} from '../../src/api/contract/index.ts';
import type { Principal } from './auth/principal.ts';
import type { CoreTables } from './db/database.ts';
import type { AppServices } from './module.ts';

export type { RealtimeAction, RealtimeEvent };

/**
 * Who a realtime event is for: these users, or everyone working in an organisation (the one their session has
 * current). `except` leaves one user out (whoever caused it: their own typing).
 */
export type RealtimeAudience =
  | {
      readonly users: readonly string[];
      /** Only while they work in this organisation (an org's notification); absent: wherever they work. */
      readonly org?: string;
      readonly except?: string;
    }
  | { readonly org: string; readonly except?: string };

export interface PublishOptions {
  /**
   * Not stored, so not replayed after a reconnect: for what is stale a second later (typing, terminal output, a
   * call's audio levels). Cheaper, and lossy by design. Default: stored for REALTIME_REPLAY_SECONDS.
   */
  readonly ephemeral?: boolean;
}

/** A new in-app notification for one user (src/api/contract/notifications.ts › AppNotification). */
export interface NewNotification {
  readonly userId: string;
  /** The organisation it belongs to (listed only while the user works there), or null: everywhere (an invitation). */
  readonly orgId: string | null;
  readonly kind: NotificationKind;
  readonly title: string;
  readonly body: string;
  readonly actorId?: string;
  readonly conversationId?: string;
  readonly messageId?: string;
  readonly subject?: NotificationSubject;
}

/** One audit log entry (src/api/contract/admin.ts › AuditEvent). `at` and the hash chain are the audit module's. */
export interface AuditEntry {
  readonly orgId: string;
  readonly action: AuditAction;
  readonly actorId: string;
  readonly actorName: string;
  readonly targetKind: AuditTargetKind;
  readonly targetId: string;
  readonly targetLabel: string;
  /** The client address (`request.ip`), when known. */
  readonly ipAddress?: string | null;
  /** Anything more (before/after values): stored and chained, not part of the contract's AuditEvent. */
  readonly details?: Readonly<Record<string, unknown>>;
}

/**
 * What a module let go of when a coding project was deleted (`ModuleHooks.releaseProject`): something it held about
 * the project OUTSIDE this database. `hub-job`: the project's link to a job on the linked hub (app-link), so the hub's
 * job no longer names a project that is gone. `ok` false: it could not be told (offline, or it refused).
 */
export type ProjectRelease =
  | { readonly kind: 'hub-job'; readonly ok: boolean }
  /** A module deleted its own rows (and files) of the project: what it removed, by name (a count each). */
  | { readonly kind: 'removed'; readonly module: string; readonly removed: Readonly<Record<string, number>> };

/** What a module's `realtimeAction` hook gets with a client action. */
export interface RealtimeActionContext {
  readonly principal: Principal;
  readonly services: AppServices;
  /** This connection (one per app instance). */
  readonly connectionId: string;
  /** Runs `fn` in the user's row-level-security transaction (their current organisation). */
  tenant<R>(fn: (db: Kysely<CoreTables>) => Promise<R>): Promise<R>;
  /** Sends an event to this connection only (an answer: `code.lsp.response`). Not stored, not replayed. */
  reply(event: RealtimeEvent): void;
}

/**
 * Something that happened, as the platform's event catalog names it (src/api/contract/events.ts): what webhooks
 * subscribe to (the developers module). `data` is the catalog's payload for `type`: ids, never secrets.
 */
export interface PlatformEvent<T extends EventType = EventType> {
  readonly orgId: string;
  readonly type: T;
  readonly data: EventPayloads[T];
  /**
   * The people who may see what it is about (a conversation's participants, a file's owner): a person's webhook only
   * gets events they could see themselves. Absent: everyone in the organisation (an app was published).
   */
  readonly audience?: readonly string[];
}

/** Who a notification is delivered to, as a channel needs to know them. */
export interface Recipient {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly orgId: string | null;
}

/**
 * A delivery channel: where a notification goes besides the in-app center (docs/backend/README.md › Notifications).
 * The notifications module owns email; another module adds its own through the `notificationChannels` hook (push).
 */
export interface NotificationChannel {
  /** Names its jobs and logs (`email`). */
  readonly id: string;
  /** Whether the deployment has this channel on. */
  enabled(services: AppServices): boolean;
  /** Runs after commit, at least once: make it safe to run twice. */
  deliver(notification: AppNotification, recipient: Recipient, services: AppServices): Promise<void>;
}

/** What a meter counts, reported by whoever does the work (billing keeps the ledger). */
export interface UsageReport {
  readonly orgId: string;
  /** `messages` (a reply produced), `tokens` (model tokens in and out). */
  readonly meter: 'messages' | 'tokens';
  readonly amount: number;
}
