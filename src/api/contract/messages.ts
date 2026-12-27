import type { ApiErrorBody } from './errors.ts';
import type { Id, IsoTimestamp } from './common.ts';
import type { AgentPart } from './agent-parts.ts';
import type { ApprovalRequestPart } from './approval-requests.ts';
import type { ResearchProgressPart } from './research-parts.ts';
import type { Attachment } from './uploads.ts';
import type { CallLogOutcome, CallMedia } from './calls.ts';

/**
 * The two-way split the current (assistant) chat UI renders by: `assistant` for model output, `user` for
 * everything else. New code reads `author.kind` (which also tells system notices apart) and `author.id`
 * (which person wrote it).
 */
export type MessageRole = 'user' | 'assistant';
export type MessageStatus = 'complete' | 'streaming' | 'stopped' | 'error';

/** Who wrote a message. `id` is a Person id (`Participant.id`); for `system` notices it is the server's. */
export interface MessageAuthor {
  readonly kind: 'user' | 'assistant' | 'system';
  readonly id: Id;
}

/**
 * Structured content, in display order. `content` stays the markdown of the `text` parts joined with blank
 * lines, so a client that only renders `content` (the current chat UI) shows the same words. A coding reply's text
 * parts are the stretches of its words between its other parts, in the order they came; each after the first already
 * starts with its blank line, so there `content` is their texts end to end (src/api/contract/stream.ts).
 *
 * `clipped` on a thinking, tool call or tool result part: its text (`text`, `input`, `output`) is only a preview, and
 * `clipped` is the whole text's length in characters. A long coding session's message pages
 * (`listCodeSessionMessages`) carry long texts so, and `getCodeSessionMessage` answers the message whole. Absent:
 * the text is whole.
 */
export type MessagePart =
  | { readonly type: 'text'; readonly text: string }
  /** The model's reasoning, shown collapsed. `durationMs`: how long it thought. `clipped`: see above. */
  | { readonly type: 'thinking'; readonly text: string; readonly durationMs?: number; readonly clipped?: number }
  /** A tool the model called. `input` is the JSON-encoded arguments, shown as-is. `clipped`: see above. */
  | {
      readonly type: 'tool_call';
      readonly id: Id;
      readonly name: string;
      readonly input: string;
      readonly clipped?: number;
    }
  /** What a tool answered (`isError`: it failed). `output` is text or JSON text, shown as-is. `clipped`: see above. */
  | {
      readonly type: 'tool_result';
      readonly toolCallId: Id;
      readonly output: string;
      readonly isError: boolean;
      readonly clipped?: number;
    }
  /** A source the answer relies on. */
  | {
      readonly type: 'citation';
      readonly id: Id;
      readonly title: string;
      readonly url: string;
      readonly snippet?: string;
    }
  /**
   * A compaction of the conversation (manual or automatic), shown as a divider after the reply it followed. This app's
   * own is read from the session's journal, never stored on a turn: the model is not sent it (it is sent the summary);
   * its token counts are estimates of the history a turn sends, before and after (null on a compaction journalled
   * before they were kept). `engine` `claude-code`: Claude Code compacted its own conversation, and the counts are
   * the ones IT reported (`tokensAfter` null when it reported none).
   */
  | {
      readonly type: 'compaction';
      readonly at: IsoTimestamp;
      readonly tokensBefore: number | null;
      readonly tokensAfter: number | null;
      readonly focus: string | null;
      readonly trigger: 'manual' | 'automatic';
      readonly engine?: 'claude-code';
    }
  /** A file sent with the message (uploaded first, see `ApiClient.upload`). */
  | { readonly type: 'attachment'; readonly attachment: Attachment }
  /**
   * A markdown document the reply created or edited (the documents API's `MarkdownDocument`): the chat canvas
   * opens it beside the conversation. A reference, not a copy: `version` is the document's version right after this
   * change (`getDocumentVersion` answers it as the reply left it), `title` its title then, `summary` a short line
   * on what the reply did ("A launch plan in five sections").
   */
  | {
      readonly type: 'document';
      readonly documentId: Id;
      readonly action: DocumentPartAction;
      readonly title: string;
      readonly version: number;
      readonly summary: string;
    }
  /**
   * Pictures the reply generated (capability `media.imageGeneration`): a reference to an image generation (the
   * images API's `ImageGeneration`, `getImageGeneration`), whose card also shows what was made from it since.
   */
  | { readonly type: 'image_generation'; readonly generationId: Id; readonly prompt: string }
  /**
   * A call in the conversation (messenger mode, capability `media.calls`): written when it starts (`ongoing`) and
   * updated when it ends, with how it ended and how long it lasted.
   */
  | {
      readonly type: 'call';
      readonly callId: Id;
      readonly media: CallMedia;
      readonly outcome: CallLogOutcome;
      readonly callerId: Id;
      readonly durationMs?: number;
    }
  /**
   * An app the reply made or changed (the apps API's `App`, through the `create_app` / `update_app` tools): a card
   * that opens it, live, beside the conversation. A reference: `version` is the app's version right after this
   * change, `title` its title then, `summary` what the reply did ("A habit tracker with a weekly chart").
   */
  | {
      readonly type: 'app';
      readonly appId: Id;
      readonly action: AppPartAction;
      readonly title: string;
      readonly version: number;
      readonly summary: string;
    }
  /**
   * An action waiting for a person's decision (capability `approvals.enabled`): the approval record itself, the same
   * one the approvals center shows (./approval-requests.ts).
   */
  | ApprovalRequestPart
  /** A research-shaped run's progress: its step and the sources read (capability `chat.researchRuns`). */
  | ResearchProgressPart
  /** A coding agent's parts (plan, file edits, commands, permission requests, test runs, checkpoints). */
  | AgentPart;

/** What a reply did to an app: made a new one, or changed one (a new version of it). */
export type AppPartAction = 'created' | 'updated';

/** What a reply did to a document: wrote a new one, or changed one (a new version of it). */
export type DocumentPartAction = 'created' | 'edited';

export type MessagePartType = MessagePart['type'];

/** One emoji's reactions on a message. */
export interface ReactionSummary {
  /** The emoji itself (a grapheme cluster), e.g. "👍". */
  readonly emoji: string;
  readonly count: number;
  /** The signed-in user is among them. */
  readonly reactedByMe: boolean;
}

/**
 * Branches: editing a user message or regenerating a reply creates a sibling version. Siblings share the
 * same `parentId`; `ids` lists them oldest first and `index` is this message's place (0-based), which is
 * what a "‹ 2/3 ›" control shows.
 */
export interface MessageVersions {
  readonly ids: readonly Id[];
  readonly index: number;
}

/** A rating of a reply by the signed-in user. */
export type FeedbackRating = 'up' | 'down';

/** The signed-in user's rating of a reply (absent on `Message` = not rated). */
export interface MessageFeedback {
  readonly value: FeedbackRating;
  /** Why a thumbs-down (a reason id), or null. */
  readonly reason: string | null;
}

/** A thread hanging off a message (messenger mode). */
export interface ThreadSummary {
  readonly replyCount: number;
  readonly lastReplyAt: IsoTimestamp;
}

/**
 * One message. The current chat UI reads `id`, `clientMessageId`, `conversationId`, `role`, `content`,
 * `status`, `position`, `createdAt`, `replacesMessageId` and `error`.
 *
 * Everything from `author` down is optional so that rows the client builds itself (an optimistic user
 * message, a reply placeholder) stay valid. A server always sends `author` (the mock does for every message
 * it serves). `parts` may be omitted for a plain-text message: absent means `[{ type: 'text', text: content }]`,
 * which keeps long threads from carrying their text twice.
 */
export interface Message {
  readonly id: Id;
  /** Client-generated id (UUIDv7) echoed by the server; the client's stable row key. */
  readonly clientMessageId?: string;
  readonly conversationId: Id;
  readonly role: MessageRole;
  /** Markdown source (the `text` parts). */
  readonly content: string;
  readonly status: MessageStatus;
  /** 1-based, immutable position within the conversation; a regenerated reply keeps the replaced one's. */
  readonly position: number;
  readonly createdAt: IsoTimestamp;
  /** Set when this assistant message replaces an earlier one (regenerate). */
  readonly replacesMessageId?: Id;
  /**
   * A coding session's reply: the id its reply was opened under (`assistantClientMessageId`), which re-attaching to
   * its stream names (the listed `id` is the turn's own). Absent elsewhere.
   */
  readonly replyId?: string;
  /** Present when status === 'error'. */
  readonly error?: ApiErrorBody;
  readonly author?: MessageAuthor;
  readonly parts?: readonly MessagePart[];
  /** Set once the author edited it. */
  readonly editedAt?: IsoTimestamp;
  /** The message this one follows in the conversation tree (branches; absent on the first message). */
  readonly parentId?: Id;
  /** Present when the message has sibling versions (edit, regenerate). */
  readonly versions?: MessageVersions;
  /** Reactions, most used first; absent or empty = none. */
  readonly reactions?: readonly ReactionSummary[];
  /** The message this one quotes (a reply). */
  readonly replyToId?: Id;
  /** The root message of the thread this one belongs to (a reply inside a thread). */
  readonly threadId?: Id;
  /** On a thread's root message: its replies. */
  readonly thread?: ThreadSummary;
  /** Assistant replies: the model that wrote it (`ModelInfo.id`). */
  readonly model?: Id;
  /** Assistant replies: the signed-in user's rating. */
  readonly feedback?: MessageFeedback;
  /**
   * Set when the author deleted it (messenger mode): the message keeps its place (a "deleted" line), its `content`
   * is empty and it has no parts, reactions or quote.
   */
  readonly deletedAt?: IsoTimestamp;
  /** Assistant replies: the tokens it took and what it cost (capability `chat.usage` shows the conversation's sum). */
  readonly usage?: MessageUsage;
  /**
   * Assistant replies: the backend's output-safety verdict (capability `moderation.outputSafety`): absent or
   * `action: 'none'` = shown as it came. Set on `message.completed` (and on later reads) by the classifier hook
   * (docs/recipes/moderation-and-safety.md › Output classifier).
   */
  readonly safety?: MessageSafety;
  /**
   * Assistant replies: the app's own short notes in it, in order (an agent's loop broken: its effort lowered for a step
   * or two and given back, a repeated call held to the plan). Never the model's words, nor the person's.
   */
  readonly notes?: readonly string[];
}

/** One reply's token use; `costMicros` in millionths of the conversation's currency, null when not priced. */
export interface MessageUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicros: number | null;
}

export interface SendMessageRequest {
  /** Client id of the user's message (its row key before and after the server echo). */
  readonly clientMessageId: string;
  /** Client id for the assistant reply placeholder (its row key while streaming and after). */
  readonly assistantClientMessageId: string;
  readonly content: string;
  /** Uploaded files to send with it (`Attachment.id` from `ApiClient.upload`); they become `attachment` parts. */
  readonly attachmentIds?: readonly Id[];
  /** The message this one replies to (messenger quote-reply). */
  readonly replyToId?: Id;
  /** The model to answer with (`ModelInfo.id`); the server's default when absent. */
  readonly modelId?: Id;
  /**
   * The document in front of the user (the chat canvas: the one open beside the conversation, else the newest one
   * this conversation's replies wrote): context the reply may edit ("make it shorter").
   */
  readonly documentId?: Id;
}

export interface RegenerateMessageRequest {
  /** Client id for the replacement assistant message (the row slot keeps the replaced message's key). */
  readonly assistantClientMessageId: string;
  /** The model to answer with; the server's default when absent. */
  readonly modelId?: Id;
}

/** Edit a user message (a new version of it, then a new reply). */
export interface EditMessageRequest {
  /** Client id of the edited copy (the user row keeps its slot; this is its new render document). */
  readonly clientMessageId: string;
  /** Client id for the new reply's placeholder. */
  readonly assistantClientMessageId: string;
  readonly content: string;
  /** The model to answer with; the server's default when absent. */
  readonly modelId?: Id;
}

/** How sure the classifier is that a reply breaks the policy. */
export type SafetyLevel = 'low' | 'medium' | 'high';

/**
 * What the client does with a flagged reply: `none` shows it; `warn` shows it under a warning; `blur` hides it behind
 * "Show anyway"; `withhold` shows a notice instead (the server sends no content or parts then).
 */
export type SafetyAction = 'none' | 'warn' | 'blur' | 'withhold';

/**
 * A reply's output-safety verdict. One verdict per reply: a flagged part (a tool's output, a generated picture) flags
 * the reply that holds it. `categories` are the classifier's labels; the ones that are report reason ids
 * (config/moderation.ts) are named in words, others read as "Other".
 */
export interface MessageSafety {
  readonly level: SafetyLevel;
  readonly categories: readonly string[];
  readonly action: SafetyAction;
}
