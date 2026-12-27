/**
 * The coordination room (A2.41; DESIGN § Worktrees, git and agents › Agents talking to each other, § Resource
 * reservations): one channel per organisation and one per project that every agent session and every person who may
 * see it reads and posts to.
 *
 *  - FREE TEXT beside STRUCTURED posts: a claim of a machine, a path or a resource with an expiry; an allocation (the
 *    lead or a person gives a resource to an agent); a need; a block; a hand-off; a release;
 *  - CLAIMS ARE SOCIAL, RESERVATIONS ARE ENFORCED: a claim says "I am using vega until 14:30" so a second session reads
 *    it and waits or goes elsewhere; the scheduler reads them through `claimsFor(machine)` (a seam: placement still
 *    decides from the machine's reservation, docs/architecture/coordination.md). A machine's claims are checked across
 *    every room of the organisation, a path's within its project;
 *  - A LEAD AGENT, named by a person, may allocate and release anyone's claim, like a person who works on the project;
 *  - PEERS INFORM, THEY NEVER AUTHORISE: no post approves, raises a mode or answers for a person (an authority kind is
 *    refused, `peers_inform_only`), and an agent releases only what it holds unless it is the room's lead;
 *  - A2.23's CHATTER GUARD: an agent posting more than `maxPosts` times without progress (`noteProgress`) is refused,
 *    the room gets one notice and the supervisor hears once;
 *  - DELIVERY: `deliver` hands a session what arrived in its rooms since its last step boundary (a person's post
 *    reaches every agent in the room), its first time the room's latest posts and what is held there.
 *
 * `RoomState` is the app's (presence, delivery cursors, chatter counts); a `RoomService` is built over a store per
 * call (the request's transaction on a server).
 */
import { randomUUID } from 'node:crypto';
import type { RoomStore, HoldingScope } from './room-store.ts';
import {
  AUTHORITY_KINDS,
  POSTABLE_KINDS,
  RESOURCE_KINDS,
  type NewPost,
  type RoomActor,
  type RoomLeadRecord,
  type RoomPostKind,
  type RoomPresence,
  type RoomRef,
  type RoomResource,
  type RoomResourceKind,
  type StoredPost,
} from './room-types.ts';
import { CoordinationError } from './types.ts';

export * from './room-types.ts';
export { MemoryRoomStore, type RoomStore, type HoldingScope } from './room-store.ts';

export const MAX_ROOM_TEXT = 4000;
export const MAX_RESOURCE_NAME = 300;
export const MAX_CLAIM_MINUTES = 8 * 60;
export const DEFAULT_CLAIM_MINUTES = 30;
/** What a session gets the first time it reads a room at a step boundary, and at most at any one boundary. */
export const FIRST_DELIVERY = 5;
/** How old a post may be to reach a session's first delivery (held claims arrive whatever their age). */
const FIRST_DELIVERY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const MAX_DELIVERY = 20;

export interface RoomStateOptions {
  readonly now?: () => number;
  /** A2.23's guard, per agent: posts since its last progress. */
  readonly chatter?: { readonly maxPosts: number };
  readonly onChatter?: (event: {
    readonly agent: string;
    readonly sessionId: string | null;
    readonly room: string;
    readonly posts: number;
  }) => void;
}

/** The app's side of every room: who is present, what each session was last handed, the chatter counts. */
export class RoomState {
  readonly now: () => number;
  readonly maxPosts: number;
  readonly onChatter: RoomStateOptions['onChatter'];
  readonly presence = new Map<string, RoomPresence>();
  readonly cursors = new Map<string, Map<string, number>>();
  readonly posts = new Map<string, number>();
  readonly tripped = new Set<string>();

  constructor(options: RoomStateOptions = {}) {
    this.now = options.now ?? Date.now;
    this.maxPosts = options.chatter?.maxPosts ?? 8;
    this.onChatter = options.onChatter;
  }
}

export type ClaimOutcome =
  | { readonly granted: true; readonly post: StoredPost; readonly renewed: boolean }
  | { readonly granted: false; readonly heldBy: StoredPost };

export interface RoomReading {
  readonly posts: readonly StoredPost[];
  /** Claims and allocations active in the room now. */
  readonly holding: readonly StoredPost[];
  readonly lead: RoomLeadRecord | null;
}

export interface Delivery {
  readonly posts: readonly StoredPost[];
  /** On a session's first delivery: what is held in its rooms. */
  readonly holding: readonly StoredPost[];
}

/** A name the way claims compare it: a machine or resource case-blind, a path without `./` or slashes at its ends. */
export function normalizeResource(resource: RoomResource): RoomResource {
  const name =
    resource.kind === 'path'
      ? resource.name
          .trim()
          .replace(/\\/g, '/')
          .replace(/^(\.\/)+/, '')
          .replace(/^\/+|\/+$/g, '')
      : resource.name.trim().toLowerCase();
  return { kind: resource.kind, name };
}

/** Two claims collide when they name the same machine or resource, or overlapping paths (one inside the other). */
export function overlaps(a: RoomResource, b: RoomResource): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind !== 'path') return a.name === b.name;
  return a.name === b.name || a.name.startsWith(`${b.name}/`) || b.name.startsWith(`${a.name}/`);
}

const holderOf = (actor: RoomActor): { readonly sessionId: string | null; readonly personId: string | null } =>
  actor.kind === 'agent'
    ? { sessionId: actor.sessionId, personId: null }
    : { sessionId: null, personId: actor.personId };

export class RoomService {
  readonly #store: RoomStore;
  readonly #state: RoomState;

  constructor(store: RoomStore, state: RoomState) {
    this.#store = store;
    this.#state = state;
  }

  get store(): RoomStore {
    return this.#store;
  }

  #now(): number {
    return this.#state.now();
  }

  // ── presence ───────────────────────────────────────────────────────────────────────────────────────

  /** A session is in these rooms (it joins at each reply; the lead picker and the room view list who is present). */
  join(presence: Omit<RoomPresence, 'at'>): void {
    this.#state.presence.set(presence.sessionId, { ...presence, at: this.#now() });
  }

  present(roomKey: string): readonly RoomPresence[] {
    return [...this.#state.presence.values()]
      .filter((entry) => entry.rooms.includes(roomKey))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // ── posting ────────────────────────────────────────────────────────────────────────────────────────

  /**
   * The one refusal of authority: a post of any authority kind is refused for everyone. Peers inform; a person's
   * approval belongs in the prompt itself, never in the room.
   */
  protected refuseAuthority(kind: string, actor: RoomActor): void {
    if (!AUTHORITY_KINDS.has(kind.trim().toLowerCase())) return;
    throw new CoordinationError(
      'peers_inform_only',
      actor.kind === 'agent'
        ? 'the room informs: a post cannot approve anything, raise a mode or answer for a person'
        : 'the room informs: approve or answer in the prompt itself, not in the room',
    );
  }

  #text(text: string | undefined, required: boolean): string {
    const body = (text ?? '').trim();
    if ((required && body === '') || body.length > MAX_ROOM_TEXT) {
      throw new CoordinationError(
        'invalid',
        `a post is ${required ? '1' : '0'} to ${String(MAX_ROOM_TEXT)} characters`,
      );
    }
    return body;
  }

  #resource(resource: RoomResource | null | undefined, required: boolean): RoomResource | null {
    if (resource === null || resource === undefined) {
      if (required) throw new CoordinationError('invalid', 'name the machine, path or resource');
      return null;
    }
    if (!RESOURCE_KINDS.has(resource.kind)) {
      throw new CoordinationError('invalid', 'a resource is a machine, a path or a resource');
    }
    const normal = normalizeResource(resource);
    if (normal.name === '' || normal.name.length > MAX_RESOURCE_NAME) {
      throw new CoordinationError('invalid', `a resource name is 1 to ${String(MAX_RESOURCE_NAME)} characters`);
    }
    return normal;
  }

  #minutes(minutes: number | undefined): number {
    const value = minutes ?? DEFAULT_CLAIM_MINUTES;
    if (!Number.isInteger(value) || value < 1 || value > MAX_CLAIM_MINUTES) {
      throw new CoordinationError('invalid', `a claim lasts 1 to ${String(MAX_CLAIM_MINUTES)} minutes`);
    }
    return value;
  }

  /** The kinds `post` takes (text, need, block, hand-off). */
  protected postable(kind: string): boolean {
    return POSTABLE_KINDS.has(kind);
  }

  /** How many posts an agent may make without progress (the mutant "no chatter guard" answers Infinity). */
  protected chatterLimit(): number {
    return this.#state.maxPosts;
  }

  /** A2.23's guard for the room: an agent posting again and again without progress is stopped; people never are. */
  async #chatter(room: RoomRef, actor: RoomActor): Promise<void> {
    if (actor.kind !== 'agent') return;
    const message = 'you have posted in the room again and again without progress; do work first';
    if (this.#state.tripped.has(actor.sessionId)) throw new CoordinationError('chatter', message);
    const posts = (this.#state.posts.get(actor.sessionId) ?? 0) + 1;
    this.#state.posts.set(actor.sessionId, posts);
    if (posts <= this.chatterLimit()) return;
    this.#state.tripped.add(actor.sessionId);
    await this.#store.insert(
      this.#newPost(
        room,
        { kind: 'system', name: 'system', personId: null, sessionId: null },
        {
          kind: 'notice',
          text: `${actor.name} posted ${String(posts)} times with no progress; the supervisor was told.`,
        },
      ),
    );
    this.#state.onChatter?.({ agent: actor.name, sessionId: actor.sessionId, room: room.key, posts });
    throw new CoordinationError('chatter', message);
  }

  /** Real work by `sessionId` (an edit, a commit, a finished step): its room count starts again. */
  noteProgress(sessionId: string): void {
    this.#state.posts.delete(sessionId);
    this.#state.tripped.delete(sessionId);
  }

  #newPost(
    room: RoomRef,
    author: {
      readonly kind: 'person' | 'agent' | 'system';
      readonly name: string;
      readonly personId: string | null;
      readonly sessionId: string | null;
    },
    fields: Partial<Omit<NewPost, 'id' | 'roomKey' | 'scope' | 'orgId' | 'projectId' | 'at'>> &
      Pick<NewPost, 'kind' | 'text'>,
  ): NewPost {
    return {
      id: randomUUID(),
      roomKey: room.key,
      scope: room.scope,
      orgId: room.orgId,
      projectId: room.projectId,
      authorKind: author.kind,
      authorName: author.name,
      authorPersonId: author.personId,
      authorSessionId: author.sessionId,
      resource: null,
      expiresAt: null,
      forAgent: null,
      holderSessionId: null,
      holderPersonId: null,
      releases: null,
      releasedAt: null,
      at: this.#now(),
      ...fields,
    };
  }

  #author(actor: RoomActor) {
    return actor.kind === 'agent'
      ? { kind: 'agent' as const, name: actor.name, personId: actor.personId, sessionId: actor.sessionId }
      : { kind: 'person' as const, name: actor.name, personId: actor.personId, sessionId: null };
  }

  /** Free text, a need, a block or a hand-off. Claims, allocations and releases have their own calls. */
  async post(
    room: RoomRef,
    actor: RoomActor,
    input: {
      readonly kind: string;
      readonly text?: string;
      readonly resource?: RoomResource | null;
      readonly forAgent?: string | null;
    },
  ): Promise<StoredPost> {
    this.refuseAuthority(input.kind, actor);
    if (!this.postable(input.kind)) {
      throw new CoordinationError(
        'invalid',
        input.kind === 'claim' || input.kind === 'allocation' || input.kind === 'release'
          ? `a ${input.kind} has its own call`
          : 'a post is text, a need, a block or a hand-off',
      );
    }
    const text = this.#text(input.text, true);
    const resource = this.#resource(input.resource, false);
    const forAgent = input.kind === 'handoff' ? (input.forAgent?.trim() ?? '') || null : null;
    await this.#chatter(room, actor);
    return this.#store.insert(
      this.#newPost(room, this.#author(actor), {
        kind: input.kind as RoomPostKind,
        text,
        resource,
        forAgent,
      }),
    );
  }

  /** Where a resource's holders are looked for: a path within the room, anything else across its organisation. */
  #scope(room: RoomRef, resource: RoomResource): HoldingScope {
    return resource.kind === 'path' || room.orgId === null ? { roomKey: room.key } : { orgId: room.orgId };
  }

  #lockKey(room: RoomRef, resource: RoomResource): string {
    return resource.kind === 'path'
      ? `${room.key}:path`
      : `${room.orgId ?? room.key}:${resource.kind}:${resource.name}`;
  }

  /** Whether `held` stands in the way of `wanted` for `holder` (the mutant "claims ignored" answers false). */
  protected conflicts(
    held: StoredPost,
    wanted: RoomResource,
    holder: { readonly sessionId: string | null; readonly personId: string | null },
  ): boolean {
    if (held.resource === null || !overlaps(held.resource, wanted)) return false;
    const same =
      (holder.sessionId !== null && held.holderSessionId === holder.sessionId) ||
      (holder.personId !== null && held.holderPersonId === holder.personId);
    return !same;
  }

  async #hold(
    room: RoomRef,
    actor: RoomActor,
    kind: 'claim' | 'allocation',
    input: {
      readonly resource: RoomResource;
      readonly minutes?: number;
      readonly text?: string;
      readonly forAgent?: RoomLeadRecord;
    },
  ): Promise<ClaimOutcome> {
    const resource = this.#resource(input.resource, true) as RoomResource;
    const minutes = this.#minutes(input.minutes);
    const text = this.#text(input.text, false);
    await this.#chatter(room, actor);
    const holder =
      kind === 'allocation' && input.forAgent !== undefined
        ? { sessionId: input.forAgent.sessionId, personId: null }
        : holderOf(actor);
    return this.#store.withLock(this.#lockKey(room, resource), async () => {
      const now = this.#now();
      const held = await this.#store.holding(this.#scope(room, resource), resource.kind, now);
      const blocking = held.find((post) => this.conflicts(post, resource, holder));
      // Another room's claim (a machine held from another project) shows who and until when, not its words.
      if (blocking !== undefined) {
        return {
          granted: false,
          heldBy: blocking.roomKey === room.key ? blocking : { ...blocking, text: '', projectId: null },
        };
      }
      const expiresAt = now + minutes * 60_000;
      const mine = held.find(
        (post) =>
          post.roomKey === room.key &&
          post.resource?.name === resource.name &&
          (post.holderSessionId === holder.sessionId ||
            (holder.personId !== null && post.holderPersonId === holder.personId)),
      );
      if (mine !== undefined) {
        await this.#store.extend(mine.id, expiresAt);
        return { granted: true, post: { ...mine, expiresAt }, renewed: true };
      }
      const post = await this.#store.insert(
        this.#newPost(room, this.#author(actor), {
          kind,
          text,
          resource,
          expiresAt,
          forAgent: input.forAgent?.name ?? null,
          holderSessionId: holder.sessionId,
          holderPersonId: holder.personId,
        }),
      );
      return { granted: true, post, renewed: false };
    });
  }

  /** "I am using this until …": granted, or who holds it (read their claim, then wait or go elsewhere). */
  claim(
    room: RoomRef,
    actor: RoomActor,
    input: { readonly resource: RoomResource; readonly minutes?: number; readonly text?: string },
  ): Promise<ClaimOutcome> {
    return this.#hold(room, actor, 'claim', input);
  }

  async #mayLead(room: RoomRef, actor: RoomActor): Promise<boolean> {
    if (actor.kind === 'person') return actor.mayLead;
    return (await this.#store.lead(room.key))?.sessionId === actor.sessionId;
  }

  /** The lead or a person who works on the project gives a resource to an agent for a while. */
  async allocate(
    room: RoomRef,
    actor: RoomActor,
    input: {
      readonly resource: RoomResource;
      readonly forAgent: RoomLeadRecord;
      readonly minutes?: number;
      readonly text?: string;
    },
  ): Promise<ClaimOutcome> {
    if (!(await this.#mayLead(room, actor))) {
      throw new CoordinationError('forbidden', 'only the room’s lead or a person who works on the project allocates');
    }
    return this.#hold(room, actor, 'allocation', input);
  }

  /**
   * Ends a claim or an allocation: its holder, the person it is for or who made it, a person who works on the
   * project, or the room's lead. Another agent never ends someone else's claim (it asks in the room instead).
   */
  async release(room: RoomRef, actor: RoomActor, claimId: string, text?: string): Promise<StoredPost> {
    const claim = await this.#store.get(claimId);
    if (claim?.roomKey !== room.key || (claim.kind !== 'claim' && claim.kind !== 'allocation')) {
      throw new CoordinationError('not_found', 'no such claim in this room');
    }
    const body = this.#text(text, false);
    const own =
      actor.kind === 'agent'
        ? claim.holderSessionId === actor.sessionId
        : claim.holderPersonId === actor.personId || claim.authorPersonId === actor.personId;
    if (!own && !(await this.#mayLead(room, actor))) {
      throw new CoordinationError(
        'peers_inform_only',
        actor.kind === 'agent'
          ? 'you can release only what you hold; ask its holder in the room'
          : 'only its holder, the room’s lead or a person who works on the project releases it',
      );
    }
    await this.#chatter(room, actor);
    if (!(await this.markReleased(claim.id))) {
      throw new CoordinationError('invalid', 'that claim was already released');
    }
    return this.#store.insert(
      this.#newPost(room, this.#author(actor), {
        kind: 'release',
        text: body,
        resource: claim.resource,
        releases: claim.id,
        forAgent: claim.forAgent,
      }),
    );
  }

  /** Marks the claim released (the mutant "release never frees" answers true and changes nothing). */
  protected markReleased(claimId: string): Promise<boolean> {
    return this.#store.markReleased(claimId, this.#now());
  }

  // ── reading ────────────────────────────────────────────────────────────────────────────────────────

  async read(room: RoomRef, options: { readonly limit: number; readonly beforeSeq?: number }): Promise<RoomReading> {
    const [posts, holding, lead] = await Promise.all([
      this.#store.list(room.key, options),
      this.#store.holding({ roomKey: room.key }, null, this.#now()),
      this.#store.lead(room.key),
    ]);
    return { posts, holding, lead };
  }

  /**
   * Whether `post` is handed to `viewer`: every post in its rooms but its own, whoever wrote it (a person's post
   * reaches every agent in the room; the mutant "own people only" drops the posts of other people).
   */
  protected deliverable(post: StoredPost, viewer: { readonly sessionId: string; readonly personId: string }): boolean {
    return post.authorSessionId !== viewer.sessionId;
  }

  /**
   * What arrived for `sessionId` in `rooms` since its last step boundary, oldest first (at most MAX_DELIVERY); the
   * first time, the rooms' latest FIRST_DELIVERY posts and what is held in them.
   */
  async deliver(
    viewer: { readonly sessionId: string; readonly personId: string },
    rooms: readonly RoomRef[],
  ): Promise<Delivery> {
    const { sessionId } = viewer;
    let cursors = this.#state.cursors.get(sessionId);
    const first = cursors === undefined;
    if (cursors === undefined) {
      cursors = new Map();
      this.#state.cursors.set(sessionId, cursors);
    }
    const posts: StoredPost[] = [];
    const holding: StoredPost[] = [];
    for (const room of rooms) {
      const after = cursors.get(room.key);
      const fresh =
        after === undefined
          ? await this.#store.list(room.key, { limit: FIRST_DELIVERY })
          : await this.#store.list(room.key, { limit: MAX_DELIVERY, afterSeq: after });
      const last = fresh.at(-1);
      if (last !== undefined) cursors.set(room.key, last.seq);
      else if (after === undefined) cursors.set(room.key, 0);
      // A first delivery is the room's recent life, not its history: a claim that has expired and a post older than a
      // day are left out (2026-11-26, a local test session opened on "expired claims from another agent about an
      // unrelated deployment" and spent its first words on them). Later deliveries are new posts, as they come.
      const now = this.#now();
      const current = (post: StoredPost): boolean =>
        after !== undefined ||
        ((post.expiresAt === null || post.expiresAt > now) && now - post.at <= FIRST_DELIVERY_MAX_AGE_MS);
      posts.push(...fresh.filter((post) => this.deliverable(post, viewer) && current(post)));
      if (first) holding.push(...(await this.#store.holding({ roomKey: room.key }, null, this.#now())));
    }
    posts.sort((a, b) => a.at - b.at || a.seq - b.seq);
    return { posts: posts.slice(-MAX_DELIVERY), holding };
  }

  /** The room's lead agent (a person names it; null clears it). */
  async setLead(room: RoomRef, actor: RoomActor, lead: RoomLeadRecord | null): Promise<void> {
    if (actor.kind !== 'person' || !actor.mayLead) {
      throw new CoordinationError('forbidden', 'a person who works on the project names the room’s lead');
    }
    await this.#store.setLead(room.key, room.orgId, lead, actor.personId);
  }

  lead(room: RoomRef): Promise<RoomLeadRecord | null> {
    return this.#store.lead(room.key);
  }

  /**
   * The scheduler's read port (a seam, A2.41 → the fleet's placement): the claims and allocations active on
   * `machine` (its id or name), across the organisation's rooms.
   */
  async claimsFor(machine: string, scope: { readonly orgId?: string } = {}): Promise<readonly StoredPost[]> {
    const name = normalizeResource({ kind: 'machine', name: machine }).name;
    const held = await this.#store.holding(scope, 'machine' satisfies RoomResourceKind, this.#now());
    return held.filter((post) => post.resource?.name === name);
  }
}
