/**
 * The realtime hub: one per server process. It owns the WebSocket connections of `GET /v1/realtime` (protocol in
 * src/api/contract/realtime.ts, docs/api-contract.md › Realtime).
 *
 * A connection:
 *  1. upgrades (rate-limited per client IP: REALTIME_CONNECTS_PER_MINUTE), then must say `hello` within 10 s;
 *  2. `hello` authenticates its token (refused: close 4401, the client refreshes and reconnects), registers the
 *     connection (presence: the first one of a user announces them `online` to their organisation), then replays
 *     what the user missed after the cursor, or answers `resync` when the cursor is unknown, pruned or too far
 *     behind, and `ready`;
 *  3. `ping` → `pong`. The token is checked again every minute (REAUTH_MS: on a `ping` that is due, and by the
 *     heartbeat's sweep for a connection that never pings) and at once when its user's access changes (the
 *     `accessChanged` hook: sign-out, a revoked session, a password reset, a switched organisation). A revoked
 *     session or an expired token closes 4401; a switched organisation moves the connection to it;
 *  4. `action`s: `typing` (to the conversation's members: the `resolveAudience` hook), `viewing` (answered with
 *     `viewers` to everyone on the resource), anything else to the modules' `realtimeAction` hooks;
 *  5. closing removes it (and its viewing); the user's last one announces them `offline`.
 *
 * One engine process (docs/architecture/local-mode.md): the hub takes the channel's messages from its own process
 * (./service.ts `registerLocalBus`), each after the transaction that posted it has let go of the one connection. A
 * stored event has its seq (the cursor) at insert. Who may connect is the local guard's rule
 * (server/features/auth/local.ts): a loopback Host and the launch token, given in `hello` (the desktop app's page,
 * which cannot set headers on a WebSocket) or on the upgrade (`Authorization: Bearer`, which the LAN page's gateway
 * adds for a phone it let in: server/core/lan/gateway.ts). The principal is the person the request is, in the
 * organisation the device chose: `x-cuck-account` on the upgrade, or `?account=<orgId>` in its URL (a browser's
 * WebSocket cannot set headers; `upgradeHeaders`). Stale connection rows are pruned by the `realtime.prune` job.
 *
 * Limits: REALTIME_MAX_FRAME_BYTES per frame, REALTIME_ACTIONS_PER_SECOND per connection (a flood closes it with
 * 1008), REALTIME_MAX_CONNECTIONS_PER_USER, and a slow reader whose send buffer passes 4 MB is closed with 1013 (it
 * reconnects and replays).
 */
import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { hostname } from 'node:os';
import type { Duplex } from 'node:stream';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  ENDPOINTS,
  type Person,
  type RealtimeEvent,
  type RealtimeServerFrame,
} from '../../../src/api/contract/index.ts';
import {
  realtimeClientFrameSchema,
  typingActionSchema,
  viewingActionSchema,
} from '../../../src/api/worker/http/realtime.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { Kysely } from 'kysely';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { RealtimeAction } from '../../core/events.ts';
import { consume } from '../../core/http/rate-limit.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { ACCOUNT_HEADER, clientKeyOf } from '../../core/http/client-ip.ts';
import { localRequestAllowed, requestPrincipal } from '../auth/local.ts';
import {
  eventsAfter,
  headSeq,
  prunedThrough,
  realtimeDb,
  replayFor,
  type RealtimeDb,
  type StoredEvent,
} from './repo.ts';
import {
  announceIfOffline,
  decodeCursor,
  encodeCursor,
  inAudience,
  notifyChannel,
  publish,
  registerLocalBus,
  type AudienceRow,
  type ChannelMessage,
} from './service.ts';
import { detached } from '../../core/db/connection-guard.ts';
import { afterWrites } from '../../core/db/sqlite.ts';

/** Close codes (RFC 6455 and the contract's 4401). */
export const CLOSE = {
  goingAway: 1001,
  policy: 1008,
  overloaded: 1013,
  unauthorized: 4401,
} as const;

const HELLO_TIMEOUT_MS = 10_000;
const REAUTH_MS = 60_000;
/** More missed events than this: `resync` instead of a replay. */
export const REPLAY_LIMIT = 500;
const SEND_BUFFER_MAX = 4 * 1024 * 1024;
/** How often a hub refreshes its connections' `seen_at` (and schedules pruning). */
const HEARTBEAT_MS = 30_000;
/** A connection row this old was left by a process that died. */
export const STALE_MS = 3 * HEARTBEAT_MS;

interface Connection {
  readonly id: string;
  readonly socket: WebSocket;
  readonly ip: string;
  readonly headers: IncomingMessage['headers'];
  token: string;
  principal: Principal;
  /** The highest stored seq sent: every frame's cursor. */
  cursor: bigint;
  /** Live events held while the hello's replay runs (null once live). */
  replay: { pending: StoredEvent[] } | null;
  readonly viewing: Set<string>;
  /** When the token was last checked (services.now(), ms). */
  authAt: number;
  /** Runs `task` on this socket's frame chain (after the frames before it; never beside one). */
  readonly run: (task: () => Promise<void>) => Promise<void>;
}

const orgOf = (connection: Connection): string | null => connection.principal.org?.id ?? null;

export class RealtimeHub {
  readonly instanceId = `${hostname()}:${String(process.pid)}:${randomUUID().slice(0, 8)}`;
  readonly #services: AppServices;
  readonly #log: FastifyBaseLogger;
  readonly #db: RealtimeDb;
  readonly #wss: WebSocketServer;
  readonly #connections = new Set<Connection>();
  readonly #byUser = new Map<string, Set<Connection>>();
  readonly #byOrg = new Map<string, Set<Connection>>();
  #listening = false;
  #stopped = false;
  #heartbeat: NodeJS.Timeout | undefined;
  /** The highest stored seq announced (`s`). */
  #announced = 0n;
  /** The highest stored seq fetched and delivered: the next fetch reads after it (seqs follow commit order). */
  #delivered = 0n;
  #fetching: Promise<void> = Promise.resolve();
  #fetchQueued = false;
  /** The channel's messages, one after another, each after its poster's transaction let go. */
  #posted: Promise<void> = Promise.resolve();

  constructor(services: AppServices) {
    this.#services = services;
    this.#log = services.log.child({ component: 'realtime' });
    this.#db = realtimeDb(services.db);
    this.#wss = new WebSocketServer({ noServer: true, maxPayload: services.config.REALTIME_MAX_FRAME_BYTES });
  }

  /** Connections open on this process. */
  get size(): number {
    return this.#connections.size;
  }

  /**
   * Cuts every connection of this process at once, the way a network failure does (no close frame: the clients see
   * 1006 and reconnect). For resume proofs only (the A1.13 walk's terminal leg, through walk-server.ts's SIGUSR2).
   */
  dropAll(): number {
    const connections = [...this.#connections];
    for (const connection of connections) connection.socket.terminate();
    return connections.length;
  }

  /** Wires the upgrade on `app.server` and the lifecycle (start on ready, close sockets before the server). */
  attach(app: FastifyInstance): void {
    const path = ENDPOINTS.realtime.path;
    app.server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      const pathname = (request.url ?? '').split('?')[0];
      if (pathname !== path) {
        // Another module may own this path; with no other listener nobody will answer it.
        if (app.server.listenerCount('upgrade') === 1) socket.destroy();
        return;
      }
      void this.#upgrade(request, socket, head, app);
    });
    app.addHook('onReady', async () => this.start());
    app.addHook('preClose', async () => this.stop());
  }

  async start(): Promise<void> {
    this.#stopped = false;
    this.#delivered = await headSeq(this.#db);
    this.#announced = this.#delivered;
    this.#listen();
    this.#heartbeat = setInterval(() => void this.#beat(), HEARTBEAT_MS);
    this.#heartbeat.unref();
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    clearInterval(this.#heartbeat);
    registerLocalBus(this.#services, null);
    await this.#posted;
    for (const connection of [...this.#connections]) connection.socket.close(CLOSE.goingAway, 'server shutting down');
    await this.#db.deleteFrom('realtime_connections').where('instance_id', '=', this.instanceId).execute();
    this.#listening = false;
    this.#wss.close();
  }

  // ── the channel ───────────────────────────────────────────────────────────────────────────────────────

  /** Takes the channel's messages from this process (./service.ts `registerLocalBus`). */
  #listen(): void {
    registerLocalBus(this.#services, (message) => {
      this.#post(message);
    });
    this.#listening = true;
  }

  /**
   * A message posted now is handled once the SQLite writer is free again, so after the transaction that posted it
   * (committed or rolled back): the barrier waits behind it (reads would not: they run on the readers). In order, one
   * at a time.
   */
  #post(message: ChannelMessage): void {
    // Posted from inside that transaction, never awaited by it: off its chain, so the barrier waits its turn behind
    // it (../../core/db/connection-guard.ts › detached).
    const barrier = detached(() =>
      afterWrites(this.#services.db as unknown as Kysely<unknown>).then(
        () => undefined,
        () => undefined,
      ),
    );
    this.#posted = this.#posted
      .then(() => barrier)
      .then(() => {
        this.#handle(message);
      });
  }

  #handle(message: ChannelMessage): void {
    switch (message.t) {
      case 'p':
        // The event already has its seq and has committed (or is gone): fetch.
        this.#enqueueFetch();
        return;
      case 's': {
        const seq = decodeCursor(message.seq);
        if (seq === null) return;
        if (seq > this.#announced) this.#announced = seq;
        this.#enqueueFetch();
        return;
      }
      case 'e':
        this.#sendEphemeral(message.a, message.e);
        return;
      case 'a':
        // These users' access changed: check their connections' tokens now.
        for (const userId of message.users)
          for (const connection of this.#byUser.get(userId) ?? [])
            void connection.run(async () => {
              await this.#reauthenticate(connection);
            });
        return;
      case 'v':
        void this.#sendViewers(message.org, message.resource).catch((error: unknown) => {
          this.#log.warn({ err: error }, 'realtime: viewers failed');
        });
        return;
    }
  }

  /** Fetches every numbered event after the last delivered one, in order, in batches (one fetch at a time). */
  #enqueueFetch(): void {
    if (this.#fetchQueued) return;
    this.#fetchQueued = true;
    this.#fetching = this.#fetching.then(async () => {
      this.#fetchQueued = false;
      // Nobody here to send to: skip ahead to the committed head (a connection's hello replays what it missed).
      if (this.#connections.size === 0) {
        const head = await headSeq(this.#db).catch(() => this.#delivered);
        if (head > this.#delivered) this.#delivered = head;
        return;
      }
      try {
        for (;;) {
          const batch = await eventsAfter(this.#db, this.#delivered, 500);
          for (const stored of batch) {
            this.#deliver(stored);
            this.#delivered = stored.seq;
          }
          if (batch.length < 500) break;
        }
      } catch (error) {
        this.#log.warn({ err: error }, 'realtime: could not fetch events');
      }
    });
  }

  // ── sending ───────────────────────────────────────────────────────────────────────────────────────────

  #targets(audience: AudienceRow): Iterable<Connection> {
    if (audience.users !== null) {
      const found: Connection[] = [];
      for (const userId of audience.users)
        for (const connection of this.#byUser.get(userId) ?? []) found.push(connection);
      return found;
    }
    return audience.org === null ? [] : (this.#byOrg.get(audience.org) ?? []);
  }

  #deliver(stored: StoredEvent): void {
    const audience: AudienceRow = { org: stored.orgId, users: stored.userIds, except: stored.except };
    for (const connection of this.#targets(audience)) {
      if (!inAudience(audience, connection.principal.userId, orgOf(connection))) continue;
      if (connection.replay !== null) {
        connection.replay.pending.push(stored);
        continue;
      }
      this.#sendStored(connection, stored);
    }
  }

  #sendStored(connection: Connection, stored: StoredEvent): void {
    // Seqs follow commit order and arrive in order: one at or below the cursor was replayed or is the client's.
    if (stored.seq <= connection.cursor) return;
    connection.cursor = stored.seq;
    this.#send(connection, { kind: 'event', cursor: encodeCursor(connection.cursor), event: stored.event });
  }

  #sendEphemeral(audience: AudienceRow, event: RealtimeEvent): void {
    for (const connection of this.#targets(audience)) {
      if (!inAudience(audience, connection.principal.userId, orgOf(connection))) continue;
      if (connection.replay !== null) continue;
      this.#sendEvent(connection, event);
    }
  }

  #sendEvent(connection: Connection, event: RealtimeEvent): void {
    this.#send(connection, { kind: 'event', cursor: encodeCursor(connection.cursor), event });
  }

  #send(connection: Connection, frame: RealtimeServerFrame): void {
    const { socket } = connection;
    if (socket.readyState !== socket.OPEN) return;
    if (socket.bufferedAmount > SEND_BUFFER_MAX) {
      socket.close(CLOSE.overloaded, 'too slow');
      return;
    }
    socket.send(JSON.stringify(frame));
  }

  // ── connections ───────────────────────────────────────────────────────────────────────────────────────

  async #upgrade(request: IncomingMessage, socket: Duplex, head: Buffer, app: FastifyInstance): Promise<void> {
    const ip = clientIp(request, this.#services.config.TRUST_PROXY);
    const limit = this.#services.config.REALTIME_CONNECTS_PER_MINUTE;
    try {
      await consume(
        this.#services.db,
        { bucket: 'realtime.connect', limit, windowSeconds: 60 },
        ip,
        this.#services.now(),
      );
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 503;
      const retry = error instanceof HttpError ? (error.headers['retry-after'] ?? '') : '';
      socket.end(
        `HTTP/1.1 ${String(status)} ${status === 429 ? 'Too Many Requests' : 'Service Unavailable'}\r\n` +
          (retry === '' ? '' : `Retry-After: ${retry}\r\n`) +
          'Connection: close\r\nContent-Length: 0\r\n\r\n',
      );
      if (!(error instanceof HttpError)) app.log.warn({ err: error }, 'realtime: the connect limit is unavailable');
      return;
    }
    if (this.#stopped || !this.#listening) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    this.#wss.handleUpgrade(request, socket, head, (ws) => {
      this.#accept(ws, request, ip);
    });
  }

  #accept(socket: WebSocket, request: IncomingMessage, ip: string): void {
    let connection: Connection | null = null;
    let helloSeen = false;
    const timeout = setTimeout(() => {
      if (!helloSeen) socket.close(CLOSE.policy, 'no hello');
    }, HELLO_TIMEOUT_MS);
    timeout.unref();
    let tokens = this.#services.config.REALTIME_ACTIONS_PER_SECOND * 2;
    let tokensAt = Date.now();
    // Frames are handled one at a time, in order (and the hub's re-checks of the token between them).
    let chain: Promise<void> = Promise.resolve();
    const run = (task: () => Promise<void>): Promise<void> => {
      chain = chain.then(task).catch((error: unknown) => {
        this.#log.warn({ err: error }, 'realtime: a frame failed');
      });
      return chain;
    };

    socket.on('message', (data: RawData, isBinary: boolean) => {
      // Flood control (before parsing): a token bucket per connection.
      const rate = this.#services.config.REALTIME_ACTIONS_PER_SECOND;
      const now = Date.now();
      tokens = Math.min(rate * 2, tokens + ((now - tokensAt) / 1000) * rate);
      tokensAt = now;
      tokens -= 1;
      if (tokens < -rate) {
        socket.close(CLOSE.policy, 'too many frames');
        return;
      }
      if (tokens < 0 || isBinary) return;
      void run(async () => {
        const frame = parseClientFrame(data);
        if (frame === null) return;
        if (frame.kind === 'hello') {
          if (helloSeen) return;
          helloSeen = true;
          clearTimeout(timeout);
          connection = await this.#hello(socket, request, ip, frame.token, frame.cursor, run);
          return;
        }
        if (connection === null) return;
        if (frame.kind === 'ping') {
          await this.#ping(connection);
          return;
        }
        await this.#action(connection, frame.action as RealtimeAction);
      });
    });
    socket.on('close', () => {
      clearTimeout(timeout);
      void run(async () => {
        // While the hub stops, stop() has already removed this instance's connection rows (and their viewers with
        // them) and the database closes next: only forget it here (2026-11-25: the delete ran after the close).
        if (connection !== null && this.#stopped) this.#unregister(connection);
        else if (connection !== null) await this.#closed(connection);
      });
    });
    socket.on('error', (error) => {
      this.#log.debug({ err: error }, 'realtime: socket error');
    });
  }

  async #hello(
    socket: WebSocket,
    request: IncomingMessage,
    ip: string,
    token: string | null,
    cursor: string | null,
    run: Connection['run'],
  ): Promise<Connection | null> {
    const headers = upgradeHeaders(request.url, request.headers);
    const principal = await this.#authenticate(token, ip, headers);
    if (principal === null) {
      socket.close(CLOSE.unauthorized, 'unauthorized');
      return null;
    }
    const open = await this.#db
      .selectFrom('realtime_connections')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('user_id', '=', principal.userId)
      .where('seen_at', '>=', new Date(Date.now() - STALE_MS))
      .executeTakeFirstOrThrow();
    if (open.count >= this.#services.config.REALTIME_MAX_CONNECTIONS_PER_USER) {
      socket.close(CLOSE.policy, 'too many connections');
      return null;
    }
    if (socket.readyState !== socket.OPEN) return null;

    const connection: Connection = {
      id: randomUUID(),
      socket,
      ip,
      headers,
      token: token ?? '',
      principal,
      cursor: 0n,
      replay: { pending: [] },
      viewing: new Set(),
      authAt: this.#services.now().getTime(),
      run,
    };
    // Registered first, so live events arriving during the replay are held, not lost.
    this.#register(connection);
    const orgId = orgOf(connection);
    const wasOnline = await this.#db
      .selectFrom('realtime_connections')
      .select('id')
      .where('user_id', '=', principal.userId)
      .limit(1)
      .executeTakeFirst();
    await this.#db
      .insertInto('realtime_connections')
      .values({ id: connection.id, user_id: principal.userId, org_id: orgId, instance_id: this.instanceId })
      .execute();
    if (wasOnline === undefined && orgId !== null) {
      await notifyChannel(
        this.#services.db,
        {
          t: 'e',
          a: { org: orgId, users: null, except: principal.userId },
          e: { type: 'presence', personId: principal.userId, presence: 'online' },
        },
        this.#services,
      );
    }

    const head = await headSeq(this.#db);
    const from = cursor === null ? null : decodeCursor(cursor);
    let replay: StoredEvent[] | null = null;
    if (from !== null && from <= head && from >= (await prunedThrough(this.#db))) {
      const found = await replayFor(this.#db, { userId: principal.userId, orgId }, from, REPLAY_LIMIT + 1);
      if (found.length <= REPLAY_LIMIT) replay = found;
    }
    if (cursor !== null && replay === null) {
      connection.cursor = head;
      this.#send(connection, { kind: 'resync', cursor: encodeCursor(head) });
    } else {
      connection.cursor = from ?? head;
    }
    // The client has (or, after a resync, refetches) everything up to here.
    const base = connection.cursor;
    this.#send(connection, { kind: 'ready', cursor: encodeCursor(base) });
    const sent = new Set<bigint>();
    for (const stored of replay ?? []) {
      sent.add(stored.seq);
      this.#sendStored(connection, stored);
    }
    // Go live: what arrived meanwhile, minus what the replay sent and what the client has.
    const held = connection.replay?.pending ?? [];
    connection.replay = null;
    for (const stored of held.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0))) {
      if (stored.seq <= base || sent.has(stored.seq)) continue;
      this.#sendStored(connection, stored);
    }
    return connection;
  }

  /**
   * Who a `hello` (and each re-check) is: the local guard's rule (a loopback Host, and the launch token in the hello or
   * on the upgrade), and then the one person.
   */
  async #authenticate(
    token: string | null,
    _ip: string,
    headers: IncomingMessage['headers'],
  ): Promise<Principal | null> {
    const launchToken = this.#services.config.LOCAL_TOKEN;
    const allowed =
      localRequestAllowed(headers, launchToken) ||
      (token !== null &&
        token !== '' &&
        localRequestAllowed({ host: headers.host, authorization: `Bearer ${token}` }, launchToken));
    // The same person as an HTTP request with these headers (the LAN page forwards the upgrade with its person).
    return allowed ? requestPrincipal(this.#services.db, this.#services.now(), headers) : null;
  }

  async #ping(connection: Connection): Promise<void> {
    if (this.#due(connection) && !(await this.#reauthenticate(connection))) return;
    this.#send(connection, { kind: 'pong' });
  }

  #due(connection: Connection): boolean {
    return this.#services.now().getTime() - connection.authAt >= REAUTH_MS;
  }

  /**
   * Checks the connection's token again (on its frame chain): refused (signed out, revoked, expired) closes it with
   * 4401; a switched organisation moves it. False when it is closed.
   */
  async #reauthenticate(connection: Connection): Promise<boolean> {
    const { socket } = connection;
    // A function, not a narrowed field: the socket may close while the check awaits.
    const isOpen = () => socket.readyState === socket.OPEN && this.#connections.has(connection);
    if (!isOpen()) return false;
    const principal = await this.#authenticate(connection.token, connection.ip, connection.headers);
    connection.authAt = this.#services.now().getTime();
    if (principal?.userId !== connection.principal.userId) {
      socket.close(CLOSE.unauthorized, 'unauthorized');
      return false;
    }
    if (!isOpen()) return false;
    if (orgOf(connection) !== (principal.org?.id ?? null)) await this.#moveOrg(connection, principal);
    else connection.principal = principal;
    return true;
  }

  /**
   * Checks again every connection whose token is due (REAUTH_MS), pinging or not: an expired or revoked one closes
   * even when no `accessChanged` reached this process. The heartbeat runs it; tests call it after moving the clock.
   */
  async sweepAuth(): Promise<void> {
    const due = [...this.#connections].filter((connection) => this.#due(connection));
    await Promise.all(
      due.map((connection) =>
        connection.run(async () => {
          if (this.#due(connection)) await this.#reauthenticate(connection);
        }),
      ),
    );
  }

  /** The session switched organisation: the connection follows (its viewing ends, the old org stops reaching it). */
  async #moveOrg(connection: Connection, principal: Principal): Promise<void> {
    await this.#stopViewingAll(connection);
    this.#unregister(connection);
    connection.principal = principal;
    this.#register(connection);
    await this.#db
      .updateTable('realtime_connections')
      .set({ org_id: orgOf(connection) })
      .where('id', '=', connection.id)
      .execute();
  }

  async #action(connection: Connection, action: RealtimeAction): Promise<void> {
    const { principal } = connection;
    const tenant = <R>(fn: (db: RealtimeDb) => Promise<R>) =>
      withTenant(this.#services.db, { userId: principal.userId, orgId: orgOf(connection) }, (trx) =>
        fn(realtimeDb(trx)),
      );
    if (action.type === 'typing') {
      const parsed = typingActionSchema.safeParse(action);
      if (!parsed.success) return;
      const { conversationId, typing } = parsed.data;
      const audience = await tenant((db) => this.#services.hooks.resolveAudience(db, `conversation:${conversationId}`));
      // Unknown kind (no chat module) or not a member: nobody to tell.
      if (!audience?.includes(principal.userId)) return;
      await publish(
        this.#services.db,
        { users: audience, except: principal.userId },
        { type: 'typing', conversationId, personId: principal.userId, typing },
        { ephemeral: true },
        this.#services,
      );
      return;
    }
    if (action.type === 'viewing') {
      const parsed = viewingActionSchema.safeParse(action);
      if (!parsed.success) return;
      const { resource, viewing } = parsed.data;
      if (viewing) {
        const audience = await tenant((db) => this.#services.hooks.resolveAudience(db, resource));
        // A kind no module resolves is visible to the organisation; a known one only to its audience.
        if (audience !== null && !audience.includes(principal.userId)) return;
        if (audience === null && orgOf(connection) === null) return;
        connection.viewing.add(resource);
        await this.#db
          .insertInto('realtime_viewers')
          .values({ connection_id: connection.id, resource, org_id: orgOf(connection), user_id: principal.userId })
          .onConflict((oc) => oc.doNothing())
          .execute();
      } else {
        if (!connection.viewing.delete(resource)) return;
        await this.#db
          .deleteFrom('realtime_viewers')
          .where('connection_id', '=', connection.id)
          .where('resource', '=', resource)
          .execute();
      }
      await notifyChannel(this.#services.db, { t: 'v', org: orgOf(connection), resource }, this.#services);
      return;
    }
    const handled = await this.#services.hooks.realtimeAction(action, {
      principal,
      services: this.#services,
      connectionId: connection.id,
      tenant: (fn) =>
        withTenant(this.#services.db, { userId: principal.userId, orgId: orgOf(connection) }, (trx) => fn(trx)),
      reply: (event) => {
        this.#sendEvent(connection, event);
      },
    });
    if (!handled) this.#log.debug({ type: action.type }, 'realtime: an action no module handles was dropped');
  }

  /** Sends `viewers` for `resource` to this hub's connections viewing it. */
  async #sendViewers(org: string | null, resource: string): Promise<void> {
    const local = [...(org === null ? [] : (this.#byOrg.get(org) ?? []))].filter((c) => c.viewing.has(resource));
    if (local.length === 0) return;
    const rows = await this.#db
      .selectFrom('realtime_viewers')
      .innerJoin('users', 'users.id', 'realtime_viewers.user_id')
      .select(['users.id', 'users.display_name', 'users.avatar_url'])
      .distinct()
      .where('realtime_viewers.resource', '=', resource)
      .where('realtime_viewers.org_id', '=', org)
      .orderBy('users.display_name')
      .orderBy('users.id')
      .execute();
    const viewers: Person[] = rows.map((row) => ({
      id: row.id,
      kind: 'user',
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      presence: 'online',
    }));
    for (const connection of local) this.#sendEvent(connection, { type: 'viewers', resource, viewers });
  }

  async #stopViewingAll(connection: Connection): Promise<void> {
    if (connection.viewing.size === 0) return;
    const resources = [...connection.viewing];
    connection.viewing.clear();
    await this.#db.deleteFrom('realtime_viewers').where('connection_id', '=', connection.id).execute();
    for (const resource of resources)
      await notifyChannel(this.#services.db, { t: 'v', org: orgOf(connection), resource }, this.#services);
  }

  async #closed(connection: Connection): Promise<void> {
    this.#unregister(connection);
    await this.#stopViewingAll(connection);
    await this.#db.deleteFrom('realtime_connections').where('id', '=', connection.id).execute();
    await announceIfOffline(this.#db, this.#services, connection.principal.userId, orgOf(connection));
  }

  #register(connection: Connection): void {
    this.#connections.add(connection);
    addTo(this.#byUser, connection.principal.userId, connection);
    const org = orgOf(connection);
    if (org !== null) addTo(this.#byOrg, org, connection);
  }

  #unregister(connection: Connection): void {
    this.#connections.delete(connection);
    removeFrom(this.#byUser, connection.principal.userId, connection);
    const org = orgOf(connection);
    if (org !== null) removeFrom(this.#byOrg, org, connection);
  }

  /** Keeps this process's connection rows fresh, and asks for pruning (one job across all processes). */
  async #beat(): Promise<void> {
    await this.sweepAuth().catch((error: unknown) => {
      this.#log.warn({ err: error }, 'realtime: the token sweep failed');
    });
    try {
      if (this.#connections.size > 0) {
        await this.#db
          .updateTable('realtime_connections')
          .set({ seen_at: new Date() })
          .where('instance_id', '=', this.instanceId)
          .execute();
      }
      await enqueue(this.#services.db, PRUNE_JOB, {}, { dedupeKey: PRUNE_JOB });
    } catch (error) {
      this.#log.warn({ err: error }, 'realtime: heartbeat failed');
    }
  }
}

export const PRUNE_JOB = 'realtime.prune';

function addTo(map: Map<string, Set<Connection>>, key: string, connection: Connection): void {
  let set = map.get(key);
  if (set === undefined) {
    set = new Set();
    map.set(key, set);
  }
  set.add(connection);
}

function removeFrom(map: Map<string, Set<Connection>>, key: string, connection: Connection): void {
  const set = map.get(key);
  if (set === undefined) return;
  set.delete(connection);
  if (set.size === 0) map.delete(key);
}

function frameText(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

function parseClientFrame(data: RawData) {
  let json: unknown;
  try {
    json = JSON.parse(frameText(data));
  } catch {
    return null;
  }
  const parsed = realtimeClientFrameSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/**
 * The upgrade's headers as the local identity reads them (accounts phase 2d): with the organisation the device chose
 * from the URL (`?account=<orgId>`) when the upgrade carries no `x-cuck-account` of its own. It grants nothing: the
 * engine honours it only for a member (server/features/auth/local.ts › `requestPrincipal`).
 */
export function upgradeHeaders(url: string | undefined, headers: IncomingHttpHeaders): IncomingHttpHeaders {
  if (headers[ACCOUNT_HEADER] !== undefined) return headers;
  const at = (url ?? '').indexOf('?');
  const account = at < 0 ? null : new URLSearchParams((url ?? '').slice(at + 1)).get('account');
  return account === null || account === '' ? headers : { ...headers, [ACCOUNT_HEADER]: account };
}

/** The client address of an upgrade request, as Fastify computes `request.ip` (TRUST_PROXY: X-Forwarded-For). */
export function clientIp(request: IncomingMessage, trustProxy: boolean): string {
  const direct = request.socket.remoteAddress ?? '';
  // Through the LAN page (a loopback forwarder naming the client): that client, never a network peer's own claim.
  if (!trustProxy) return clientKeyOf(direct, direct, request.headers, false);
  const forwarded = request.headers['x-forwarded-for'];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
  return first === undefined || first === '' ? direct : first;
}
