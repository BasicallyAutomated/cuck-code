/**
 * The small external stores messenger mode keeps outside React (in the messenger runtime, ./runtime.ts), each with
 * keyed subscriptions so a change re-renders only what shows it:
 *  - ConnectionStore: the realtime status (the offline banner, the outbox's online check);
 *  - TypingStore: who is typing where, each entry expiring on its own (TYPING_TIMEOUT_MS without a refresh);
 *  - ReceiptStore: other people's read and delivery markers per conversation;
 *  - PresenceStore: presence changes heard over realtime, per person (they win over what a list said).
 * Snapshots are immutable and replaced only when they change (useSyncExternalStore compares by identity).
 */
import type { Id, Presence, ReadMarker, RealtimeStatus } from '../../../api/contract/index.ts';

type Listener = () => void;

/** A keyed listener registry: `notify(key)` calls the listeners of that key only. */
class Listeners<K> {
  readonly #byKey = new Map<K, Set<Listener>>();

  subscribe(key: K, listener: Listener): () => void {
    let set = this.#byKey.get(key);
    if (!set) {
      set = new Set();
      this.#byKey.set(key, set);
    }
    set.add(listener);
    return () => {
      const current = this.#byKey.get(key);
      if (!current?.delete(listener) || current.size > 0) return;
      this.#byKey.delete(key);
    };
  }

  notify(key: K): void {
    for (const listener of [...(this.#byKey.get(key) ?? [])]) listener();
  }
}

// ── connection ──────────────────────────────────────────────────────────────────────────────────────

/** A lost connection lasts this long before it counts as offline (the banner): a blip stays quiet. */
export const OFFLINE_GRACE_MS = 1_500;

export class ConnectionStore {
  #status: RealtimeStatus = 'connecting';
  #offline = false;
  #timer: ReturnType<typeof setTimeout> | null = null;
  readonly #listeners = new Listeners<null>();

  get status(): RealtimeStatus {
    return this.#status;
  }

  /** The connection has been lost for longer than OFFLINE_GRACE_MS (the offline banner shows). */
  get offline(): boolean {
    return this.#offline;
  }

  /** Requests may get through: anything but a connection known to be lost. */
  get online(): boolean {
    return this.#status !== 'reconnecting';
  }

  readonly getSnapshot = (): RealtimeStatus => this.#status;

  readonly subscribe = (listener: Listener): (() => void) => this.#listeners.subscribe(null, listener);

  set(status: RealtimeStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    if (status === 'reconnecting') {
      this.#timer ??= setTimeout(() => {
        this.#timer = null;
        this.#offline = true;
        this.#listeners.notify(null);
      }, OFFLINE_GRACE_MS);
    } else {
      if (this.#timer !== null) clearTimeout(this.#timer);
      this.#timer = null;
      this.#offline = false;
    }
    this.#listeners.notify(null);
  }
}

// ── typing ──────────────────────────────────────────────────────────────────────────────────────────

/** A `typing` event holds for this long without a refresh (the contract: about 6 s). */
export const TYPING_TIMEOUT_MS = 6_000;

const NOBODY: readonly Id[] = [];

export interface TypingClock {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

const REAL_CLOCK: TypingClock = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export class TypingStore {
  /** Conversation → who is typing, most recent first. */
  readonly #people = new Map<Id, readonly Id[]>();
  readonly #timers = new Map<string, unknown>();
  readonly #listeners = new Listeners<Id>();
  readonly #clock: TypingClock;

  constructor(clock: TypingClock = REAL_CLOCK) {
    this.#clock = clock;
  }

  /** Who is typing in a conversation, most recent first (the same array until it changes). */
  typing(conversationId: Id): readonly Id[] {
    return this.#people.get(conversationId) ?? NOBODY;
  }

  subscribe(conversationId: Id, listener: Listener): () => void {
    return this.#listeners.subscribe(conversationId, listener);
  }

  /** A `typing` event: on (refreshes the timeout) or off. */
  set(conversationId: Id, personId: Id, typing: boolean): void {
    const key = `${conversationId}\u0000${personId}`;
    const timer = this.#timers.get(key);
    if (timer !== undefined) this.#clock.clearTimeout(timer);
    this.#timers.delete(key);
    const current = this.typing(conversationId);
    if (typing) {
      this.#timers.set(
        key,
        this.#clock.setTimeout(() => {
          this.set(conversationId, personId, false);
        }, TYPING_TIMEOUT_MS),
      );
      if (current[0] === personId) return;
      this.#update(conversationId, [personId, ...current.filter((id) => id !== personId)]);
      return;
    }
    if (!current.includes(personId)) return;
    this.#update(
      conversationId,
      current.filter((id) => id !== personId),
    );
  }

  /** Someone's message arrived: they stopped typing. */
  stopped(conversationId: Id, personId: Id): void {
    this.set(conversationId, personId, false);
  }

  dispose(): void {
    for (const timer of this.#timers.values()) this.#clock.clearTimeout(timer);
    this.#timers.clear();
  }

  #update(conversationId: Id, people: readonly Id[]): void {
    if (people.length === 0) this.#people.delete(conversationId);
    else this.#people.set(conversationId, people);
    this.#listeners.notify(conversationId);
  }
}

// ── receipts ────────────────────────────────────────────────────────────────────────────────────────

/** Other people's markers in one conversation, by person. */
export type ReceiptMap = ReadonlyMap<Id, ReadMarker>;

const NO_RECEIPTS: ReceiptMap = new Map();

export class ReceiptStore {
  readonly #byConversation = new Map<Id, ReceiptMap>();
  readonly #listeners = new Listeners<Id>();

  receipts(conversationId: Id): ReceiptMap {
    return this.#byConversation.get(conversationId) ?? NO_RECEIPTS;
  }

  subscribe(conversationId: Id, listener: Listener): () => void {
    return this.#listeners.subscribe(conversationId, listener);
  }

  /** The server's list (`listReadMarkers`): replaces what was known. */
  seed(conversationId: Id, markers: readonly ReadMarker[]): void {
    this.#byConversation.set(conversationId, new Map(markers.map((marker) => [marker.personId, marker])));
    this.#listeners.notify(conversationId);
  }

  /** A `read` or `delivered` event. Reading implies delivery. */
  move(conversationId: Id, personId: Id, kind: 'read' | 'delivered', messageId: Id): void {
    const current = this.receipts(conversationId);
    const before = current.get(personId) ?? { personId, readMessageId: null, deliveredMessageId: null };
    const next: ReadMarker =
      kind === 'read'
        ? { personId, readMessageId: messageId, deliveredMessageId: messageId }
        : { ...before, deliveredMessageId: messageId };
    if (next.readMessageId === before.readMessageId && next.deliveredMessageId === before.deliveredMessageId) return;
    const map = new Map(current);
    map.set(personId, next);
    this.#byConversation.set(conversationId, map);
    this.#listeners.notify(conversationId);
  }
}

// ── presence ────────────────────────────────────────────────────────────────────────────────────────

export class PresenceStore {
  readonly #byPerson = new Map<Id, Presence>();
  readonly #listeners = new Listeners<Id>();

  /** The presence heard over realtime, else `fallback` (what the server's list said). */
  presence(personId: Id, fallback: Presence): Presence {
    return this.#byPerson.get(personId) ?? fallback;
  }

  subscribe(personId: Id, listener: Listener): () => void {
    return this.#listeners.subscribe(personId, listener);
  }

  set(personId: Id, presence: Presence): void {
    if (this.#byPerson.get(personId) === presence) return;
    this.#byPerson.set(personId, presence);
    this.#listeners.notify(personId);
  }
}
