/**
 * Realtime: what other people and the server do while the app is open — new messages, edits, typing,
 * presence, read markers, reactions, notifications. One connection per app (api.worker owns it: a WebSocket
 * with heartbeat, backoff and a resume cursor in http mode, an in-memory emitter in mock mode); the main
 * thread subscribes with `ApiClient.subscribe(listener)`.
 */
import type { Cursor, Id } from './common.ts';
import type { ConversationSummary } from './conversations.ts';
import { defineApi, endpoint } from './define.ts';
import type { Message, ReactionSummary } from './messages.ts';
import type { AppNotification } from './notifications.ts';
import type { Person, Presence } from './people.ts';
import type { Session, SessionChangeReason } from './auth.ts';
import type { CodeDiagnostic, CodeLspMethod, CodeLspResult, CodePosition, CodeSession, TestCase } from './code.ts';
import type { ApiErrorBody } from './errors.ts';
import type { SubagentList } from './agents.ts';
import type { CallAction, CallEvent } from './calls.ts';
import type { VoiceAction, VoiceEvent } from './voice.ts';

/** Server-originated events, in the order the server produced them. */
export type RealtimeEvent =
  /** A message someone else sent (or the user sent from another device). Its `conversationId` says where. */
  | { readonly type: 'message.created'; readonly message: Message }
  /** Edited, reacted to, its thread grew, … — the full new message. */
  | { readonly type: 'message.updated'; readonly message: Message }
  | { readonly type: 'message.deleted'; readonly conversationId: Id; readonly messageId: Id }
  /** Someone started or stopped typing. A client stops showing it after ~6 s without a refresh. */
  | { readonly type: 'typing'; readonly conversationId: Id; readonly personId: Id; readonly typing: boolean }
  | { readonly type: 'presence'; readonly personId: Id; readonly presence: Presence }
  /** Someone's read marker moved (read receipts). */
  | { readonly type: 'read'; readonly conversationId: Id; readonly personId: Id; readonly messageId: Id }
  /** Messages up to `messageId` reached someone's device (delivery receipts). */
  | { readonly type: 'delivered'; readonly conversationId: Id; readonly personId: Id; readonly messageId: Id }
  /** A message's reactions changed (the full new summary). */
  | {
      readonly type: 'reaction';
      readonly conversationId: Id;
      readonly messageId: Id;
      readonly reactions: readonly ReactionSummary[];
    }
  /** Title, pin, unread count, participants or recency changed (or the conversation is new). */
  | { readonly type: 'conversation.updated'; readonly conversation: ConversationSummary }
  /**
   * A conversation was created (the catalog's `conversation.created`, ./events.ts), sent to everyone who can see it:
   * plugins that handle the event receive it.
   */
  | { readonly type: 'conversation.created'; readonly conversation: ConversationSummary; readonly createdBy: Id }
  /** A conversation was shared (the catalog's `conversation.shared`): with invited people, or anyone with the link. */
  | {
      readonly type: 'conversation.shared';
      readonly conversationId: Id;
      readonly title: string;
      readonly sharedBy: Id;
      readonly audience: 'people' | 'link';
    }
  | { readonly type: 'notification.created'; readonly notification: AppNotification }
  /**
   * Something on the server changed that a feature may be showing (another member moved a task, an agent posted
   * progress): refetch what shows `resource`. A resource is `<kind>:<id>` (`project:p-1`, `task:t-4`); features own
   * their kinds and ignore the others. A hint, not a payload: the refetch answers the new state.
   */
  | { readonly type: 'resource.changed'; readonly resource: string }
  /** Who is looking at `resource` now (everyone, the user included), sent after any `viewing` action on it. */
  | { readonly type: 'viewers'; readonly resource: string; readonly viewers: readonly Person[] }
  /** Voice mode: the session's state, transcripts and speech (./voice.ts). */
  | VoiceEvent
  /** Calls: ringing, state, negotiation and active speakers (./calls.ts). */
  | CallEvent
  /** The coding workspace: terminals, test runs, diagnostics, language-server answers, file changes (./code.ts). */
  | CodeRealtimeEvent;

/**
 * The coding workspace's live data (src/api/contract/code.ts). `streamId` names a terminal (its id), an agent
 * command (`CommandPart.streamId`) or a test run (its id); `seq` increases per stream (drop a repeat, refetch on a
 * gap).
 */
export type CodeRealtimeEvent =
  | {
      readonly type: 'code.output';
      readonly streamId: Id;
      readonly seq: number;
      readonly stream: 'stdout' | 'stderr' | 'pty';
      readonly data: string;
    }
  | { readonly type: 'code.exit'; readonly streamId: Id; readonly exitCode: number | null }
  /**
   * A terminal's output with its offset (A1.12): `data` starts at `offset`, in UTF-16 code units since the terminal
   * opened, so the next chunk starts at `offset + data.length`. Sent live to the terminal's owner, and to one
   * connection as the replay that answers its `code.terminal.attach`. A client applies a chunk only where it continues
   * what it holds (a repeat is dropped, a gap is asked for again), so a dropped connection resumes exactly.
   */
  | { readonly type: 'code.terminal.output'; readonly terminalId: Id; readonly offset: number; readonly data: string }
  /** Output before `offset` is no longer kept (an attach asked for it): clear, then apply what follows. */
  | { readonly type: 'code.terminal.reset'; readonly terminalId: Id; readonly offset: number }
  /** The shell ended; its output ended at `offset` (sent with `code.exit`, and in a replay). */
  | {
      readonly type: 'code.terminal.exit';
      readonly terminalId: Id;
      readonly offset: number;
      readonly exitCode: number | null;
    }
  /** No such terminal for this person (it ended long ago, or the server restarted): stop following it. */
  | { readonly type: 'code.terminal.gone'; readonly terminalId: Id }
  /** A test case finished in a run (`runId`). The run itself: `getCodeTestRun`. */
  | { readonly type: 'code.test'; readonly runId: Id; readonly testCase: TestCase }
  /** A file's diagnostics changed (the whole new list for that file; empty = none left). */
  | {
      readonly type: 'code.diagnostics';
      readonly projectId: Id;
      readonly path: string;
      readonly diagnostics: readonly CodeDiagnostic[];
    }
  /** The answer to a `code.lsp.request` action (exactly one of `result` and `error`). */
  | {
      readonly type: 'code.lsp.response';
      readonly requestId: Id;
      readonly result: CodeLspResult | null;
      readonly error: ApiErrorBody | null;
    }
  /** Files changed in a project (by the agent, a terminal, a checkout): refetch what is open or listed. */
  | { readonly type: 'code.files.changed'; readonly projectId: Id; readonly paths: readonly string[] }
  /** A session's status, mode or rules changed. */
  | { readonly type: 'code.session.updated'; readonly session: CodeSession }
  /** A session's crew changed (a subagent started, moved on, asked, finished): the whole list, as `listCodeSubagents`. */
  | { readonly type: 'code.crew'; readonly sessionId: Id; readonly crew: SubagentList }
  /**
   * An import moved on (a phase, its counts, its end; A2d.1): only to the person who started it. Read the job again
   * (`getCodeImport`); the event names it and carries nothing else.
   */
  | { readonly type: 'code.import.updated'; readonly importId: Id };

export type RealtimeEventType = RealtimeEvent['type'];

/**
 * The connection as the UI should present it: `connecting` (first attempt), `open`, `reconnecting` (lost,
 * retrying with backoff), `offline` (not trying: signed out, stopped, or the URL is not allowed by the CSP).
 */
export type RealtimeStatus = 'connecting' | 'open' | 'reconnecting' | 'offline';

/** Everything `ApiClient.subscribe` delivers: server events plus the connection's and the session's state. */
export type ApiEvent =
  | RealtimeEvent
  | { readonly type: 'realtime.status'; readonly status: RealtimeStatus }
  /** Events were missed beyond what the server can replay: refetch what is on screen. */
  | { readonly type: 'realtime.resync' }
  | { readonly type: 'session.changed'; readonly session: Session | null; readonly reason: SessionChangeReason };

export type ApiEventType = ApiEvent['type'];

/** The user is (or stopped) typing in a conversation. */
export interface TypingAction {
  readonly type: 'typing';
  readonly conversationId: Id;
  readonly typing: boolean;
}

/**
 * The user started (`viewing: true`) or stopped looking at `resource` (a project's board): the server answers
 * everyone looking at it with `viewers`, and drops a viewer whose connection closes.
 */
export interface ViewingAction {
  readonly type: 'viewing';
  readonly resource: string;
  readonly viewing: boolean;
}

/**
 * The coding workspace's actions: terminal input and size, and the language-server proxy (documents are synced
 * whole: `open`, then `change` with an increasing `version`, then `close`; requests are answered by a
 * `code.lsp.response` event with the same `requestId`).
 */
export type CodeRealtimeAction =
  | { readonly type: 'code.terminal.input'; readonly projectId: Id; readonly terminalId: Id; readonly data: string }
  /**
   * Follow a terminal from `fromOffset` (the end of the output this client applied; null: from now). The server
   * answers this connection with the output after it (`code.terminal.output`; `code.terminal.reset` first when it no
   * longer keeps that far back), `code.terminal.exit` when the shell has ended, or `code.terminal.gone`.
   */
  | {
      readonly type: 'code.terminal.attach';
      readonly projectId: Id;
      readonly terminalId: Id;
      readonly fromOffset: number | null;
    }
  | {
      readonly type: 'code.terminal.resize';
      readonly projectId: Id;
      readonly terminalId: Id;
      readonly cols: number;
      readonly rows: number;
    }
  | {
      readonly type: 'code.lsp.open' | 'code.lsp.change';
      readonly projectId: Id;
      readonly path: string;
      readonly version: number;
      readonly text: string;
    }
  | { readonly type: 'code.lsp.close'; readonly projectId: Id; readonly path: string }
  | {
      readonly type: 'code.lsp.request';
      readonly requestId: Id;
      readonly projectId: Id;
      readonly method: CodeLspMethod;
      readonly path: string;
      readonly position: CodePosition;
    };

/** Actions the client sends over the connection (fire-and-forget; dropped while not `open`). */
export type RealtimeAction = TypingAction | ViewingAction | VoiceAction | CallAction | CodeRealtimeAction;

// ── the WebSocket wire protocol (api.worker ⇄ server; JSON text frames) ──────────────────────────────

export type RealtimeServerFrame =
  /**
   * Answer to `hello`: authenticated; replaying from the client's cursor (or starting now when null). Its cursor is
   * where the connection starts: the client keeps it, so a reconnect before any event resumes from it.
   */
  | { readonly kind: 'ready'; readonly cursor: Cursor | null }
  | { readonly kind: 'event'; readonly cursor: Cursor; readonly event: RealtimeEvent }
  /** The resume cursor is too old to replay from: the client refetches, then continues from now. */
  | { readonly kind: 'resync'; readonly cursor: Cursor }
  | { readonly kind: 'pong' };

export type RealtimeClientFrame =
  /** First frame on every connection. `cursor`: the last event cursor seen (resume), null on a fresh start. */
  | { readonly kind: 'hello'; readonly token: string | null; readonly cursor: Cursor | null }
  | { readonly kind: 'ping' }
  | { readonly kind: 'action'; readonly action: RealtimeAction };

/** The socket's URL (http(s) → ws(s) of API_BASE_URL + this path). */
export const realtimeApi = defineApi({
  endpoints: {
    realtime: endpoint.get('/v1/realtime').internal<null>(),
  },
});
