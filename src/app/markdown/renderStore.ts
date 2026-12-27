/**
 * The render store — what message rows subscribe to — and, in the same structure, the RenderCache.
 *
 *  - Per-key subscriptions (useSyncExternalStore): a change to one key never notifies another key's
 *    listeners. `onStreamPublish` listeners (the timeline's re-pin hook) hear streaming publishes only.
 *  - Immutable snapshots: every change stores a new RenderedMessage with `rev + 1`; callers reuse the
 *    RenderedBlock objects of unchanged blocks so memoized blocks bail out.
 *  - Cache: a finished render carries its cache id — hash(key, contentHash, PIPELINE_VERSION,
 *    catalogHash) — so `renderMessages` knows a hit without asking the worker. Converted elements are
 *    kept per block; the hast is not.
 *  - Retention, by conversation (every entry is tagged with one):
 *     - every loaded message of the OPEN conversation — the one whose row mounted last — is kept, whatever
 *       the budget: scrolling it end to end and back never re-parses (a budget smaller than the thread
 *       would evict exactly the rows the reader returns to, whatever the order). So is every message of
 *       the conversation rendered LAST, which is normally the one being opened (its history is parsed
 *       before its first row mounts);
 *     - recently opened conversations stay too, until their history query is garbage-collected
 *       (`evictConversation`, on the QueryCache's `removed`), within a budget in hast nodes for everything
 *       not on screen: over it, the conversation viewed longest ago gives up entries first (its least
 *       recently used first). RENDER_CACHE_NODES holds a 10,000-message thread with headroom, so one
 *       recently opened large thread survives a visit elsewhere too;
 *     - entries a row shows (subscribed) and streaming ones are pinned: never evicted, not in the budget.
 *  - Deferred upgrades: a deadline fallback (plain text) whose markdown arrives while the row is mounted
 *    is swapped in only when the row unmounts (off-screen), so the visible row never reflows.
 */
import type { RenderedMessage, RenderStore, RowKey } from './api.ts';

/**
 * Budget for cached renders no row shows, in hast nodes (the open conversation may exceed it alone). The
 * 10,000-message fixture needs ≈ 350,000.
 */
export const RENDER_CACHE_NODES = 500_000;

export type MessageSnapshot = Omit<RenderedMessage, 'key' | 'rev'>;

export interface EntryMeta {
  readonly conversationId: string;
  /** Identity of a finished render (absent while streaming / for unknown content). */
  readonly cacheId?: string;
  /** Block hashes by ordinal (lets a new render reuse unchanged blocks). */
  readonly hashes?: readonly string[];
  /** Block costs by ordinal (kept with reused blocks). */
  readonly costs?: readonly number[];
  /** Budget cost (hast nodes). */
  readonly cost: number;
  readonly streaming: boolean;
  /** Plain fallback after a deadline; its markdown upgrade waits until the row is off-screen. */
  readonly deferred?: boolean;
}

interface Entry {
  readonly message: RenderedMessage;
  readonly meta: EntryMeta;
  pending?: { readonly snapshot: MessageSnapshot; readonly meta: EntryMeta };
}

export interface MarkdownRenderStoreOptions {
  readonly maxCost?: number;
}

/** Unpinned entries of one conversation, least recently used first, with their costs. */
type ConversationCache = Map<RowKey, number>;

export class MarkdownRenderStore implements RenderStore {
  readonly #entries = new Map<RowKey, Entry>();
  readonly #listeners = new Map<RowKey, Set<() => void>>();
  readonly #publishListeners = new Set<(key: RowKey) => void>();
  readonly #maxCost: number;
  /** Evictable (unpinned) entries by conversation; Map order = least recently viewed conversation first. */
  readonly #cached = new Map<string, ConversationCache>();
  /** Total cost of the evictable entries. */
  #cost = 0;
  /** The conversation whose row mounted last: never evicted for budget. */
  #open: string | undefined;
  /** The conversation whose render was stored last (normally the one opening): never evicted for budget. */
  #latest: string | undefined;

  constructor(options: MarkdownRenderStoreOptions = {}) {
    this.#maxCost = options.maxCost ?? RENDER_CACHE_NODES;
  }

  // ── RenderStore ────────────────────────────────────────────────────────────────────────────────

  get(key: RowKey): RenderedMessage | undefined {
    const entry = this.#entries.get(key);
    // A read is a use: refresh the key's recency within its conversation (pinned keys are not cached).
    if (entry) {
      const cache = this.#cached.get(entry.meta.conversationId);
      const cost = cache?.get(key);
      if (cache && cost !== undefined) {
        cache.delete(key);
        cache.set(key, cost);
      }
    }
    return entry?.message;
  }

  subscribe(key: RowKey, listener: () => void): () => void {
    let set = this.#listeners.get(key);
    if (!set) {
      set = new Set();
      this.#listeners.set(key, set);
      this.#uncache(key);
      const conversationId = this.#entries.get(key)?.meta.conversationId;
      if (conversationId !== undefined) this.#opened(conversationId);
    }
    set.add(listener);
    return () => {
      const current = this.#listeners.get(key);
      if (!current?.delete(listener) || current.size > 0) return;
      this.#listeners.delete(key);
      this.#released(key);
    };
  }

  onStreamPublish(listener: (key: RowKey) => void): () => void {
    this.#publishListeners.add(listener);
    return () => {
      this.#publishListeners.delete(listener);
    };
  }

  // ── owner API (the markdown client) ────────────────────────────────────────────────────────────

  entry(key: RowKey): { readonly message: RenderedMessage; readonly meta: EntryMeta } | undefined {
    return this.#entries.get(key);
  }

  hasSubscribers(key: RowKey): boolean {
    return (this.#listeners.get(key)?.size ?? 0) > 0;
  }

  /** Stores a new snapshot for `key` and notifies its listeners (and stream listeners if `streamPublish`). */
  set(key: RowKey, snapshot: MessageSnapshot, meta: EntryMeta, streamPublish = false): RenderedMessage {
    const previous = this.#entries.get(key);
    const message: RenderedMessage = { ...snapshot, key, rev: (previous?.message.rev ?? 0) + 1 };
    this.#uncache(key);
    this.#entries.set(key, { message, meta });
    if (this.hasSubscribers(key)) this.#opened(meta.conversationId);
    else if (!meta.streaming) {
      this.#latest = meta.conversationId;
      this.#cache(key);
    }
    this.#notify(key);
    if (streamPublish) for (const listener of [...this.#publishListeners]) listener(key);
    return message;
  }

  /**
   * Upgrades a deferred (plain fallback) entry: immediately when no row shows it, otherwise when the
   * last subscriber leaves.
   */
  upgrade(key: RowKey, snapshot: MessageSnapshot, meta: EntryMeta): void {
    const entry = this.#entries.get(key);
    if (entry && this.hasSubscribers(key) && entry.meta.deferred === true) {
      entry.pending = { snapshot, meta };
      return;
    }
    this.set(key, snapshot, meta);
  }

  /** Records the entry's conversation (for eviction) without a new snapshot: nothing a row shows changed. */
  retag(key: RowKey, conversationId: string): void {
    const entry = this.#entries.get(key);
    if (!entry || entry.meta.conversationId === conversationId) return;
    const cached = this.#uncache(key);
    this.#entries.set(key, { ...entry, meta: { ...entry.meta, conversationId } });
    if (cached) this.#cache(key);
    else if (this.hasSubscribers(key)) this.#opened(conversationId);
  }

  delete(key: RowKey): void {
    if (!this.#entries.has(key)) return;
    this.#uncache(key);
    this.#entries.delete(key);
    this.#notify(key);
  }

  /** Drops every non-streaming entry of a conversation. Returns the dropped keys. */
  evictConversation(conversationId: string): RowKey[] {
    const dropped: RowKey[] = [];
    for (const [key, entry] of [...this.#entries]) {
      if (entry.meta.conversationId !== conversationId || entry.meta.streaming) continue;
      dropped.push(key);
      this.delete(key);
    }
    if (this.#open === conversationId) this.#open = undefined;
    if (this.#latest === conversationId) this.#latest = undefined;
    return dropped;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** Budget used by entries no row shows (tests, dev stats). */
  get cachedCost(): number {
    return this.#cost;
  }

  /** The conversation never evicted for budget (tests, dev stats). */
  get openConversation(): string | undefined {
    return this.#open;
  }

  clear(): void {
    this.#entries.clear();
    this.#cached.clear();
    this.#cost = 0;
    this.#open = undefined;
    this.#latest = undefined;
  }

  // ── internals ──────────────────────────────────────────────────────────────────────────────────

  /** A row of `conversationId` mounted: it becomes the open conversation (and the most recently viewed). */
  #opened(conversationId: string): void {
    const cache = this.#cached.get(conversationId);
    if (cache) {
      this.#cached.delete(conversationId);
      this.#cached.set(conversationId, cache);
    }
    if (this.#open === conversationId) return;
    this.#open = conversationId;
    // The conversation open before is evictable now.
    this.#trim();
  }

  /** Makes an unpinned entry evictable (most recently used in its conversation), then trims. */
  #cache(key: RowKey): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    const { conversationId, cost } = entry.meta;
    let cache = this.#cached.get(conversationId);
    if (!cache) {
      cache = new Map();
      this.#cached.set(conversationId, cache);
    }
    cache.set(key, cost);
    this.#cost += cost;
    this.#trim(key);
  }

  /** Takes `key` out of the evictable set (pinned, replaced or deleted). Returns whether it was in it. */
  #uncache(key: RowKey): boolean {
    const entry = this.#entries.get(key);
    if (!entry) return false;
    const { conversationId } = entry.meta;
    const cache = this.#cached.get(conversationId);
    const cost = cache?.get(key);
    if (!cache || cost === undefined) return false;
    cache.delete(key);
    this.#cost -= cost;
    if (cache.size === 0) {
      this.#cached.delete(conversationId);
      // Float-free costs, but keep the invariant exact anyway.
      if (this.#cached.size === 0) this.#cost = 0;
    }
    return true;
  }

  /**
   * Over budget: evicts from the conversation viewed longest ago first, never from the open one or the one
   * rendered last, and never `keep` (a render just stored is not dropped right away: the timeline would only
   * request it again).
   */
  #trim(keep?: RowKey): void {
    if (this.#cost <= this.#maxCost) return;
    for (const [conversationId, cache] of this.#cached) {
      if (conversationId === this.#open || conversationId === this.#latest) continue;
      for (const [key, cost] of cache) {
        if (this.#cost <= this.#maxCost) return;
        if (key === keep) continue;
        cache.delete(key);
        this.#cost -= cost;
        this.#entries.delete(key);
      }
      if (cache.size === 0) this.#cached.delete(conversationId);
    }
    if (this.#cached.size === 0) this.#cost = 0;
  }

  /** The last subscriber left: apply a deferred upgrade (now off-screen) and return the entry to the cache. */
  #released(key: RowKey): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    if (entry.pending) {
      this.set(key, entry.pending.snapshot, entry.pending.meta);
      return;
    }
    if (!entry.meta.streaming) this.#cache(key);
  }

  #notify(key: RowKey): void {
    const set = this.#listeners.get(key);
    if (!set) return;
    for (const listener of [...set]) listener();
  }
}
