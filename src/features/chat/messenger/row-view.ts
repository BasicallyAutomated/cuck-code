/**
 * What a messenger row shows, worked out from the timeline (pure): the props of MessengerRow for one slot. The
 * timeline's Item calls it on every render of the item; MessengerRow is memoized on what it returns, so a row
 * re-renders only when its own message, its place (a group's start, a new day, the unread divider) or its delivery
 * changed — never because another message arrived below it.
 */
import type { Id, Message, Participant } from '../../../api/contract/index.ts';
import type { ChatPerson, DeliveryState } from '@cuckcode/ui';
import { initialsOf } from '../../../app/shell/account/local-person.ts';
import type { RowKey, TimelineIndex, TimelineRow } from '../state/timeline-index.ts';
import type { OutboxState } from './outbox.ts';
import { authorOf, excerptOf, startsDay, startsGroup, type Delivery } from './reducers.ts';

/** What the conversation view knows that every messenger row may need (one object, replaced when it changes). */
export interface MessengerTimelineView {
  readonly meId: Id | null;
  /** Everyone in the conversation, by person id. */
  readonly people: ReadonlyMap<Id, Participant>;
  /** The first unread message's slot and how many are unread (the divider before it); null when none. */
  readonly unreadKey: RowKey | null;
  readonly unreadCount: number;
  /** The user's posts on their way (by client id = slot key). */
  readonly pending: ReadonlyMap<string, OutboxState>;
  /** The user's newest message the server has, and where it is (receipts). */
  readonly latestOwnKey: RowKey | null;
  readonly delivery: Delivery | null;
  /** The people who read it, as the receipt draws them (same array until it changes). */
  readonly readers: readonly ChatPerson[];
  /** Thread replies are offered (the capability, and not inside a thread panel). */
  readonly threads: boolean;
  /** The people the user blocked (capability `moderation.blockMute`): their messages collapse. */
  readonly blocked: ReadonlySet<Id>;
}

/** The timeline's order, for the row before a slot (built once per membership change). */
export interface TimelineOrder {
  readonly ids: readonly RowKey[];
  readonly positions: ReadonlyMap<RowKey, number>;
}

export interface MessengerRowView {
  readonly outgoing: boolean;
  readonly authorName: string;
  readonly authorInitials: string;
  readonly bot: boolean;
  readonly groupStart: boolean;
  readonly dayStart: boolean;
  /** > 0: the unread divider goes before this row. */
  readonly unreadBefore: number;
  readonly quoteAuthor: string | null;
  readonly quoteExcerpt: string | null;
  readonly delivery: DeliveryState | null;
  readonly readers: readonly ChatPerson[];
  /** The user's own message the server has (edit, delete). */
  readonly own: boolean;
  /** Its author is someone the user blocked: the row collapses to a BlockedNotice. */
  readonly blocked: boolean;
  /** Another person wrote it (not the user, not the bot): it can be reported and its author blocked. */
  readonly fromPerson: boolean;
}

const NO_ONE: readonly ChatPerson[] = [];

export function buildOrder(ids: readonly RowKey[]): TimelineOrder {
  return { ids, positions: new Map(ids.map((key, at) => [key, at])) };
}

/** The person as the chat kit draws them. */
export function chatPerson(person: Participant): ChatPerson {
  return { id: person.id, name: person.displayName, initials: initialsOf(person.displayName) };
}

export function messengerRowView(
  view: MessengerTimelineView,
  order: TimelineOrder,
  index: TimelineIndex,
  row: TimelineRow,
  someone: string,
): MessengerRowView {
  const { message } = row;
  const author = authorOf(message, view.meId);
  const outgoing = view.meId !== null && author === view.meId;
  const person = view.people.get(author);
  const at = order.positions.get(row.key) ?? -1;
  const previousKey = at > 0 ? order.ids[at - 1] : undefined;
  const previous = previousKey === undefined ? undefined : index.get(previousKey)?.message;
  const quoted = quotedOf(index, message);
  const quotedAuthor = quoted === undefined ? undefined : view.people.get(authorOf(quoted, view.meId));
  const pending = view.pending.get(row.key);
  const delivery: DeliveryState | null =
    pending === 'failed'
      ? 'failed'
      : pending === 'sending'
        ? 'sending'
        : row.key === view.latestOwnKey
          ? (view.delivery?.state ?? 'sent')
          : null;
  const name = person?.displayName ?? someone;
  return {
    outgoing,
    authorName: name,
    authorInitials: initialsOf(name),
    bot: person?.kind === 'assistant' || message.author?.kind === 'assistant',
    groupStart: startsGroup(previous, message, view.meId),
    dayStart: startsDay(previous, message),
    unreadBefore: row.key === view.unreadKey ? view.unreadCount : 0,
    quoteAuthor: quoted === undefined ? null : (quotedAuthor?.displayName ?? someone),
    quoteExcerpt: quoted === undefined ? null : excerptOf(quoted.content),
    delivery,
    readers: delivery === 'read' ? view.readers : NO_ONE,
    own: outgoing && pending === undefined && message.deletedAt === undefined,
    blocked: !outgoing && view.blocked.has(author),
    fromPerson: !outgoing && person?.kind !== 'assistant' && message.author?.kind === 'user',
  };
}

function quotedOf(index: TimelineIndex, message: Message): Message | undefined {
  if (message.replyToId === undefined || message.deletedAt !== undefined) return undefined;
  const slot = index.slotOf(message.replyToId);
  return slot === undefined ? undefined : index.get(slot)?.message;
}
