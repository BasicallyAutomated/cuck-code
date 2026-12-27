/**
 * Least-recently-used cache with a cost budget (entry count by default, or any additive measure such as
 * hast node counts or bytes). Map insertion order is the recency order, so every operation is O(1)
 * amortized and eviction walks from the oldest entry.
 *
 * `onEvict` fires for every value that leaves the cache for any reason, so owners can release resources
 * (e.g. revoke blob URLs). Callbacks run only after the cache is consistent again, so they may safely
 * read or write the cache. So may `deleteWhere` predicates and the bodies of loops over the cache: those
 * walk a snapshot, because `get()` moves an entry to the end of the live Map, where a walk of the Map
 * itself would meet it again (forever, if every visit calls `get()`).
 *
 * Environment-neutral (main thread and workers).
 */

export type EvictReason =
  /** Pushed out to stay within `maxCost`. */
  | 'capacity'
  /** Replaced by `set()` with a different value under the same key. */
  | 'replaced'
  /** Removed by `delete()` / `deleteWhere()`. */
  | 'deleted'
  /** Removed by `clear()`. */
  | 'cleared'
  /** Never stored: its own cost exceeds `maxCost`. Ownership still passes to the cache, so it is released. */
  | 'rejected';

export interface LruOptions<K, V> {
  /** Total cost budget (≥ 0). With the default cost function this is the maximum entry count. */
  readonly maxCost: number;
  /** Cost of one entry (finite, ≥ 0). Default: 1. Evaluated once, on `set()`. */
  readonly cost?: (value: V, key: K) => number;
  readonly onEvict?: (key: K, value: V, reason: EvictReason) => void;
}

interface Entry<V> {
  readonly value: V;
  readonly cost: number;
}

type Eviction<K, V> = readonly [key: K, value: V, reason: EvictReason];

export class Lru<K, V> {
  readonly #entries = new Map<K, Entry<V>>();
  readonly #cost: ((value: V, key: K) => number) | undefined;
  readonly #onEvict: ((key: K, value: V, reason: EvictReason) => void) | undefined;
  #maxCost: number;
  #totalCost = 0;

  constructor(options: LruOptions<K, V>) {
    assertCost(options.maxCost, 'maxCost');
    this.#maxCost = options.maxCost;
    this.#cost = options.cost;
    this.#onEvict = options.onEvict;
  }

  get size(): number {
    return this.#entries.size;
  }

  get totalCost(): number {
    return this.#totalCost;
  }

  get maxCost(): number {
    return this.#maxCost;
  }

  has(key: K): boolean {
    return this.#entries.has(key);
  }

  /** Returns the value and marks it most recently used. */
  get(key: K): V | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  /** Returns the value without touching recency (for inspection, stats, eviction planning). */
  peek(key: K): V | undefined {
    return this.#entries.get(key)?.value;
  }

  /**
   * Inserts or replaces `key` as the most recently used entry, then evicts the oldest entries until the
   * budget holds. Returns false when the value alone exceeds `maxCost`: it is then released as 'rejected',
   * and any previous value under `key` is released too, so a failed update never leaves stale data behind.
   */
  set(key: K, value: V, cost?: number): boolean {
    const entryCost = cost ?? (this.#cost ? this.#cost(value, key) : 1);
    assertCost(entryCost, 'cost');
    const evicted: Eviction<K, V>[] = [];
    const previous = this.#entries.get(key);
    if (previous !== undefined) {
      this.#entries.delete(key);
      this.#totalCost -= previous.cost;
      if (!Object.is(previous.value, value)) evicted.push([key, previous.value, 'replaced']);
    }
    if (entryCost > this.#maxCost) {
      evicted.push([key, value, 'rejected']);
      if (this.#entries.size === 0) this.#totalCost = 0;
      this.#notify(evicted);
      return false;
    }
    this.#entries.set(key, { value, cost: entryCost });
    this.#totalCost += entryCost;
    this.#trim(evicted);
    this.#notify(evicted);
    return true;
  }

  delete(key: K): boolean {
    const entry = this.#entries.get(key);
    if (entry === undefined) return false;
    this.#entries.delete(key);
    this.#totalCost -= entry.cost;
    this.#notify([[key, entry.value, 'deleted']]);
    return true;
  }

  /**
   * Removes every entry the predicate selects (e.g. all blocks of one conversation). Returns the count.
   * The predicate may use the cache; entries it removes or replaces meanwhile are left as they are.
   */
  deleteWhere(predicate: (key: K, value: V) => boolean): number {
    const evicted: Eviction<K, V>[] = [];
    for (const [key, entry] of [...this.#entries]) {
      // Identity, not presence: `get()` re-inserts the same entry, a replacement is a new one.
      if (this.#entries.get(key) !== entry || !predicate(key, entry.value)) continue;
      if (this.#entries.get(key) !== entry) continue;
      this.#entries.delete(key);
      this.#totalCost -= entry.cost;
      evicted.push([key, entry.value, 'deleted']);
    }
    this.#notify(evicted);
    return evicted.length;
  }

  clear(): void {
    const evicted: Eviction<K, V>[] = [];
    for (const [key, entry] of this.#entries) evicted.push([key, entry.value, 'cleared']);
    this.#entries.clear();
    this.#totalCost = 0;
    this.#notify(evicted);
  }

  /** Changes the budget; shrinking evicts immediately (oldest first). */
  resize(maxCost: number): void {
    assertCost(maxCost, 'maxCost');
    this.#maxCost = maxCost;
    const evicted: Eviction<K, V>[] = [];
    this.#trim(evicted);
    this.#notify(evicted);
  }

  /** Keys from least to most recently used (a snapshot; see `entries()`). */
  *keys(): IterableIterator<K> {
    for (const [key] of this.entries()) yield key;
  }

  /**
   * [key, value] pairs from least to most recently used, as of the first step. Does not touch recency.
   * The loop body may use the cache: entries removed meanwhile are skipped, replaced ones yield their
   * current value, and entries added meanwhile are not visited.
   */
  *entries(): IterableIterator<[K, V]> {
    for (const key of [...this.#entries.keys()]) {
      const entry = this.#entries.get(key);
      if (entry !== undefined) yield [key, entry.value];
    }
  }

  [Symbol.iterator](): IterableIterator<[K, V]> {
    return this.entries();
  }

  #trim(evicted: Eviction<K, V>[]): void {
    while (this.#totalCost > this.#maxCost) {
      const oldest = this.#entries.entries().next();
      if (oldest.done === true) break;
      const [key, entry] = oldest.value;
      this.#entries.delete(key);
      this.#totalCost -= entry.cost;
      evicted.push([key, entry.value, 'capacity']);
    }
    // Float costs can leave a tiny residue once everything is gone; keep the invariant exact.
    if (this.#entries.size === 0) this.#totalCost = 0;
  }

  #notify(evicted: readonly Eviction<K, V>[]): void {
    const onEvict = this.#onEvict;
    if (!onEvict) return;
    for (const [key, value, reason] of evicted) onEvict(key, value, reason);
  }
}

function assertCost(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`Lru: ${name} must be a finite number ≥ 0`);
}
