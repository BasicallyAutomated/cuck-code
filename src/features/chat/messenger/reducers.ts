/**
 * Pure helpers messenger mode applies realtime events and its own changes with (unit-tested on their own,
 * tests/unit/features/chat/messenger-reducers.test.ts): reactions, tombstones, conversation summaries in the list's
 * pages, the delivery state of the user's latest message, where the unread divider goes, grouping and day breaks.
 * No React, no stores: data in, data out, unchanged inputs returned as they were (so identities hold).
 */
import type { InfiniteData } from '@tanstack/react-query';
import type {
  Conversation,
  ConversationSummary,
  CursorPage,
  Id,
  Message,
  ReactionSummary,
  ReadMarker,
} from '../../../api/contract/index.ts';
import { type DeliveryState } from '@cuckcode/ui';
import { startsMessageGroup } from '@cuckcode/chat-ui';

// ── reactions ───────────────────────────────────────────────────────────────────────────────────────

/** The summary after the user adds (`reacted`) or removes their `emoji` reaction, most used first. */
export function toggleReaction(
  reactions: readonly ReactionSummary[] | undefined,
  emoji: string,
  reacted: boolean,
): readonly ReactionSummary[] {
  const current = reactions ?? [];
  const found = current.find((reaction) => reaction.emoji === emoji);
  if (found?.reactedByMe === reacted || (!found && !reacted)) return current;
  const next = found
    ? current.flatMap((reaction) => {
        if (reaction.emoji !== emoji) return [reaction];
        const count = reaction.count + (reacted ? 1 : -1);
        return count <= 0 ? [] : [{ ...reaction, count, reactedByMe: reacted }];
      })
    : [...current, { emoji, count: 1, reactedByMe: true }];
  // Stable sort: equal counts keep the order they were first used in.
  return [...next].sort((a, b) => b.count - a.count);
}

/** `message` with `reactions` (the key is left out when there are none). */
export function withReactions(message: Message, reactions: readonly ReactionSummary[]): Message {
  const { reactions: _previous, ...rest } = message;
  return reactions.length === 0 ? rest : { ...rest, reactions };
}

/** What a deleted message keeps: its place, author and time; nothing it said. */
export function tombstoneOf(message: Message, deletedAt: string): Message {
  if (message.deletedAt !== undefined) return message;
  const { parts: _parts, reactions: _reactions, replyToId: _replyToId, editedAt: _editedAt, ...kept } = message;
  return { ...kept, content: '', deletedAt };
}

// ── the conversation list ───────────────────────────────────────────────────────────────────────────

export type ConversationPages = InfiniteData<CursorPage<ConversationSummary>>;

/** Pages are ascending (oldest first) and newest-first in display: the newest summary is the last of page 0. */
export function upsertSummary(
  data: ConversationPages | undefined,
  summary: ConversationSummary,
  options: { readonly insertIfMissing: boolean },
): ConversationPages | undefined {
  if (data === undefined) return undefined;
  const found = data.pages.some((page) => page.data.some((item) => item.id === summary.id));
  if (!found && !options.insertIfMissing) return data;
  const pages = data.pages.map((page) =>
    page.data.some((item) => item.id === summary.id)
      ? { ...page, data: page.data.filter((item) => item.id !== summary.id) }
      : page,
  );
  // Recency changed (or it is new): it goes to the newest end of the first page.
  const [first, ...rest] = pages;
  if (!first) return data;
  return { ...data, pages: [{ ...first, data: [...first.data, summary] }, ...rest] };
}

/** Changes one summary in place (no move): an unread count, a read marker. */
export function patchSummary(
  data: ConversationPages | undefined,
  conversationId: Id,
  patch: (summary: ConversationSummary) => ConversationSummary,
): ConversationPages | undefined {
  if (data === undefined) return undefined;
  if (!data.pages.some((page) => page.data.some((item) => item.id === conversationId))) return data;
  const pages = data.pages.map((page) =>
    page.data.some((item) => item.id === conversationId)
      ? { ...page, data: page.data.map((item) => (item.id === conversationId ? patch(item) : item)) }
      : page,
  );
  return { ...data, pages };
}

/**
 * A record with a newer summary's fields (keeps `createdAt`). Unchanged participants keep their array, so what is
 * drawn from them (every row's author) does not re-render because a message arrived.
 */
export function mergeRecord(record: Conversation | undefined, summary: ConversationSummary): Conversation | undefined {
  if (record === undefined) return undefined;
  const same = JSON.stringify(record.participants) === JSON.stringify(summary.participants);
  return { ...record, ...summary, participants: same ? record.participants : summary.participants };
}

// ── receipts ────────────────────────────────────────────────────────────────────────────────────────

export interface Delivery {
  readonly state: DeliveryState;
  /** `read`: who read it (person ids, in marker order). */
  readonly readBy: readonly Id[];
}

/**
 * Where the user's message at `position` is, from other people's markers (each resolved to a position by
 * `positionOf`; a marker the client cannot place is older than everything it has): read by those whose read marker
 * is at or after it; else delivered when anyone's delivery marker is; else sent.
 */
export function deliveryFrom(
  position: number,
  markers: Iterable<ReadMarker>,
  positionOf: (messageId: Id) => number | undefined,
): Delivery {
  const readBy: Id[] = [];
  let delivered = false;
  for (const marker of markers) {
    const read = marker.readMessageId === null ? 0 : (positionOf(marker.readMessageId) ?? 0);
    const received = marker.deliveredMessageId === null ? 0 : (positionOf(marker.deliveredMessageId) ?? 0);
    if (read >= position) readBy.push(marker.personId);
    if (received >= position || read >= position) delivered = true;
  }
  if (readBy.length > 0) return { state: 'read', readBy };
  return { state: delivered ? 'delivered' : 'sent', readBy: [] };
}

// ── the timeline ────────────────────────────────────────────────────────────────────────────────────

/** Who wrote a message (the author id; a message without one is the user's own when it has a client id). */
export function authorOf(message: Message, meId: Id | null): Id {
  return message.author?.id ?? (message.clientMessageId !== undefined && meId !== null ? meId : message.role);
}

/** Whether `current` starts a new group after `previous` (another author, or too long a pause, or a new day). */
export function startsGroup(previous: Message | undefined, current: Message, meId: Id | null): boolean {
  if (previous === undefined || startsDay(previous, current)) return true;
  if (previous.deletedAt !== undefined) return true;
  return startsMessageGroup(
    { authorId: authorOf(previous, meId), time: previous.createdAt },
    { authorId: authorOf(current, meId), time: current.createdAt },
  );
}

/** The local calendar day of an ISO timestamp (`YYYY-M-D`). */
function dayOf(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getFullYear())}-${String(date.getMonth())}-${String(date.getDate())}`;
}

/** `current` is the first message of its (local) day. */
export function startsDay(previous: Message | undefined, current: Message): boolean {
  return previous === undefined || dayOf(previous.createdAt) !== dayOf(current.createdAt);
}

/**
 * The first unread message: walking back from the newest, the `unreadCount`-th message someone else wrote. Null when
 * nothing is unread or the loaded messages hold fewer than that.
 */
export function firstUnread<T>(
  rows: readonly T[],
  messageOf: (row: T) => Message | undefined,
  unreadCount: number,
  meId: Id | null,
): T | null {
  if (unreadCount <= 0) return null;
  let seen = 0;
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    const row = rows[at];
    const message = row === undefined ? undefined : messageOf(row);
    if (!message || authorOf(message, meId) === meId) continue;
    seen += 1;
    if (seen === unreadCount) return row ?? null;
  }
  return null;
}

// ── people ──────────────────────────────────────────────────────────────────────────────────────────

/** The handle a person is mentioned by: their first name, lowercase, without accents ("Mateo García" → "mateo"). */
export function handleOf(displayName: string): string {
  const first = displayName.trim().split(/\s+/u)[0] ?? '';
  return first
    .normalize('NFD')
    .replace(/[^\p{Letter}\p{Number}_-]/gu, '')
    .toLocaleLowerCase();
}

/** A plain-text line of a message's markdown (quotes, previews): markup dropped, whitespace collapsed. */
export function excerptOf(content: string, max = 120): string {
  const plain = content
    .replace(/```[\s\S]*?```/gu, ' ')
    .replace(/[*_`>#~[\]()!|]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}
