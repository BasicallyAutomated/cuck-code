/**
 * Working together across the LAN swarm (L.23 part 1): coordination rooms, a work queue and engine leases that span
 * the instances this one is paired with. Each instance keeps its own data; what crosses is calls and events over a
 * paired coordination channel (./coordination-wire.ts) at `/v1/swarm/connect`, the same device-key handshake as the
 * worker link, never a shared database.
 *
 * Two kinds of channel, one per paired pair of instances and direction:
 *  - USING: this app uses another instance (a link, ./links.ts) and dials it. Over it this app's sessions read and
 *    post the other's app room, take work from its queue, and lease its engines (Claude Code, OpenCode) under ITS
 *    ceiling for this app.
 *  - SERVED: another instance uses this one (a peer, ./peers.ts). This machine answers its calls under its ceiling
 *    for it, read at every call: None gives it nothing (the channel is refused, or closed when lowered to it),
 *    Sandbox rooms, work and engines in this machine's sandbox, Direct or Full engines directly too. Lowering it below
 *    Direct ends the peer's direct engines at once, to None every one.
 *    Accept workers off closes its channel with the worker socket.
 * Either end may call the other over either kind: rooms and work go both ways (whoever took part in the pairing
 * shares the room and the queue); engines only from the user to the served machine.
 */
import type { FastifyBaseLogger } from 'fastify';
import * as z from 'zod';
import type { ExternalEngineKind, ExternalEnginePort } from '@cuckcode/agent-runtime';
import { WorkerRefused } from '../../../packages/cli/src/worker/connection.ts';
import { reconnectDelay } from '../../../packages/tool-host/src/wire/worker-hub.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import type { AppServices } from '../../core/module.ts';
import type { RemoteRoomPost } from '../coordination/room-swarm.ts';
import { setSwarmRooms } from '../coordination/room-swarm.ts';
import type { EffectiveLevel } from '../machines/rules.ts';
import {
  SwarmWorkQueue,
  WorkRefused,
  type SwarmWorkDb,
  type SwarmWorkItem,
  type WorkHolder,
} from './coordination-queue.ts';
import { parse, remotePostSchema, SwarmRoomsBridge } from './coordination-rooms.ts';
import { SwarmCallError, SwarmChannel } from './coordination-wire.ts';
import { EngineLeaseHost, engineAllowed, type EngineHostOptions } from './engines-host.ts';
import { RemoteEngines } from './engines-remote.ts';
import type { LinkHost } from './links.ts';
import type { PeerChannelHooks } from './peers.ts';
import { getPeer, listLinks, type PeerRecord, type SelfRecord, type SwarmDb } from './repo.ts';

const workItemSchema = z
  .object({
    id: z.string().min(8).max(60),
    instanceId: z.string().min(8).max(80),
    title: z.string().max(200),
    detail: z.string().max(4000),
    postedBy: z.string().max(200),
    postedFrom: z.string().max(80),
    state: z.enum(['queued', 'claimed', 'done']),
    holder: z.string().max(200).nullable(),
    holderName: z.string().max(200).nullable(),
    leaseExpiresAt: z.string().max(40).nullable(),
    claims: z.number().int().nonnegative(),
    result: z.string().max(4000).nullable(),
    createdAt: z.string().max(40),
  })
  .strict();
const itemParams = z.object({ itemId: z.string().min(8).max(60) }).strict();
const holderParams = itemParams.extend({ sessionId: z.string().min(1).max(100), name: z.string().min(1).max(200) });
const completeParams = holderParams.extend({ result: z.string().max(4000) });
const listParams = z.object({ open: z.boolean() }).strict();

/** A connected instance: who it is, which channel reaches it, and (using) the engines it lends this app. */
interface Connected {
  readonly remote: SelfRecord;
  readonly channel: SwarmChannel;
  readonly kind: 'using' | 'served';
  /** Served: the peer row's id (its ceiling is read at every call). */
  readonly peerId: string | null;
  readonly engines: RemoteEngines | null;
}

export interface SwarmCoordinationOptions {
  readonly services: AppServices;
  readonly db: SwarmDb;
  readonly workDb: SwarmWorkDb;
  readonly self: SelfRecord;
  readonly links: LinkHost;
  readonly engines: Omit<EngineHostOptions, 'log'>;
  /** How often the links are looked at for channels to open (default 2 s), and the room for posts (default 500 ms). */
  readonly linkCheckMs?: number;
  readonly tailMs?: number;
  readonly log: FastifyBaseLogger;
}

export class SwarmCoordination implements PeerChannelHooks {
  readonly #options: SwarmCoordinationOptions;
  readonly #connected = new Set<Connected>();
  readonly #dialing = new Map<string, AbortController>();
  readonly #engines: EngineLeaseHost;
  readonly queue: SwarmWorkQueue;
  readonly rooms: SwarmRoomsBridge;
  #timer: NodeJS.Timeout | undefined;
  #closed = false;

  constructor(options: SwarmCoordinationOptions) {
    this.#options = options;
    this.queue = new SwarmWorkQueue(options.workDb, options.services.now, options.self.instanceId);
    this.#engines = new EngineLeaseHost({ ...options.engines, log: options.log });
    this.rooms = new SwarmRoomsBridge({
      services: options.services,
      self: options.self,
      ...(options.tailMs === undefined ? {} : { tailMs: options.tailMs }),
      relay: (posts, originOf) => {
        for (const entry of this.#reachable()) {
          const fresh = posts.filter((post) => originOf(post) !== entry.remote.instanceId);
          if (fresh.length > 0) entry.channel.emit('room.posts', fresh);
        }
      },
      read: (limit) => this.#readRemoteRooms(limit),
    });
  }

  get self(): SelfRecord {
    return this.#options.self;
  }

  async start(): Promise<void> {
    await this.rooms.start();
    setSwarmRooms(this.#options.services, this.rooms);
    this.#timer = setInterval(() => {
      void this.syncLinks();
    }, this.#options.linkCheckMs ?? 2_000);
    this.#timer.unref();
    await this.syncLinks();
  }

  async close(): Promise<void> {
    this.#closed = true;
    clearInterval(this.#timer);
    setSwarmRooms(this.#options.services, null);
    this.rooms.stop();
    for (const stop of this.#dialing.values()) stop.abort();
    this.#dialing.clear();
    for (const entry of [...this.#connected]) entry.channel.close();
    await this.#engines.close();
  }

  /** The instances connected now (one entry per instance; the using channel first). */
  #reachable(): readonly Connected[] {
    const byInstance = new Map<string, Connected>();
    for (const entry of this.#connected) {
      const known = byInstance.get(entry.remote.instanceId);
      if (known === undefined || (known.kind === 'served' && entry.kind === 'using'))
        byInstance.set(entry.remote.instanceId, entry);
    }
    return [...byInstance.values()];
  }

  /** The instances this app can work with now. */
  connected(): readonly { readonly instanceId: string; readonly name: string; readonly lendsEngines: boolean }[] {
    return this.#reachable().map((entry) => ({
      instanceId: entry.remote.instanceId,
      name: entry.remote.name,
      lendsEngines: [...this.#connected].some(
        (other) => other.kind === 'using' && other.remote.instanceId === entry.remote.instanceId,
      ),
    }));
  }

  #channelTo(instanceId: string): Connected {
    const entry = this.#reachable().find((candidate) => candidate.remote.instanceId === instanceId);
    if (entry === undefined) throw new SwarmCallError('unavailable', 'that instance is not connected now');
    return entry;
  }

  // ── the channels ──────────────────────────────────────────────────────────────────────────────────────

  /** A peer's coordination socket (./peers.ts, after the prelude): this machine serves it under its ceiling. */
  attach(peer: PeerRecord, hello: { readonly instanceId: string; readonly name: string }, socket: WorkerSocket): void {
    this.#open({ instanceId: hello.instanceId, name: hello.name }, socket, 'served', peer.id);
  }

  ceilingChanged(peerId: string, ceiling: EffectiveLevel): void {
    const served = [...this.#connected].filter((entry) => entry.peerId === peerId);
    // Down to Sandbox ends the engines running directly (a sandboxed one stays); down to None, every one.
    if (!engineAllowed(ceiling))
      void this.#engines.lowered(
        peerId,
        ceiling,
        served[0]?.channel ?? null,
        `This machine now lets you use it up to ${ceiling}; an engine running directly needs Direct.`,
      );
    if (ceiling === 'none') for (const entry of served) entry.channel.close();
  }

  #open(remote: SelfRecord, socket: WorkerSocket, kind: Connected['kind'], peerId: string | null): Connected {
    const channel = new SwarmChannel(socket);
    const entry: Connected = {
      remote,
      channel,
      kind,
      peerId,
      engines: kind === 'using' ? new RemoteEngines(channel) : null,
    };
    this.#connected.add(entry);
    channel.serve((method, params) => this.#serve(entry, method, params));
    channel.onEvent((event, data) => {
      if (event === 'room.posts') this.rooms.receive(remote, data);
    });
    channel.onClose(() => {
      this.#connected.delete(entry);
      if (peerId !== null) void this.#engines.end(peerId, null, 'the connection closed');
    });
    return entry;
  }

  /** Opens a using channel to every linked instance without one, and stops dialing removed links. */
  async syncLinks(): Promise<void> {
    if (this.#closed) return;
    const links = await listLinks(this.#options.db);
    const ids = new Set(links.map((link) => link.instance_id));
    for (const [instanceId, stop] of this.#dialing)
      if (!ids.has(instanceId)) {
        stop.abort();
        this.#dialing.delete(instanceId);
      }
    for (const link of links)
      if (!this.#dialing.has(link.instance_id)) {
        const stop = new AbortController();
        this.#dialing.set(link.instance_id, stop);
        void this.#dialLoop(link.instance_id, stop.signal).finally(() => {
          if (this.#dialing.get(link.instance_id)?.signal === stop.signal) this.#dialing.delete(link.instance_id);
        });
      }
  }

  async #dialLoop(instanceId: string, signal: AbortSignal): Promise<void> {
    let attempt = 0;
    while (!signal.aborted && !this.#closed) {
      try {
        const dialled = await this.#options.links.dialChannel(instanceId);
        if (dialled === null) return;
        attempt = 0;
        const entry = this.#open(
          { instanceId: dialled.link.instance_id, name: dialled.welcome.name },
          dialled.socket,
          'using',
          null,
        );
        dialled.release();
        const stop = (): void => {
          entry.channel.close();
        };
        signal.addEventListener('abort', stop, { once: true });
        await new Promise<void>((resolve) => {
          entry.channel.onClose(resolve);
        });
        signal.removeEventListener('abort', stop);
      } catch (error) {
        // Removed there, or a key it no longer accepts: the worker link reports it and stops; so does this.
        if (error instanceof WorkerRefused && ['revoked', 'unknown_machine', 'bad_signature'].includes(error.reason))
          return;
      }
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the abort lands during the await; TypeScript keeps the loop's narrowing
      if (signal.aborted) return;
      const delayMs = reconnectDelay(attempt, Math.random());
      attempt += 1;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delayMs);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
    }
  }

  // ── serving the other end ─────────────────────────────────────────────────────────────────────────────

  /** What this machine lets the peer behind a served channel do now (None: nothing; the channel closes). */
  async #ceilingOf(entry: Connected): Promise<{ readonly peerId: string; readonly ceiling: EffectiveLevel } | null> {
    if (entry.peerId === null) return null;
    const peer = await getPeer(this.#options.db, entry.peerId);
    if (peer?.removedAt !== null || peer.ceiling === 'none') {
      entry.channel.close();
      throw new SwarmCallError('refused', 'This machine no longer lets you use it.');
    }
    return { peerId: peer.id, ceiling: peer.ceiling };
  }

  async #serve(entry: Connected, method: string, params: unknown): Promise<unknown> {
    const served = await this.#ceilingOf(entry);
    if (method === 'room.read') return this.rooms.serveRead(params);
    if (method === 'room.post') return this.rooms.servePost(entry.remote, params);
    if (method.startsWith('work.')) return this.#serveWork(entry.remote, method, params);
    if (method.startsWith('engine.')) {
      // Engines are lent by the machine being used, under its ceiling: never over a channel this app dialled.
      if (served === null) throw new SwarmCallError('refused', 'This app lends no engines to an instance it uses.');
      return this.#engines.serve({ ...served, name: entry.remote.name }, entry.channel, method, params);
    }
    throw new SwarmCallError('not_found', 'nothing answers that here');
  }

  async #serveWork(remote: SelfRecord, method: string, params: unknown): Promise<unknown> {
    const holder = (input: { sessionId: string; name: string }): WorkHolder => ({
      instanceId: remote.instanceId,
      sessionId: input.sessionId,
      name: `${input.name} @ ${remote.name}`,
    });
    try {
      if (method === 'work.list') return await this.queue.list({ open: parse(listParams, params).open });
      if (method === 'work.claim') {
        const input = parse(holderParams, params);
        return await this.queue.claim(input.itemId, holder(input));
      }
      if (method === 'work.renew') {
        const input = parse(holderParams, params);
        return await this.queue.renew(input.itemId, holder(input));
      }
      if (method === 'work.complete') {
        const input = parse(completeParams, params);
        return await this.queue.complete(input.itemId, holder(input), input.result);
      }
      if (method === 'work.release') {
        const input = parse(holderParams, params);
        return await this.queue.release(input.itemId, holder(input));
      }
    } catch (error) {
      if (error instanceof WorkRefused)
        throw new SwarmCallError(error.code === 'invalid' ? 'invalid' : error.code, error.message);
      throw error;
    }
    throw new SwarmCallError('not_found', 'nothing answers that here');
  }

  // ── this app's side ──────────────────────────────────────────────────────────────────────────────────

  async #readRemoteRooms(limit: number): Promise<readonly RemoteRoomPost[]> {
    const posts: RemoteRoomPost[] = [];
    await Promise.all(
      this.#reachable().map(async (entry) => {
        try {
          const answer = z
            .array(remotePostSchema)
            .max(50)
            .safeParse(await entry.channel.call('room.read', { limit }));
          if (!answer.success) return;
          for (const post of answer.data)
            if (post.instanceId === entry.remote.instanceId) posts.push({ ...post, instanceName: entry.remote.name });
        } catch (error) {
          this.#options.log.warn({ err: error, instance: entry.remote.name }, 'swarm: a room could not be read');
        }
      }),
    );
    return posts.sort((a, b) => a.at.localeCompare(b.at));
  }

  /** Posts in another instance's app room, as one of this app's sessions. */
  async postToRoom(
    instanceId: string,
    from: { readonly sessionId: string; readonly agent: string },
    input: { readonly kind: string; readonly text: string },
  ): Promise<RemoteRoomPost> {
    const entry = this.#channelTo(instanceId);
    const answer = remotePostSchema.safeParse(
      await entry.channel.call('room.post', { sessionId: from.sessionId, agent: from.agent, ...input }),
    );
    if (!answer.success) throw new SwarmCallError('unavailable', 'the other instance answered something else');
    return { ...answer.data, instanceName: entry.remote.name };
  }

  /** Work in this app's queue and every connected instance's (newest first within each). */
  async listWork(options: { readonly open: boolean }): Promise<readonly SwarmWorkItem[]> {
    const own = await this.queue.list(options);
    const remote = await Promise.all(
      this.#reachable().map(async (entry) => {
        try {
          const answer = z.array(workItemSchema).safeParse(await entry.channel.call('work.list', options));
          return answer.success ? answer.data.filter((item) => item.instanceId === entry.remote.instanceId) : [];
        } catch {
          return [];
        }
      }),
    );
    return [...own, ...remote.flat()];
  }

  /** Posts work to this app's queue, for any session in the swarm. */
  postWork(input: {
    readonly title: string;
    readonly detail?: string;
    readonly postedBy: string;
  }): Promise<SwarmWorkItem> {
    return this.queue.post({ ...input, postedFrom: this.#options.self.instanceId });
  }

  async #workCall(
    instanceId: string,
    method: 'work.claim' | 'work.renew' | 'work.complete' | 'work.release',
    params: Record<string, unknown>,
    local: (holder: WorkHolder) => Promise<SwarmWorkItem>,
    session: { readonly sessionId: string; readonly name: string },
  ): Promise<SwarmWorkItem> {
    if (instanceId === this.#options.self.instanceId) {
      try {
        return await local({ instanceId, sessionId: session.sessionId, name: session.name });
      } catch (error) {
        if (error instanceof WorkRefused) throw new SwarmCallError(error.code, error.message);
        throw error;
      }
    }
    const entry = this.#channelTo(instanceId);
    const answer = workItemSchema.safeParse(
      await entry.channel.call(method, { ...params, sessionId: session.sessionId, name: session.name }),
    );
    if (!answer.success) throw new SwarmCallError('unavailable', 'the other instance answered something else');
    return answer.data;
  }

  /** One of this app's sessions takes an item from the queue of `instanceId` (this app's own, or a peer's). */
  claimWork(
    instanceId: string,
    itemId: string,
    session: { readonly sessionId: string; readonly name: string },
  ): Promise<SwarmWorkItem> {
    return this.#workCall(instanceId, 'work.claim', { itemId }, (h) => this.queue.claim(itemId, h), session);
  }

  renewWork(instanceId: string, itemId: string, session: { readonly sessionId: string; readonly name: string }) {
    return this.#workCall(instanceId, 'work.renew', { itemId }, (h) => this.queue.renew(itemId, h), session);
  }

  completeWork(
    instanceId: string,
    itemId: string,
    session: { readonly sessionId: string; readonly name: string },
    result: string,
  ): Promise<SwarmWorkItem> {
    return this.#workCall(
      instanceId,
      'work.complete',
      { itemId, result },
      (h) => this.queue.complete(itemId, h, result),
      session,
    );
  }

  releaseWork(instanceId: string, itemId: string, session: { readonly sessionId: string; readonly name: string }) {
    return this.#workCall(instanceId, 'work.release', { itemId }, (h) => this.queue.release(itemId, h), session);
  }

  /**
   * The folders `instanceId` would run an engine in for this app now (its project roots and the folders directly in
   * them), asked of it at once: it answers only while its ceiling for this app is Direct or Full.
   */
  engineFolders(instanceId: string, timeoutMs?: number): Promise<readonly string[]> {
    const entry = [...this.#connected].find(
      (candidate) => candidate.kind === 'using' && candidate.remote.instanceId === instanceId,
    );
    const engines = entry?.engines ?? null;
    if (engines === null)
      return Promise.reject(new SwarmCallError('unavailable', 'this app does not use that instance now'));
    return engines.folders(timeoutMs);
  }

  /** An engine of `instanceId` for this app's sessions (it must be an instance this app uses). */
  enginePort(instanceId: string, engine: ExternalEngineKind): ExternalEnginePort {
    const entry = [...this.#connected].find(
      (candidate) => candidate.kind === 'using' && candidate.remote.instanceId === instanceId,
    );
    const engines = entry?.engines ?? null;
    if (engines === null) throw new SwarmCallError('unavailable', 'this app does not use that instance now');
    return engines.port(engine);
  }
}
