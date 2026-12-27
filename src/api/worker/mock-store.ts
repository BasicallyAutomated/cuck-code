/**
 * The MockBackend's in-memory "database". It lives exactly as long as the worker: nothing persists across
 * reloads or worker respawns (documented: storage = the ApiClient boundary; a real backend persists).
 *
 * Threads are lazy: positions 1…N of a seeded thread are generated on demand (and kept in a small LRU),
 * so the 10,000-message conversation costs nothing until pages of it are requested, and only those pages.
 */
import type { Conversation, ConversationSummary, Id, Message, Settings, SettingsPatch } from '../contract/index.ts';
import { Lru } from '../../lib/lru.ts';
import { toSummary } from '../../mocks/chat.mock.ts';
import { arraySequence, compareByUpdated, updatedKey, type Sequence } from '../../mocks/paginate.ts';

/** Generated messages kept between requests (a few pages; regenerating one is cheap anyway). */
const GENERATED_CACHE_SIZE = 400;

export interface ThreadStoreOptions {
  /** Positions 1…count are seeded (generated on demand). */
  readonly count: number;
  readonly generate: (position: number) => Message;
  /** Position a seeded message id encodes, if it is one (seeded ids are derived from positions). */
  readonly positionOf: (id: Id) => number | undefined;
}

export class ThreadStore {
  readonly #generate: (position: number) => Message;
  readonly #positionOf: (id: Id) => number | undefined;
  readonly #generatedCount: number;
  /** Messages written in this session (appended, or replacing a generated one), by position. */
  readonly #written = new Map<number, Message>();
  /** Position of each written message by id: server ids are opaque, so they cannot be mapped back. */
  readonly #writtenIds = new Map<Id, number>();
  readonly #cache = new Lru<number, Message>({ maxCost: GENERATED_CACHE_SIZE });
  #total: number;

  constructor(options: ThreadStoreOptions) {
    this.#generatedCount = options.count;
    this.#generate = options.generate;
    this.#positionOf = options.positionOf;
    this.#total = options.count;
  }

  get total(): number {
    return this.#total;
  }

  at(position: number): Message | undefined {
    if (!Number.isInteger(position) || position < 1 || position > this.#total) return undefined;
    const written = this.#written.get(position);
    if (written) return written;
    if (position > this.#generatedCount) return undefined;
    let message = this.#cache.get(position);
    if (!message) {
      message = this.#generate(position);
      this.#cache.set(position, message);
    }
    return message;
  }

  /**
   * The message with this id, wherever it sits, in O(1). A replaced message (regenerate) is gone: its
   * id no longer resolves, while its replacement's does.
   */
  find(id: Id): Message | undefined {
    const position = this.#writtenIds.get(id) ?? this.#positionOf(id);
    if (position === undefined) return undefined;
    const message = this.at(position);
    return message?.id === id ? message : undefined;
  }

  /** Appends at position `total + 1` (the message must carry that position). */
  append(message: Message): void {
    if (message.position !== this.#total + 1) throw new RangeError('ThreadStore.append: position out of order');
    this.#total = message.position;
    this.#write(message);
  }

  /**
   * Cuts the thread after `total` messages (a branch switch: the path that followed is stored elsewhere). Seeded
   * messages past the cut are never served again unless a new message is appended at their position.
   */
  truncate(total: number): void {
    if (!Number.isInteger(total) || total < 0 || total > this.#total) throw new RangeError('ThreadStore.truncate');
    for (let position = total + 1; position <= this.#total; position += 1) {
      const written = this.#written.get(position);
      if (written) this.#writtenIds.delete(written.id);
      this.#written.delete(position);
    }
    this.#total = total;
  }

  /** Messages at positions `from`…total, in order (a branch's path from one of its messages on). */
  slice(from: number): Message[] {
    const messages: Message[] = [];
    for (let position = Math.max(1, from); position <= this.#total; position += 1) {
      const message = this.at(position);
      if (message) messages.push(message);
    }
    return messages;
  }

  /** Replaces the message at `message.position` (stream progress, regenerate). Positions never move. */
  replace(message: Message): void {
    if (message.position < 1 || message.position > this.#total) throw new RangeError('ThreadStore.replace: no slot');
    this.#write(message);
  }

  #write(message: Message): void {
    const previous = this.#written.get(message.position);
    if (previous && previous.id !== message.id) this.#writtenIds.delete(previous.id);
    this.#written.set(message.position, message);
    this.#writtenIds.set(message.id, message.position);
  }

  /** Ascending by position; the sort key is the position itself. */
  sequence(): Sequence<Message> {
    return {
      length: this.#total,
      at: (index) => {
        const message = this.at(index + 1);
        if (!message) throw new RangeError('ThreadStore.sequence: index out of range');
        return message;
      },
      keyAt: (index) => [index + 1],
    };
  }
}

export class ConversationTable {
  readonly #records = new Map<Id, Conversation>();
  readonly #threads = new Map<Id, ThreadStore>();
  readonly #createThread: (record: Conversation) => ThreadStore;
  #sorted: readonly ConversationSummary[] | undefined;

  /** `createThread` builds a conversation's thread on first access (seeded, or empty). */
  constructor(records: readonly Conversation[], createThread: (record: Conversation) => ThreadStore) {
    this.#createThread = createThread;
    for (const record of records) this.#records.set(record.id, record);
  }

  get(id: Id): Conversation | undefined {
    return this.#records.get(id);
  }

  put(record: Conversation): void {
    this.#records.set(record.id, record);
    this.#sorted = undefined;
  }

  thread(id: Id): ThreadStore | undefined {
    let thread = this.#threads.get(id);
    if (thread) return thread;
    const record = this.#records.get(id);
    if (!record) return undefined;
    thread = this.#createThread(record);
    this.#threads.set(id, thread);
    return thread;
  }

  setThread(id: Id, thread: ThreadStore): void {
    this.#threads.set(id, thread);
  }

  /** Removes a conversation and its thread. Returns false when it did not exist. */
  delete(id: Id): boolean {
    if (!this.#records.delete(id)) return false;
    this.#threads.delete(id);
    this.#sorted = undefined;
    return true;
  }

  /** Summaries in canonical list order (re-sorted only after a change). */
  summaries(): Sequence<ConversationSummary> {
    // Temporary chats are never listed (Conversation.temporary).
    this.#sorted ??= [...this.#records.values()]
      .filter((record) => record.temporary !== true)
      .map(toSummary)
      .sort(compareByUpdated);
    return arraySequence(this.#sorted, updatedKey);
  }
}

/**
 * Server-side PATCH semantics: each named section is shallow-merged. Returns undefined when the patch
 * names an unknown section or field, or changes a value's type (the server answers `validation`).
 */
export function mergeSettings(current: Settings, patch: SettingsPatch, updatedAt: string): Settings | undefined {
  const next: Record<string, unknown> = { ...current };
  for (const [section, fields] of Object.entries(patch as Readonly<Record<string, unknown>>)) {
    // Own keys only: a structured-cloned patch may carry `__proto__` or `constructor` as data.
    const base: unknown = Object.hasOwn(current, section) ? next[section] : undefined;
    if (typeof base !== 'object' || base === null || typeof fields !== 'object' || fields === null) return undefined;
    for (const [field, value] of Object.entries(fields)) {
      if (!Object.hasOwn(base, field)) return undefined;
      const prior: unknown = (base as Readonly<Record<string, unknown>>)[field];
      if (typeof prior !== typeof value) return undefined;
    }
    next[section] = { ...base, ...fields };
  }
  return { ...(next as unknown as Settings), updatedAt };
}
