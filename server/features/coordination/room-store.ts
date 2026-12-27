/**
 * Where a room's posts live (A2.41): the `RoomStore` the room service (./room.ts) reads and writes, and
 * `MemoryRoomStore`, the store of the lanes verify and of anything without a database. ./room-repo.ts is the
 * The old hosted database one (the server's, under the request's row-level security).
 */
import type { NewPost, RoomLeadRecord, RoomResourceKind, StoredPost } from './room-types.ts';

/** Where to look for what holds a resource: one room (paths), or every room of an organisation (machines). */
export interface HoldingScope {
  readonly roomKey?: string;
  readonly orgId?: string;
}

export interface RoomStore {
  /** Stores a post and answers it with its `seq`. */
  insert(post: NewPost): Promise<StoredPost>;
  get(id: string): Promise<StoredPost | undefined>;
  /** A room's posts, oldest first: the newest `limit` before `beforeSeq`, or every one after `afterSeq`. */
  list(
    roomKey: string,
    options: { readonly limit: number; readonly beforeSeq?: number; readonly afterSeq?: number },
  ): Promise<readonly StoredPost[]>;
  /** Claims and allocations of `kind` in `scope` that are not released and not expired at `now`, oldest first. */
  holding(scope: HoldingScope, kind: RoomResourceKind | null, now: number): Promise<readonly StoredPost[]>;
  /** Marks a claim released; false when it already was (two releases race: one wins). */
  markReleased(id: string, at: number): Promise<boolean>;
  extend(id: string, expiresAt: number): Promise<void>;
  /** Runs `run` alone for `key` (a claim's check and insert are one step). */
  withLock<T>(key: string, run: () => Promise<T>): Promise<T>;
  lead(roomKey: string): Promise<RoomLeadRecord | null>;
  setLead(roomKey: string, orgId: string | null, lead: RoomLeadRecord | null, by: string): Promise<void>;
}

const active = (post: StoredPost, now: number): boolean =>
  (post.kind === 'claim' || post.kind === 'allocation') &&
  post.releasedAt === null &&
  (post.expiresAt === null || post.expiresAt > now);

export class MemoryRoomStore implements RoomStore {
  readonly #posts: StoredPost[] = [];
  readonly #leads = new Map<string, RoomLeadRecord>();
  readonly #locks = new Map<string, Promise<unknown>>();
  #seq = 0;

  insert(post: NewPost): Promise<StoredPost> {
    this.#seq += 1;
    const stored: StoredPost = { ...post, seq: this.#seq };
    this.#posts.push(stored);
    return Promise.resolve(stored);
  }

  get(id: string): Promise<StoredPost | undefined> {
    return Promise.resolve(this.#posts.find((post) => post.id === id));
  }

  list(
    roomKey: string,
    options: { readonly limit: number; readonly beforeSeq?: number; readonly afterSeq?: number },
  ): Promise<readonly StoredPost[]> {
    const inRoom = this.#posts.filter(
      (post) =>
        post.roomKey === roomKey &&
        (options.beforeSeq === undefined || post.seq < options.beforeSeq) &&
        (options.afterSeq === undefined || post.seq > options.afterSeq),
    );
    return Promise.resolve(
      options.afterSeq === undefined ? inRoom.slice(-options.limit) : inRoom.slice(0, options.limit),
    );
  }

  holding(scope: HoldingScope, kind: RoomResourceKind | null, now: number): Promise<readonly StoredPost[]> {
    return Promise.resolve(
      this.#posts.filter(
        (post) =>
          active(post, now) &&
          (kind === null || post.resource?.kind === kind) &&
          (scope.roomKey === undefined || post.roomKey === scope.roomKey) &&
          (scope.orgId === undefined || post.orgId === scope.orgId),
      ),
    );
  }

  markReleased(id: string, at: number): Promise<boolean> {
    const index = this.#posts.findIndex((post) => post.id === id);
    const post = this.#posts[index];
    if (post?.releasedAt !== null) return Promise.resolve(false);
    this.#posts[index] = { ...post, releasedAt: at };
    return Promise.resolve(true);
  }

  extend(id: string, expiresAt: number): Promise<void> {
    const index = this.#posts.findIndex((post) => post.id === id);
    const post = this.#posts[index];
    if (post !== undefined) this.#posts[index] = { ...post, expiresAt };
    return Promise.resolve();
  }

  async withLock<T>(key: string, run: () => Promise<T>): Promise<T> {
    const before = this.#locks.get(key) ?? Promise.resolve();
    const mine = before.then(run, run);
    this.#locks.set(
      key,
      mine.catch(() => undefined),
    );
    return mine;
  }

  lead(roomKey: string): Promise<RoomLeadRecord | null> {
    return Promise.resolve(this.#leads.get(roomKey) ?? null);
  }

  setLead(roomKey: string, _orgId: string | null, lead: RoomLeadRecord | null): Promise<void> {
    if (lead === null) this.#leads.delete(roomKey);
    else this.#leads.set(roomKey, lead);
    return Promise.resolve();
  }
}
