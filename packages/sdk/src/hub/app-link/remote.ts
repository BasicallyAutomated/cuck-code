/**
 * Hub API 2.1: the link as a full remote (ledger P.3 and P.4, the app's half; 2026-11-17 Q10: the people the hub
 * permits may do everything from AutoHUB that the app can do, and who is permitted is the hub's call, P.24). The hub
 * asks over the stream (`request` frames) and the app answers with a `reply` item, as in 2.0. New in 2.1:
 *
 *   api.call            any call of the app's own Code API ({method, path, query, body}), run in-process AS THE APP'S
 *                       LOCAL PERSON, the hub's actor logged; a hidden project is `not_found`; the app's link itself
 *                       (`/v1/app-link…`) is never reachable from the hub; a streaming endpoint is `unsupported` (use
 *                       the typed session ops and `events.subscribe`)
 *   events.subscribe    relays a session's turn events or a project's realtime events up as `events` items, in order,
 *   events.unsubscribe  each with an id the hub resumes after once the stream dropped (./events.ts)
 *   machines.list       the app's machines (with AutoHUB plugged in, L.20 adds the fleet agents)
 *   testRuns.get        one test run of a project
 *   sessions.start      a session (optionally with its first prompt), sessions.steer (a turn), sessions.stop (its end)
 *   tasks.handoff       a hub task handed to a new session of a project (once per hub task)
 *   projects.linkJob    the hub job (a Launch Site project) a project belongs to, kept on the app project
 *   projects.unlinkJob  the project leaves its hub job (the hub unlinked it, or the job is gone there)
 *
 * 2.2 (capabilities `turnOptions`, `terminalInput`):
 *
 *   sessions.start, sessions.steer   also carry the turn's `modelId` (or `auto`), `effort` and `context`, exactly as the
 *                                    app's own composer sends them (`AppLinkTurnOptions`)
 *   terminals.input                  types into a terminal the hub opened through the link (`api.call POST
 *   terminals.resize                 /v1/code/projects/:id/terminals`); any other terminal is `not_found`
 *
 * Every reply passes the app's secret check before it is signed: secret VALUES never go up, only references.
 * A 2.0 hub never sends these; an op the app does not know (or does not offer) is answered `unsupported`.
 */
import type { AppLinkEventTopic } from './events.ts';
import type { AppLinkJson } from './wire.ts';

/** The HTTP methods `api.call` may use. */
export const APP_LINK_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type AppLinkApiMethod = (typeof APP_LINK_API_METHODS)[number];

/** What the app's Code API answered `api.call`: its status and body (scrubbed, hidden projects left out). */
export interface AppLinkApiResult {
  readonly status: number;
  readonly body: AppLinkJson;
}

/** A session's permission mode as the hub asks for it (no remote ceiling for permitted people, Q10). */
export type AppLinkPermissionMode = 'ask' | 'acceptEdits' | 'plan' | 'auto' | 'bypass';
export const APP_LINK_PERMISSION_MODES = [
  'ask',
  'acceptEdits',
  'plan',
  'auto',
  'bypass',
] as const satisfies readonly AppLinkPermissionMode[];

/** 2.2: the literal `modelId` that asks the app to route the turn over its routing ladder (main-turn Auto). */
export const APP_LINK_AUTO_MODEL = 'auto';

/** 2.2: how hard the model thinks on a turn (the app's `CodeEffort`). */
export type AppLinkEffort = 'low' | 'medium' | 'high' | 'max';
export const APP_LINK_EFFORTS = ['low', 'medium', 'high', 'max'] as const satisfies readonly AppLinkEffort[];

/** 2.2: what the person's editor shows beside the message (the app's `CodeMessageContext`). */
export interface AppLinkTurnContext {
  /** Root-relative paths of the files open in the editor. */
  readonly openFiles?: readonly string[];
  readonly selection?: { readonly path: string; readonly startLine: number; readonly endLine: number };
}

/**
 * 2.2 (capability `turnOptions`): what a turn started from the hub asks for, as `SendCodeMessageRequest.modelId`,
 * `effort` and `context` do from the app's own composer. Absent: what the app's composer leaves out (the session's
 * routing decides the model: Auto while its routing mode is on, else the host's default).
 */
export interface AppLinkTurnOptions {
  /** A model id from GET /v1/models, or `APP_LINK_AUTO_MODEL` (`auto`): route this turn over the routing ladder. */
  readonly modelId?: string;
  readonly effort?: AppLinkEffort;
  readonly context?: AppLinkTurnContext;
}

/** A hub task handed to the app (P.4 "hand off a task"). */
export interface AppLinkHandoffTask {
  /** The hub's id for the task: a task is handed off once (asking again answers the same session). */
  readonly hubTaskId: string;
  readonly title: string;
  readonly description?: string;
  /** Where the task lives at the hub (shown in the session's first prompt). */
  readonly url?: string;
  /**
   * P.6/P.7 (./work.ts): the hub's id for the piece of work this hand-off is (its `CuckAiWork`); the app reports how it
   * ended with `POST workDone` naming it. Absent: the app reports under `hubTaskId`.
   */
  readonly workId?: string;
  /** The task's acceptance notes, its definition of done: the session's goal and what the verifier checks. */
  readonly acceptance?: string;
  /** How many agent turns the verifier may send back before the work is reported `failed` (1…10, default 3). */
  readonly maxAttempts?: number;
}

/** The ops a 2.1 hub may ask (2.0's three plus the remote ones). */
export type AppLinkRemoteRequest =
  | {
      readonly op: 'api.call';
      readonly method: AppLinkApiMethod;
      /** The Code API path, `/v1/…`, with no query string. */
      readonly path: string;
      readonly query?: Readonly<Record<string, string>>;
      readonly body?: AppLinkJson;
    }
  | {
      readonly op: 'events.subscribe';
      /** The hub's id for the subscription (its `events` items name it). */
      readonly subscriptionId: string;
      readonly topic: AppLinkEventTopic;
      /** Resume: the id of the last event the hub holds; only later ones come (null: from now). */
      readonly after?: string | null;
      /** With `after`: the seq of that event, so the app numbers what follows after it (default 0). */
      readonly afterSeq?: number;
      /** A session topic only: relay this turn (a message id) from its start, then every later one. */
      readonly fromTurn?: string;
    }
  | { readonly op: 'events.unsubscribe'; readonly subscriptionId: string }
  | { readonly op: 'machines.list' }
  | { readonly op: 'testRuns.get'; readonly projectId: string; readonly runId: string }
  | ({
      readonly op: 'sessions.start';
      readonly projectId: string;
      readonly title?: string;
      readonly permissionMode?: AppLinkPermissionMode;
      /** The first prompt: the session's first turn starts at once (2.2: with the options, when it has them). */
      readonly prompt?: string;
    } & AppLinkTurnOptions)
  | ({
      readonly op: 'sessions.steer';
      readonly sessionId: string;
      readonly content: string;
      /** The turn's id (a UUID the hub picks, so asking again re-attaches instead of starting a second turn). */
      readonly messageId?: string;
    } & AppLinkTurnOptions)
  | {
      readonly op: 'sessions.stop';
      readonly sessionId: string;
      /** The turn to stop (default: the one running). */
      readonly messageId?: string;
    }
  | {
      readonly op: 'tasks.handoff';
      readonly projectId: string;
      readonly task: AppLinkHandoffTask;
      readonly permissionMode?: AppLinkPermissionMode;
    }
  | {
      readonly op: 'projects.linkJob';
      readonly projectId: string;
      readonly launchSiteJobId: string;
      readonly businessId: string;
    }
  | {
      readonly op: 'projects.unlinkJob';
      readonly projectId: string;
      /** Only when the project is linked to this job (a stale unlink never drops a newer link). */
      readonly launchSiteJobId?: string;
    }
  /** 2.2 (capability `terminalInput`): keystrokes into a terminal the hub opened through the link, in order. */
  | { readonly op: 'terminals.input'; readonly projectId: string; readonly terminalId: string; readonly data: string }
  /** 2.2 (capability `terminalInput`): the terminal's size after the hub's view was fitted (1…1000 each). */
  | {
      readonly op: 'terminals.resize';
      readonly projectId: string;
      readonly terminalId: string;
      readonly cols: number;
      readonly rows: number;
    };

export type AppLinkRemoteOp = AppLinkRemoteRequest['op'];

/** Every op of 2.1's remote, in one list (the app's dispatcher and the hub's tools name these). */
export const APP_LINK_REMOTE_OPS = [
  'api.call',
  'events.subscribe',
  'events.unsubscribe',
  'machines.list',
  'testRuns.get',
  'sessions.start',
  'sessions.steer',
  'sessions.stop',
  'tasks.handoff',
  'projects.linkJob',
  'projects.unlinkJob',
  'terminals.input',
  'terminals.resize',
] as const satisfies readonly AppLinkRemoteOp[];

/** 2.2: what `terminals.input` and `terminals.resize` answer (the terminal they reached). */
export interface AppLinkTerminalAction {
  readonly projectId: string;
  readonly terminalId: string;
}

/** What `sessions.start`, `sessions.steer` and `tasks.handoff` answer. */
export interface AppLinkSessionStarted {
  readonly sessionId: string;
  readonly projectId: string;
  /** The turn started (null: a session started without a prompt). */
  readonly messageId: string | null;
}

export interface AppLinkHandoffResult extends AppLinkSessionStarted {
  readonly hubTaskId: string;
  /** True when the task had been handed off before (the same session is answered). */
  readonly existing: boolean;
}

export interface AppLinkSessionStopped {
  readonly sessionId: string;
  /** The turn told to stop (null: none was running). */
  readonly messageId: string | null;
}

/** The hub job a project belongs to (`projects.linkJob`; P.5 and P.8 read it). */
export interface AppLinkLinkedJob {
  readonly projectId: string;
  readonly launchSiteJobId: string;
  readonly businessId: string;
  readonly linkedAt: string;
}

/** What `projects.unlinkJob` answers: the job it had (null: it was not linked, or to another job). */
export interface AppLinkJobUnlinkResult {
  readonly projectId: string;
  readonly unlinked: AppLinkLinkedJob | null;
}

/** What `events.subscribe` answers. */
export interface AppLinkSubscribed {
  readonly subscriptionId: string;
  /** The `after` the relay continues from (null: from now or from `fromTurn`). */
  readonly resumedAfter: string | null;
  /** True when `after` was older than what the app can replay (the hub refetches what it shows). */
  readonly gap: boolean;
}

/**
 * The reply error codes of the remote (a reply's `error.code`). An `api.call` refusal from the Code API itself keeps
 * that API's own code (`not_found`, `validation`, `forbidden`…), with `status` in `api.call`'s result instead.
 *  - unsupported      the op is unknown here or not offered (a 2.0 app, the negative control)
 *  - not_found        no such project, session or run, or one the person hid
 *  - invalid          the request is malformed (a path outside `/v1/`, a missing field)
 *  - forbidden        never reachable from the hub (the link's own routes)
 *  - secret-withheld  the answer held a secret value: nothing was sent
 */
export const APP_LINK_REMOTE_ERRORS = ['unsupported', 'not_found', 'invalid', 'forbidden', 'secret-withheld'] as const;
export type AppLinkRemoteError = (typeof APP_LINK_REMOTE_ERRORS)[number];

/** Whether a request names one of 2.1's remote ops (a hub built against 2.0 never sends one). */
export const isAppLinkRemoteOp = (op: string): op is AppLinkRemoteOp =>
  (APP_LINK_REMOTE_OPS as readonly string[]).includes(op);
