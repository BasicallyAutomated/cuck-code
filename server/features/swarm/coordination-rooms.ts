/**
 * The app room across the LAN swarm (L.23 part 1). Each instance keeps its own app room (local mode's room for the
 * whole app, `org:<LOCAL_ORG_ID>`, server/features/coordination); what crosses a paired coordination channel is posts:
 *
 *  - SERVING: `room.read` answers this room's latest posts; `room.post` writes another instance's agent's post into
 *    it, through the room service and its rules (the chatter guard, `peers_inform_only`), as an agent named
 *    `<name> @ <instance>`;
 *  - RELAYING: every post made in this room (by a person here, a session here, or a peer through `room.post`) is sent
 *    as a `room.posts` event to every connected instance, except back to the instance it came from;
 *  - RECEIVING: what other instances relay is kept in memory (the latest 200 per instance, never in this database)
 *    for the sessions here, each handed what is new to it at its step boundary (../coordination/room-swarm.ts).
 */
import * as z from 'zod';
import type { AppServices } from '../../core/module.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { roomServiceOver } from '../coordination/room-app.ts';
import type { RemoteRoomPost, SwarmRoomPeers } from '../coordination/room-swarm.ts';
import { orgRoom, type StoredPost } from '../coordination/room.ts';
import { CoordinationError } from '../coordination/types.ts';
import { SwarmCallError } from './coordination-wire.ts';
import type { SelfRecord } from './repo.ts';

export const INBOX_PER_INSTANCE = 200;
export const FIRST_SWARM_DELIVERY = 5;
const APP_ROOM = orgRoom(LOCAL_ORG_ID);

export const remotePostSchema = z
  .object({
    id: z.string().min(1).max(80),
    instanceId: z.string().min(8).max(80),
    instanceName: z.string().min(1).max(80),
    kind: z.string().min(1).max(20),
    from: z.string().min(1).max(300),
    author: z.enum(['person', 'agent', 'system']),
    text: z.string().max(4000),
    resource: z.object({ kind: z.string().max(20), name: z.string().max(300) }).nullable(),
    at: z.string().max(40),
  })
  .strict();

export const roomReadParams = z.object({ limit: z.number().int().min(1).max(50) }).strict();
export const roomPostParams = z
  .object({
    sessionId: z.string().min(1).max(100),
    agent: z.string().min(1).max(100),
    kind: z.string().min(1).max(20),
    text: z.string().min(1).max(4000),
  })
  .strict();
const relayed = z.array(remotePostSchema).max(50);

export interface RoomsBridgeOptions {
  readonly services: AppServices;
  readonly self: SelfRecord;
  /** Sends `posts` to every connected instance but `except` (the one a post came from). */
  readonly relay: (posts: readonly RemoteRoomPost[], except: (post: RemoteRoomPost) => string | null) => void;
  /** Every connected instance's channel, to read their rooms now. */
  readonly read: (limit: number) => Promise<readonly RemoteRoomPost[]>;
  /** How often this room is looked at for posts to relay (default 500 ms). */
  readonly tailMs?: number;
}

export class SwarmRoomsBridge implements SwarmRoomPeers {
  readonly #options: RoomsBridgeOptions;
  /** Posts other instances relayed, in arrival order, each with its arrival number. */
  readonly #inbox: { readonly n: number; readonly post: RemoteRoomPost }[] = [];
  readonly #seenIds = new Set<string>();
  /** Where each session got to in the inbox (its arrival number). */
  readonly #cursors = new Map<string, number>();
  /** This room's posts a peer wrote here (its id → the peer's instance), so they never go back to it. */
  readonly #origin = new Map<string, string>();
  #arrived = 0;
  #seq: number | null = null;
  #timer: NodeJS.Timeout | undefined;
  #pumping: Promise<void> | null = null;

  constructor(options: RoomsBridgeOptions) {
    this.#options = options;
  }

  #rooms() {
    return roomServiceOver(this.#options.services, this.#options.services.db);
  }

  #asRemote(post: StoredPost): RemoteRoomPost {
    return {
      id: post.id,
      instanceId: this.#options.self.instanceId,
      instanceName: this.#options.self.name,
      kind: post.kind,
      from: post.authorName,
      author: post.authorKind,
      text: post.text,
      resource: post.resource,
      at: new Date(post.at).toISOString(),
    };
  }

  /** Starts relaying what is posted here from now on (what came before is read with `room.read`). */
  async start(): Promise<void> {
    const latest = await this.#rooms().store.list(APP_ROOM.key, { limit: 1 });
    this.#seq = latest.at(-1)?.seq ?? 0;
    this.#timer = setInterval(() => {
      void this.pump();
    }, this.#options.tailMs ?? 500);
    this.#timer.unref();
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  /** Relays what was posted here since the last look (tests call it to skip the wait). */
  pump(): Promise<void> {
    this.#pumping ??= this.#pump().finally(() => {
      this.#pumping = null;
    });
    return this.#pumping;
  }

  async #pump(): Promise<void> {
    if (this.#seq === null) return;
    const fresh = await this.#rooms().store.list(APP_ROOM.key, { limit: 50, afterSeq: this.#seq });
    if (fresh.length === 0) return;
    this.#seq = fresh.at(-1)?.seq ?? this.#seq;
    this.#options.relay(
      fresh.map((post) => this.#asRemote(post)),
      (post) => this.#origin.get(post.id) ?? null,
    );
  }

  /** `room.read`: this room's latest posts, for another instance. */
  async serveRead(params: unknown): Promise<readonly RemoteRoomPost[]> {
    const { limit } = parse(roomReadParams, params);
    const reading = await this.#rooms().read(APP_ROOM, { limit });
    return reading.posts.map((post) => this.#asRemote(post));
  }

  /** `room.post`: another instance's agent posts here, under this room's rules. */
  async servePost(from: SelfRecord, params: unknown): Promise<RemoteRoomPost> {
    const input = parse(roomPostParams, params);
    try {
      const post = await this.#rooms().post(
        APP_ROOM,
        {
          kind: 'agent',
          // Its own session id there, namespaced: its chatter count is its own, never one of this app's sessions'.
          sessionId: `swarm:${from.instanceId}:${input.sessionId}`,
          name: `${input.agent} @ ${from.name}`.slice(0, 200),
          personId: LOCAL_USER_ID,
        },
        { kind: input.kind, text: input.text },
      );
      this.#origin.set(post.id, from.instanceId);
      if (this.#origin.size > 1000) this.#origin.delete(this.#origin.keys().next().value ?? '');
      return this.#asRemote(post);
    } catch (error) {
      if (error instanceof CoordinationError)
        throw new SwarmCallError(error.code === 'not_found' ? 'not_found' : 'refused', error.message);
      throw error;
    }
  }

  /** A `room.posts` event from instance `from`: kept for the sessions here (never in this database). */
  receive(from: SelfRecord, data: unknown): void {
    const posts = relayed.safeParse(data);
    if (!posts.success) return;
    for (const post of posts.data) {
      // An instance relays its own room only.
      if (post.instanceId !== from.instanceId || this.#seenIds.has(post.id)) continue;
      this.#seenIds.add(post.id);
      this.#arrived += 1;
      this.#inbox.push({ n: this.#arrived, post: { ...post, instanceName: from.name } });
    }
    const counts = new Map<string, number>();
    for (const entry of this.#inbox) counts.set(entry.post.instanceId, (counts.get(entry.post.instanceId) ?? 0) + 1);
    // The oldest go first once an instance has more than its share kept.
    for (let index = 0; index < this.#inbox.length;) {
      const entry = this.#inbox[index];
      if (entry === undefined) break;
      const count = counts.get(entry.post.instanceId) ?? 0;
      if (count > INBOX_PER_INSTANCE) {
        this.#inbox.splice(index, 1);
        this.#seenIds.delete(entry.post.id);
        counts.set(entry.post.instanceId, count - 1);
      } else index += 1;
    }
  }

  /** Everything kept from the swarm, oldest first (the swarm room view). */
  received(): readonly RemoteRoomPost[] {
    return this.#inbox.map((entry) => entry.post);
  }

  read(limit: number): Promise<readonly RemoteRoomPost[]> {
    return this.#options.read(limit);
  }

  deliver(sessionId: string): readonly RemoteRoomPost[] {
    const cursor = this.#cursors.get(sessionId);
    const fresh =
      cursor === undefined ? this.#inbox.slice(-FIRST_SWARM_DELIVERY) : this.#inbox.filter((entry) => entry.n > cursor);
    this.#cursors.set(sessionId, this.#arrived);
    if (this.#cursors.size > 2000) this.#cursors.delete(this.#cursors.keys().next().value ?? '');
    return fresh.map((entry) => entry.post);
  }
}

/** Params as the schema reads them, or `invalid` (never echoing what was sent). */
export function parse<T>(schema: z.ZodType<T>, params: unknown): T {
  const parsed = schema.safeParse(params);
  if (!parsed.success) throw new SwarmCallError('invalid', 'that call’s parameters are not valid');
  return parsed.data;
}
