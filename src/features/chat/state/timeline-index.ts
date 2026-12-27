/**
 * TimelineIndex — the ONLY owner of a conversation's row membership and order (one per conversation).
 *
 * Rows are slots keyed by a stable row key (`clientMessageId ?? id` of the message that first filled the slot).
 * The key never changes for the slot's lifetime, so React never remounts a row because its message changed:
 *  - temp → server id (optimistic send): the echo carries the same clientMessageId, the slot keeps its key;
 *  - completion / stop / error: message data changes, membership does not (`ids` stays Object.is-stable);
 *  - regenerate: the replacement message moves INTO the replaced slot (same key, same position); only its
 *    render key (the render document the row subscribes to) changes.
 *
 * Unsent rows: a send the server refused before replying (its user message and the failed reply) stays on
 * screen with a Retry, but the server does not have it, so it has no position: it is left out of the set
 * size, of `lastPosition` (the next send takes the positions the server will assign) and of aria-posinset.
 *
 * Two subscription levels, so streaming and completion never fan out:
 *  - `subscribe` (membership): fires only when ids, the prepended count or the set size change;
 *  - `subscribeRow(key)`: fires only when that slot's message changes.
 *
 * Arrivals: a slot `append` creates (a message sent, or a reply started, in this session) remembers when it
 * arrived, so the timeline can let it glide in once. Rows from history (`reset`, `prepend`) have no arrival.
 *
 * Cost: prepend/append touch only the new messages' map entries (O(page)); the ids array itself is replaced
 * (a pointer copy, microseconds even at 10k rows) because the virtualizer compares `data` by identity.
 */
import type { Id, Message, MessagePart } from '../../../api/contract/index.ts';
import type { RenderRequestItem } from '../../../app/markdown/index.ts';
import { placesWords, textDocsOf } from '../../../app/message-parts/reply-flow.ts';

export type RowKey = string;

/** The render-document / cache identity of a message (also the slot key of the slot it first fills). */
export const renderKeyOf = (message: Message): RowKey => message.clientMessageId ?? message.id;

/**
 * What `renderMessages` is asked for a message: its own document (all its words: the row copies and cites them from
 * it, and draws it whole when its parts do not place its words) and, for a reply whose parts do, one document per
 * stretch of words, drawn where each was said (../timeline/reply-flow.tsx).
 */
export function renderItemsOf(message: Message, conversationId: Id): RenderRequestItem[] {
  const own = { key: renderKeyOf(message), content: message.content, conversationId };
  if (message.role !== 'assistant' || !placesWords(message)) return [own];
  return [own, ...textDocsOf(message).map((doc) => ({ ...doc, conversationId }))];
}

/**
 * The parts a row draws, text included: a reply's text parts place its stretches of words (the stretch's words stream
 * into its own document, so the parts change only where a part begins, ends or is filled in).
 */
const drawnParts = (parts: readonly MessagePart[]): string => JSON.stringify(parts);

/**
 * `incoming`, with the previous message's `parts` array when the parts a row draws are the same (small; compared as
 * JSON). A terminal message repeats what its stream already delivered (plus the text part), and that must not
 * re-render the row: its memo compares `parts` by identity.
 */
function keepSameParts(previous: Message | undefined, incoming: Message): Message {
  const before = previous?.parts;
  const after = incoming.parts;
  if (before === undefined || after === undefined || before === after) return incoming;
  return drawnParts(before) === drawnParts(after) ? { ...incoming, parts: before } : incoming;
}

export interface TimelineRow {
  /** Slot key (React key, DOM key). */
  readonly key: RowKey;
  /** The message currently in the slot. */
  readonly message: Message;
  /** Render document the row subscribes to: `renderKeyOf(message)` (differs from `key` after regenerate). */
  readonly renderKey: RowKey;
  /** The server does not have this message (a failed send): no position, not counted in the set. */
  readonly unsent: boolean;
}

/** Membership snapshot: replaced only when membership changes (stable while messages stream or complete). */
export interface TimelineMembership {
  readonly ids: readonly RowKey[];
  /** Rows added in front of the first seeded rows (drives Virtuoso's firstItemIndex). */
  readonly prepended: number;
  /** aria-setsize: the server's message count, or the highest position known locally if that is larger. */
  readonly messageCount: number;
}

type Listener = () => void;

const EMPTY_MEMBERSHIP: TimelineMembership = { ids: [], prepended: 0, messageCount: 0 };

export class TimelineIndex {
  readonly conversationId: Id;
  #membership: TimelineMembership = EMPTY_MEMBERSHIP;
  readonly #rows = new Map<RowKey, TimelineRow>();
  /** Server ids and render keys → slot key (stream events and history refer to messages by either). */
  readonly #aliases = new Map<string, RowKey>();
  #serverCount = 0;
  /** Highest position among counted rows (unsent rows excluded). */
  #maxPosition = 0;
  /** Slots whose message the server does not have (see the class comment); kept while the slot exists. */
  readonly #unsent = new Set<RowKey>();
  /** When each appended slot arrived (performance.now()); history rows are not in it. */
  readonly #arrivals = new Map<RowKey, number>();
  readonly #listeners = new Set<Listener>();
  readonly #rowListeners = new Map<RowKey, Set<Listener>>();

  constructor(conversationId: Id) {
    this.conversationId = conversationId;
  }

  // ── reads ─────────────────────────────────────────────────────────────────────────────────────

  get membership(): TimelineMembership {
    return this.#membership;
  }

  get ids(): readonly RowKey[] {
    return this.#membership.ids;
  }

  get size(): number {
    return this.#membership.ids.length;
  }

  get(key: RowKey): TimelineRow | undefined {
    return this.#rows.get(key);
  }

  /** Slot key for a slot key, server id or render key. */
  slotOf(idOrKey: string): RowKey | undefined {
    return this.#rows.has(idOrKey) ? idOrKey : this.#aliases.get(idOrKey);
  }

  /** The last row (newest message). */
  last(): TimelineRow | undefined {
    const key = this.#membership.ids.at(-1);
    return key === undefined ? undefined : this.#rows.get(key);
  }

  /** Index of a slot in `ids`, or -1. O(n): only for keyboard navigation and focus restore. */
  indexOf(key: RowKey): number {
    return this.#membership.ids.indexOf(key);
  }

  /** When the slot arrived through `append` (performance.now()), or undefined for a row from history. */
  arrivedAt(key: RowKey): number | undefined {
    return this.#arrivals.get(key);
  }

  /** Highest position known (the server count or a local append; unsent rows excluded). */
  get lastPosition(): number {
    return Math.max(this.#maxPosition, this.#serverCount);
  }

  // ── subscriptions ────────────────────────────────────────────────────────────────────────────

  readonly subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  subscribeRow(key: RowKey, listener: Listener): () => void {
    let set = this.#rowListeners.get(key);
    if (!set) {
      set = new Set();
      this.#rowListeners.set(key, set);
    }
    set.add(listener);
    return () => {
      const current = this.#rowListeners.get(key);
      if (!current?.delete(listener) || current.size > 0) return;
      this.#rowListeners.delete(key);
    };
  }

  // ── writes ───────────────────────────────────────────────────────────────────────────────────

  /** Replaces everything (first seed, or a refetch that replaced the history window). */
  reset(messages: readonly Message[]): void {
    this.#rows.clear();
    this.#aliases.clear();
    this.#unsent.clear();
    this.#arrivals.clear();
    this.#maxPosition = 0;
    const ids: RowKey[] = [];
    for (const message of messages) {
      const key = renderKeyOf(message);
      if (this.#rows.has(key)) continue;
      this.#put(key, message);
      ids.push(key);
    }
    this.#setMembership({ ids, prepended: 0 });
    for (const key of [...this.#rowListeners.keys()]) this.#notifyRow(key);
  }

  /**
   * Older history (ascending order, all older than the current first row). Messages already present (by
   * slot key or server id) only update their data. Returns the number of rows added.
   */
  prepend(messages: readonly Message[]): number {
    const added: RowKey[] = [];
    for (const message of messages) {
      const existing = this.#existingSlot(message);
      if (existing !== undefined) {
        this.#update(existing, message);
        continue;
      }
      const key = renderKeyOf(message);
      this.#put(key, message);
      added.push(key);
    }
    if (added.length === 0) {
      this.#refreshCount();
      return 0;
    }
    this.#setMembership({
      ids: added.concat(this.#membership.ids),
      prepended: this.#membership.prepended + added.length,
    });
    return added.length;
  }

  /** A new newest message (optimistic send). Returns its slot key (existing slot when already present). */
  append(message: Message): RowKey {
    const existing = this.#existingSlot(message);
    if (existing !== undefined) {
      this.#update(existing, message);
      return existing;
    }
    const key = renderKeyOf(message);
    this.#put(key, message);
    this.#arrivals.set(key, performance.now());
    this.#setMembership({ ids: [...this.#membership.ids, key], prepended: this.#membership.prepended });
    return key;
  }

  /**
   * Puts `message` into an existing slot (data only; membership unchanged): the server echo of an optimistic
   * message, a stream's terminal message, or — with `slot` — the replacement of a regenerated message.
   * Returns false when no slot matches.
   */
  update(message: Message, slot?: RowKey): boolean {
    const key = slot ?? this.#existingSlot(message);
    if (key === undefined || !this.#rows.has(key)) return false;
    this.#update(key, message);
    return true;
  }

  /** Removes a slot (a placeholder whose message never existed on the server). */
  remove(key: RowKey): void {
    const row = this.#rows.get(key);
    if (!row) return;
    this.#rows.delete(key);
    this.#unsent.delete(key);
    this.#arrivals.delete(key);
    for (const [alias, target] of [...this.#aliases]) if (target === key) this.#aliases.delete(alias);
    this.#recountPositions();
    this.#setMembership({
      ids: this.#membership.ids.filter((id) => id !== key),
      prepended: this.#membership.prepended,
    });
    this.#notifyRow(key);
  }

  /**
   * A branch switch or an edit: `slot` takes `messages[0]` (data only; it keeps its key, its render key follows the
   * message), every row after it goes, and the rest of `messages` follow as rows from history (no arrival, so they
   * never glide). Membership changes once. Returns the removed slots (their UI state can be forgotten).
   */
  replaceFrom(slot: RowKey, messages: readonly Message[]): RowKey[] {
    const at = this.#membership.ids.indexOf(slot);
    const [head, ...rest] = messages;
    if (at < 0 || !head) return [];
    const removed = this.#membership.ids.slice(at + 1);
    const gone = new Set(removed);
    for (const key of removed) {
      this.#rows.delete(key);
      this.#unsent.delete(key);
      this.#arrivals.delete(key);
    }
    for (const [alias, target] of [...this.#aliases]) if (gone.has(target)) this.#aliases.delete(alias);
    const unsent = this.#unsent.has(slot);
    this.#rows.set(slot, { key: slot, message: head, renderKey: renderKeyOf(head), unsent });
    this.#alias(head, slot);
    const ids = this.#membership.ids.slice(0, at + 1);
    for (const message of rest) {
      const key = renderKeyOf(message);
      if (this.#rows.has(key)) continue;
      this.#put(key, message);
      ids.push(key);
    }
    this.#recountPositions();
    this.#setMembership({ ids, prepended: this.#membership.prepended });
    this.#notifyRow(slot);
    for (const key of removed) this.#notifyRow(key);
    return removed;
  }

  /**
   * Marks slots as unsent (a send the server refused before replying) or counted again (it is being
   * re-sent). Only rows that change re-render; the set size follows. Unknown keys are remembered, so rows
   * inserted later (a send whose rows were still being parsed) start out unsent.
   */
  setUnsent(keys: readonly RowKey[], unsent: boolean): void {
    const changed: RowKey[] = [];
    for (const key of keys) {
      if (this.#unsent.has(key) === unsent) continue;
      if (unsent) this.#unsent.add(key);
      else this.#unsent.delete(key);
      const row = this.#rows.get(key);
      if (!row) continue;
      this.#rows.set(key, { ...row, unsent });
      changed.push(key);
    }
    if (changed.length === 0) return;
    this.#recountPositions();
    for (const key of changed) this.#notifyRow(key);
    this.#refreshCount();
  }

  /** The server's total message count (conversation record), for aria-setsize. */
  setServerCount(count: number): void {
    if (count === this.#serverCount) return;
    this.#serverCount = count;
    this.#refreshCount();
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────────

  #existingSlot(message: Message): RowKey | undefined {
    if (message.clientMessageId !== undefined) {
      const byClient = this.slotOf(message.clientMessageId);
      if (byClient !== undefined) return byClient;
    }
    return this.slotOf(message.id);
  }

  #put(key: RowKey, message: Message): void {
    const unsent = this.#unsent.has(key);
    this.#rows.set(key, { key, message, renderKey: renderKeyOf(message), unsent });
    this.#alias(message, key);
    if (!unsent) this.#maxPosition = Math.max(this.#maxPosition, message.position);
  }

  #update(key: RowKey, incoming: Message): void {
    const previous = this.#rows.get(key);
    if (previous?.message === incoming) return;
    // Parts that did not change keep their array (the row's memo compares it by identity): a terminal message
    // repeats the parts its stream already delivered, and that must not re-render the row.
    const message = keepSameParts(previous?.message, incoming);
    const unsent = this.#unsent.has(key);
    this.#rows.set(key, { key, message, renderKey: renderKeyOf(message), unsent });
    this.#alias(message, key);
    // An unsent row's position is not counted. A server echo can lower an optimistic position (another
    // writer took it meanwhile): the highest position is recounted then.
    if (!unsent) {
      if (previous && !previous.unsent && message.position < previous.message.position) this.#recountPositions();
      else this.#maxPosition = Math.max(this.#maxPosition, message.position);
    }
    this.#notifyRow(key);
    this.#refreshCount();
  }

  /** O(rows): only after a removal, an unsent change or a lowered position (all rare). */
  #recountPositions(): void {
    let max = 0;
    for (const row of this.#rows.values()) if (!row.unsent) max = Math.max(max, row.message.position);
    this.#maxPosition = max;
  }

  #alias(message: Message, key: RowKey): void {
    if (message.id !== key) this.#aliases.set(message.id, key);
    if (message.clientMessageId !== undefined && message.clientMessageId !== key) {
      this.#aliases.set(message.clientMessageId, key);
    }
  }

  #setMembership(next: Pick<TimelineMembership, 'ids' | 'prepended'>): void {
    this.#membership = { ...next, messageCount: Math.max(this.#serverCount, this.#maxPosition) };
    for (const listener of [...this.#listeners]) listener();
  }

  /** Membership listeners hear set-size changes too (aria-setsize), but nothing else. */
  #refreshCount(): void {
    const count = Math.max(this.#serverCount, this.#maxPosition);
    if (count === this.#membership.messageCount) return;
    this.#membership = { ...this.#membership, messageCount: count };
    for (const listener of [...this.#listeners]) listener();
  }

  #notifyRow(key: RowKey): void {
    const set = this.#rowListeners.get(key);
    if (!set) return;
    for (const listener of [...set]) listener();
  }
}
