/**
 * The mock's conversations and threads, shared by the chat endpoints (./chat.ts), the reply streams
 * (MockBackend) and the realtime simulation (./realtime.ts).
 *
 * `{appName}`-style placeholders are resolved where mock-authored data enters (the dataset, generated
 * threads, preloaded records). User-typed text — message content, titles, and the previews and titles
 * derived from it — is stored and served verbatim, like a real server would.
 */
import type {
  Conversation,
  ConversationKindFilter,
  ConversationSummary,
  Id,
  Message,
  MessageFeedback,
} from '../../contract/index.ts';
import {
  conversationRecord,
  earlierVersions,
  generateMessage,
  positionOfMessageId,
  preloadedConversation,
  titleFromMessage,
  VERSIONED_POSITIONS,
} from '../../../mocks/chat.mock.ts';
import { arraySequence, updatedKey, type Sequence } from '../../../mocks/paginate.ts';
import { plainExcerpt } from '../../../mocks/content.ts';
import type { MockDataset } from '../../../mocks/index.ts';
import { resolvePlaceholders, type PlaceholderValues } from '../../../mocks/placeholders.ts';
import type { ScenarioState } from '../mock-scenario.ts';
import { ConversationTable, ThreadStore } from '../mock-store.ts';

export interface ChatStoreOptions {
  readonly seed: number;
  readonly data: MockDataset;
  readonly placeholders: PlaceholderValues;
  readonly scenario: ScenarioState;
}

/**
 * Sibling versions of one message (edits of a user message, regenerations of a reply): they share a parent and a
 * position. Each version keeps the path that followed it when it was last active; the active version's path is the
 * thread itself.
 */
interface VersionGroup {
  readonly position: number;
  readonly versions: (readonly Message[])[];
  active: number;
}

/**
 * The conversation tree as the mock keeps it: the thread (ThreadStore) is the ACTIVE path; every message with
 * siblings belongs to a group that remembers the other versions and what followed each. A new version (fork) or a
 * switch (select) stores the path being left and puts the chosen one in the thread, so `listMessages` always
 * serves the active path with positions 1…N.
 */
export class BranchTable {
  /** By `conversationId + parentId`. */
  readonly #groups = new Map<string, VersionGroup>();
  /** Version message id → its group's key. */
  readonly #byMessage = new Map<Id, string>();

  /** Registers seeded versions: `versions` oldest first, the last one active (it is the thread's message). */
  seed(conversationId: Id, versions: readonly Message[]): void {
    const active = versions.at(-1);
    if (!active) return;
    const key = groupKey(conversationId, active.parentId);
    this.#groups.set(key, {
      position: active.position,
      versions: versions.map((version) => [version]),
      active: versions.length - 1,
    });
    for (const version of versions) this.#byMessage.set(version.id, key);
  }

  /**
   * `message` becomes a new version at its position (regenerate, edit): the path from that position on is stored
   * with the version it followed, the thread is cut there and `message` appended. Returns the stored message (it
   * carries `versions`).
   */
  fork(conversationId: Id, thread: ThreadStore, message: Message): Message {
    const key = groupKey(conversationId, message.parentId);
    const leaving = thread.slice(message.position);
    let group = this.#groups.get(key);
    if (!group) {
      group = { position: message.position, versions: [], active: 0 };
      this.#groups.set(key, group);
    }
    if (leaving.length > 0) {
      const current = leaving[0];
      if (current) this.#byMessage.set(current.id, key);
      if (group.versions.length === 0) group.versions.push(leaving);
      else group.versions[group.active] = leaving;
    }
    group.versions.push([message]);
    group.active = group.versions.length - 1;
    this.#byMessage.set(message.id, key);
    const heads = refreshHeads(group);
    thread.truncate(message.position - 1);
    const head = heads[group.active] ?? message;
    thread.append(head);
    return head;
  }

  /**
   * Makes the version `messageId` active: returns the new path from its position on (undefined when it is not a
   * version of anything in this conversation).
   */
  select(conversationId: Id, thread: ThreadStore, messageId: Id): readonly Message[] | undefined {
    const key = this.#byMessage.get(messageId);
    const group = !key?.startsWith(`${conversationId}\u0000`) ? undefined : this.#groups.get(key);
    if (!group) return undefined;
    const index = group.versions.findIndex((path) => path[0]?.id === messageId);
    if (index < 0) return undefined;
    if (index === group.active) return thread.slice(group.position);
    group.versions[group.active] = thread.slice(group.position);
    group.active = index;
    refreshHeads(group);
    const path = group.versions[index] ?? [];
    thread.truncate(group.position - 1);
    for (const message of path) thread.append(message);
    return path;
  }

  /** Drops every group of a conversation (it was deleted). */
  forget(conversationId: Id): void {
    const prefix = `${conversationId}\u0000`;
    for (const key of [...this.#groups.keys()]) if (key.startsWith(prefix)) this.#groups.delete(key);
    for (const [id, key] of [...this.#byMessage]) if (key.startsWith(prefix)) this.#byMessage.delete(id);
  }
}

const groupKey = (conversationId: Id, parentId: Id | undefined): string => `${conversationId}\u0000${parentId ?? ''}`;

/** Writes each version head's `versions` (ids oldest first, its own index). Returns the heads. */
function refreshHeads(group: VersionGroup): Message[] {
  const ids = group.versions.map((path) => path[0]?.id ?? '');
  const heads: Message[] = [];
  group.versions.forEach((path, index) => {
    const [head, ...rest] = path;
    if (!head) return;
    const next: Message = { ...head, versions: { ids, index } };
    group.versions[index] = [next, ...rest];
    heads[index] = next;
  });
  return heads;
}

export class ChatStore {
  readonly conversations: ConversationTable;
  /** Sibling versions and the paths that followed them (edit, regenerate, select). */
  readonly branches = new BranchTable();
  /** Collections seeded from their `empty` variant (see mock-scenario.ts). */
  readonly seededEmpty: { readonly conversations: boolean; readonly threads: boolean };
  /** Conversations created without a title: the first user message names them. */
  readonly untitled = new Set<Id>();
  /** Conversations with an accepted stream (MockBackend keeps it current): a branch switch waits for it. */
  readonly streamingIds = new Set<Id>();
  readonly #seed: number;
  readonly #placeholders: PlaceholderValues;
  /** Messenger conversations' authored timelines (messenger mode), by conversation id. */
  readonly #authored: Readonly<Record<Id, readonly Message[]>>;

  constructor(options: ChatStoreOptions) {
    const { data, scenario } = options;
    this.#seed = options.seed;
    this.#authored = data.messaging.threads;
    this.#placeholders = options.placeholders;
    this.seededEmpty = {
      conversations: scenario.seedsEmpty('listConversations'),
      threads: scenario.seedsEmpty('listMessages'),
    };
    const template = data.endpoints.getConversation.empty;
    const records = this.seededEmpty.conversations
      ? []
      : this.seededEmpty.threads
        ? data.conversations.map((record) => ({
            ...record,
            messageCount: template.messageCount,
            preview: template.preview,
            lastReadMessageId: template.lastReadMessageId,
          }))
        : data.conversations;
    this.conversations = new ConversationTable(records, (record) => this.seededThread(record.id, record.messageCount));
    for (const record of records) {
      for (const position of VERSIONED_POSITIONS.get(record.id) ?? []) {
        const active = this.conversations.thread(record.id)?.at(position);
        const earlier = earlierVersions(this.#seed, record.id, position, record.messageCount);
        if (active) this.branches.seed(record.id, [...resolvePlaceholders(earlier, this.#placeholders), active]);
      }
    }
  }

  /**
   * Summaries in list order, only those matching `q` (title or preview, case-insensitive) when it is set, and only
   * those of `kind` (`messenger`: every kind but `assistant`) when that is.
   */
  summaries(q: string | undefined, kind?: ConversationKindFilter): Sequence<ConversationSummary> {
    const all = this.conversations.summaries();
    const words = (q ?? '')
      .trim()
      .toLocaleLowerCase()
      .split(/\s+/u)
      .filter((word) => word.length > 0);
    if (words.length === 0 && kind === undefined) return all;
    const matches: ConversationSummary[] = [];
    for (let index = 0; index < all.length; index += 1) {
      const summary = all.at(index);
      if (kind !== undefined && !(kind === 'messenger' ? summary.kind !== 'assistant' : summary.kind === kind))
        continue;
      const text = `${summary.title}\n${summary.preview}`.toLocaleLowerCase();
      if (words.every((word) => text.includes(word))) matches.push(summary);
    }
    return arraySequence(matches, updatedKey);
  }

  /** Records a rating on a message of the active path. Returns the updated message, or undefined if not found. */
  rate(conversationId: Id, messageId: Id, feedback: MessageFeedback | null): Message | undefined {
    const thread = this.conversations.thread(conversationId);
    const message = thread?.find(messageId);
    if (!thread || message?.role !== 'assistant') return undefined;
    const { feedback: _previous, ...rest } = message;
    const next: Message = feedback === null ? rest : { ...rest, feedback };
    thread.replace(next);
    return next;
  }

  streaming(conversationId: Id): boolean {
    return this.streamingIds.has(conversationId);
  }

  /** Deletes a conversation with its thread and versions. */
  remove(conversationId: Id): boolean {
    this.branches.forget(conversationId);
    this.untitled.delete(conversationId);
    return this.conversations.delete(conversationId);
  }

  /**
   * A conversation's seeded thread: generated on demand, placeholders resolved as each message is made; a messenger
   * conversation's is its authored timeline (already resolved with the dataset).
   */
  seededThread(conversationId: Id, count: number): ThreadStore {
    const authored = this.#authored[conversationId];
    if (authored?.length === count) {
      return new ThreadStore({
        count,
        generate: (position) => {
          const message = authored[position - 1];
          if (!message) throw new RangeError('ChatStore: authored position out of range');
          return message;
        },
        positionOf: (id) => positionOfMessageId(conversationId, id),
      });
    }
    const seed = this.#seed;
    const placeholders = this.#placeholders;
    return new ThreadStore({
      count,
      generate: (position) => resolvePlaceholders(generateMessage(seed, conversationId, position, count), placeholders),
      positionOf: (id) => positionOfMessageId(conversationId, id),
    });
  }

  /** Adds a conversation (with an empty thread) unless it exists. */
  ensure(record: Conversation): void {
    if (this.conversations.get(record.id)) return;
    this.conversations.put(record);
    this.conversations.setThread(record.id, this.seededThread(record.id, 0));
  }

  /**
   * Keeps the conversation record in step with its thread: count, recency, the preview (an excerpt of
   * the LATEST message, so a regenerated reply further up leaves it alone) and, for an untitled
   * conversation, the title derived from the first user message that has plain text to name it by.
   */
  touch(conversationId: Id, message: Message, options: { readonly preview: boolean } = { preview: true }): void {
    const record = this.conversations.get(conversationId);
    const thread = this.conversations.thread(conversationId);
    if (!record || !thread) return;
    const latest = options.preview && message.position === thread.total;
    const title =
      message.role === 'user' && this.untitled.has(conversationId) ? titleFromMessage(message.content) : undefined;
    if (title !== undefined) this.untitled.delete(conversationId);
    this.conversations.put({
      ...record,
      messageCount: thread.total,
      updatedAt: message.createdAt,
      ...(latest ? { preview: plainExcerpt(message.content) } : {}),
      ...(title === undefined ? {} : { title }),
    });
  }

  /** Dev/e2e: replace a conversation's thread with `count` generated messages. */
  preload(conversationId: Id, count: number): void {
    const total = Math.max(0, Math.floor(count));
    const existing = this.conversations.get(conversationId);
    const generated = resolvePlaceholders(
      existing
        ? conversationRecord(this.#seed, { id: conversationId, title: existing.title, messageCount: total })
        : preloadedConversation(this.#seed, conversationId, total),
      this.#placeholders,
    );
    this.conversations.setThread(conversationId, this.seededThread(conversationId, total));
    // An existing conversation keeps its title verbatim (it may be user text), and the session the import made of it
    // (src/mocks/chat.mock.ts: the Chat tab opens that session, whose turns are read from this thread).
    this.conversations.put(
      existing
        ? {
            ...generated,
            title: existing.title,
            ...(existing.session === undefined ? {} : { session: existing.session }),
          }
        : generated,
    );
  }
}
