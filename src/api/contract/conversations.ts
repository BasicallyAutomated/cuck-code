import type { Id, IsoTimestamp } from './common.ts';
import type { Participant } from './people.ts';

/**
 * What kind of conversation this is — one chat engine serves both app types:
 *  - `assistant`: the user and an AI assistant (Claude/ChatGPT style). Every conversation of the current
 *    chat UI is one.
 *  - `direct`: two people (WhatsApp/Slack DM style).
 *  - `group`: a few people, possibly with an assistant among them.
 *  - `channel`: a named, open room with many members.
 */
export type ConversationKind = 'assistant' | 'direct' | 'group' | 'channel';

/**
 * Row in the conversation list. Summaries only — opening a conversation loads its messages lazily.
 *
 * The current chat UI reads `id`, `title`, `preview`, `updatedAt` and `messageCount`. The rest is the
 * messenger groundwork (Wave 2): the server always sends it; the mock fills it for every conversation.
 */
export interface ConversationSummary {
  readonly id: Id;
  readonly kind: ConversationKind;
  readonly title: string;
  /** Plain-text excerpt of the latest message (server-truncated). */
  readonly preview: string;
  readonly updatedAt: IsoTimestamp;
  /** Total messages in the conversation (drives aria-setsize). */
  readonly messageCount: number;
  /**
   * Who takes part, the signed-in user included. Everyone for `assistant`, `direct` and `group`; for a
   * `channel` the server may send a subset (e.g. the most recently active members).
   */
  readonly participants: readonly Participant[];
  /** Messages after `lastReadMessageId` not written by the signed-in user. */
  readonly unreadCount: number;
  /** Pinned conversations sort first in the list (the client orders them; the page order is unchanged). */
  readonly pinned: boolean;
  /** The signed-in user's read marker; null when they have read nothing yet. */
  readonly lastReadMessageId: Id | null;
  /**
   * An assistant conversation's agent session (one chat, step 15): its replies run there. Once the conversation was
   * brought into it (`imported`, server/scripts/chat-import.ts) the session IS the chat, and the Chat tab opens that;
   * until then the Chat tab keeps it on the chat store's view. Absent: no session yet (no reply), or not an assistant
   * conversation.
   */
  readonly session?: ConversationSession;
}

/** See `ConversationSummary.session`. */
export interface ConversationSession {
  readonly id: Id;
  readonly imported: boolean;
}

export interface Conversation extends ConversationSummary {
  readonly createdAt: IsoTimestamp;
  /**
   * A temporary (incognito) chat: never listed in the history, never used for memory, deleted by the server after
   * a while (capability `chat.temporary`). Absent = false.
   */
  readonly temporary?: boolean;
  /** The custom assistant (preset) it was started with (`Assistant.id`, the agents API), when any. */
  readonly assistantId?: Id;
  /** The space it belongs to (`Space.id`): the space's instructions and files are its context. */
  readonly spaceId?: Id;
  /** How much of the model's context window the conversation fills, and what it cost so far. */
  readonly usage?: ConversationUsage;
}

/**
 * A conversation's token use (capability `chat.usage`): the context the next reply starts from, against the
 * model's window, and the running totals. `costMicros` is in millionths of `currency` (an ISO 4217 code), null
 * when the plan does not price per token.
 */
export interface ConversationUsage {
  /** Tokens the next request carries (instructions, files, the active path). */
  readonly contextTokens: number;
  /** The answering model's context window, in tokens. */
  readonly contextWindow: number;
  /** Totals over every reply so far. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicros: number | null;
  readonly currency: string;
}

export interface CreateConversationRequest {
  /** Optional; the server may derive a title from the first message. */
  readonly title?: string;
  /** Default `assistant` (what the current chat UI creates). */
  readonly kind?: ConversationKind;
  /** People to add besides the signed-in user (`direct`: exactly one; ignored for `assistant`). */
  readonly participantIds?: readonly Id[];
  /** A temporary chat (`Conversation.temporary`); assistant conversations only. */
  readonly temporary?: boolean;
  /** Start it with this custom assistant (its instructions, tools, knowledge and model). */
  readonly assistantId?: Id;
  /** Create it inside this space. */
  readonly spaceId?: Id;
}
