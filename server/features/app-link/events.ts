/**
 * Events up (hub API 2.1, `events.subscribe`; packages/sdk/src/hub/app-link/events.ts): a session's turn events and
 * a project's realtime events relayed to the hub as `events` items, in order, resumable after a drop.
 *
 *  - A SESSION subscription follows every turn of the session, whoever started it: the hub through the link (kept by
 *    reply id in `app_link_turns`, ./ops/store.ts) or the person on this computer (found on the session's message
 *    list, whose replies carry their reply id, `Message.replyId`). Each is read by re-attaching to its reply through
 *    the app's own Code API (`sendCodeMessage` with the reply id and `resumeAfter`): the API rebuilds a turn's events
 *    from what it saved, so the ids (`<reply id>:<offset>`) are durable and a resubscribe with `after` gets exactly
 *    what the hub missed, across a dropped link and a relaunch. A reply id is only ever one the list or the link
 *    names, never guessed (re-attaching by an unknown id would start a turn).
 *  - A REALTIME subscription follows one project's live work: file changes, its sessions' updates, and the output,
 *    test progress and exits of the terminals and test runs started through the link. The relay holds one realtime
 *    connection to the app's own socket (on loopback, with the launch token) and numbers what it relays (`rt:<n>`);
 *    it keeps the last REALTIME_KEEP per project for REALTIME_RETAIN_MS after the last subscription ends, so a
 *    resubscribe after a drop replays what came meanwhile (an older `after` answers `gap: true`).
 *
 * 2.2, with capability `crewEvents`: the crew's live card (`code.crew`, published to the local person's realtime) rides
 * both topics too, for a session the hub may see: on its project's realtime feed (an `rt:<n>` like any event), and on
 * the session's own subscriptions after the turn event it follows (`crewEventId`, never replayed: the next snapshot
 * replaces it). A 2.1 hub gets none.
 *
 * Every event is scrubbed of secret values before it goes up (./remote.ts), and a hidden project's subscription ends.
 * When the link drops every subscription ends here; the hub resubscribes with the last id it holds.
 *
 * Finding a session's new turns costs nothing while it is idle (2026-11-23: the old loop asked the Code API twice
 * every 400 ms per subscription, 300 requests a minute each, and filled the person's own per-IP rate limit until the
 * LAN page answered "Too many requests"). A turn this process opens wakes its subscriptions at once
 * (../sessions/live.ts › onTurnOpened: the person's, the hub's, a resumed one); a turn started in another process of
 * this app is found by a backstop that reads the store directly (no API call), first after BACKSTOP_MIN_MS and
 * doubling while it finds nothing, up to BACKSTOP_MAX_MS. Subscriptions are capped per topic and in all (the oldest
 * goes, told `events.ended`), and `events.unsubscribe` ends one at once.
 *
 * Placing a subscription reads the store's reply ids BEFORE the Code API's list, and a turn opened meanwhile wakes it
 * while it is being placed (held, then queued once it is placed): a turn that opens between the reads is never taken
 * for history and lost (verify-app-link-polling §7). A turn started by ANOTHER process of this app reaches the hub only
 * at the backstop's next look (5 s, up to 60 s while idle), not within the old 0.4 s: accepted, one process serves the
 * app today.
 */
import WebSocket from 'ws';
import {
  APP_LINK_MAX_EVENTS_PER_ITEM,
  crewEventId,
  parseRealtimeEventId,
  parseSessionEventId,
  realtimeEventId,
  sessionEventId,
  type AppLinkCapability,
  type AppLinkEvent,
  type AppLinkEventTopic,
  type AppLinkJson,
  type AppLinkSubscribed,
  type AppLinkTurnOptions,
  type AppLinkUpItem,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../core/module.ts';
import {
  assertVisible,
  hiddenProjects,
  listenAddressOf,
  localApi,
  localHeaders,
  projectOfSession,
  refuse,
  RemoteRefusal,
  appFor,
  secretScrubber,
  urlOf,
  type SecretScrubber,
} from './remote.ts';
import { hubCallHeaders } from './hub-calls.ts';
import { runStartsOf } from '../sessions/run-starts.ts';
import { onTurnOpened } from '../sessions/live.ts';
import { linkTurnsOf } from './ops/store.ts';
import { perLink } from './per-link.ts';
import { LINK_ROW_ID } from './repo.ts';
import { appLinkSeams } from './seams.ts';

/** The old discovery's interval (the proof's mutant, `pollDiscovery`): the Code API asked twice each time. */
const POLL_MS = 400;
/** The backstop look for a turn no wake announced (another process of this app): first after this, idle… */
export const BACKSTOP_MIN_MS = 5_000;
/** …doubling while it finds nothing, up to this. */
export const BACKSTOP_MAX_MS = 60_000;
/** Subscriptions to one topic at once (the hub holds one per topic; more are left over from pages long gone). */
export const MAX_SUBSCRIPTIONS_PER_TOPIC = 4;
/** Subscriptions at once, across every topic: the hub keeps up to 256, so a resubscribe after a drop evicts none. */
export const MAX_SUBSCRIPTIONS = 256;
const REALTIME_KEEP = 2_000;
const REALTIME_RETAIN_MS = 10 * 60_000;

export type SendItem = (item: AppLinkUpItem) => Promise<unknown>;

export interface SubscribeRequest {
  readonly subscriptionId: string;
  readonly topic: AppLinkEventTopic;
  readonly after?: string | null;
  readonly afterSeq?: number;
  readonly fromTurn?: string;
}

/** A subscription's way up: events in order, batched while a post is on its way. */
class Outgoing {
  readonly #pending: AppLinkEvent[] = [];
  #flushing: Promise<void> | null = null;
  #seq: number;
  readonly subscriptionId: string;
  readonly #send: SendItem;
  readonly #onFail: (error: unknown) => void;
  constructor(subscriptionId: string, startSeq: number, send: SendItem, onFail: (error: unknown) => void) {
    this.subscriptionId = subscriptionId;
    this.#seq = startSeq;
    this.#send = send;
    this.#onFail = onFail;
  }

  push(id: string, event: AppLinkJson): void {
    this.#seq += 1;
    this.#pending.push({ id, seq: this.#seq, event });
    this.#flushing ??= this.#flush();
  }

  async #flush(): Promise<void> {
    try {
      while (this.#pending.length > 0) {
        const events = this.#pending.splice(0, APP_LINK_MAX_EVENTS_PER_ITEM);
        await this.#send({ type: 'events', subscriptionId: this.subscriptionId, events });
      }
    } catch (error) {
      this.#pending.length = 0;
      this.#onFail(error);
    } finally {
      this.#flushing = null;
    }
  }

  /** Resolves once everything pushed so far went up (or failed). */
  async drained(): Promise<void> {
    while (this.#flushing !== null) await this.#flushing;
  }
}

interface Subscription {
  readonly id: string;
  readonly topic: AppLinkEventTopic;
  stop(): void;
}

const topicKey = (topic: AppLinkEventTopic): string =>
  topic.kind === 'session' ? `session:${topic.sessionId}` : `realtime:${topic.projectId}`;

/**
 * The session's reply ids the store holds, oldest first: each turn's saved `turn.started` names its reply's run key
 * (as ../sessions/service.ts › replyIdsOf reads them). One indexed read, no API call: the backstop's look.
 */
export async function storedReplyIds(services: AppServices, sessionId: string): Promise<string[]> {
  const starts = await runStartsOf(services.db, sessionId);
  return starts.toSorted((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1)).map((start) => start.runKey);
}

/** Splits a text/event-stream body into its `data:` JSON events. */
async function* sseEvents(stream: AsyncIterable<Buffer | string>): AsyncGenerator<AppLinkJson> {
  let carry = '';
  for await (const chunk of stream) {
    carry += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let end = carry.indexOf('\n\n');
    while (end >= 0) {
      const block = carry.slice(0, end);
      carry = carry.slice(end + 2);
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => line.slice(6))
        .join('\n');
      if (data !== '') {
        try {
          yield JSON.parse(data) as AppLinkJson;
        } catch {
          // A malformed event is skipped; the turn's next ones still count from the API's own order.
        }
      }
      end = carry.indexOf('\n\n');
    }
  }
}

/**
 * Re-attaches to a turn's reply through the Code API: its events from `offset` on (`message.created` comes first
 * whatever the offset). Resolves when the turn's stream ends.
 */
export async function* turnEvents(
  services: AppServices,
  sessionId: string,
  turnId: string,
  offset: number,
  signal: AbortSignal,
  start?: { readonly content: string; readonly options?: AppLinkTurnOptions },
): AsyncGenerator<AppLinkJson> {
  // 2.2 (`turnOptions`): the turn's model (or `auto`), effort and context, as the app's own composer sends them.
  const options = start?.options ?? {};
  const app = appFor(services);
  const response = await app.inject({
    method: 'POST',
    url: urlOf(`/v1/code/sessions/${encodeURIComponent(sessionId)}/messages`),
    // A hub call (./hub-calls.ts): the turn runs at the mode the hub asked (P.18).
    headers: { ...localHeaders(services), ...hubCallHeaders() },
    payload: {
      clientMessageId: `${turnId}:prompt`,
      assistantClientMessageId: turnId,
      content: start?.content ?? '',
      ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
      ...(options.effort === undefined ? {} : { effort: options.effort }),
      ...(options.context === undefined ? {} : { context: options.context }),
      ...(offset > 0 ? { resumeAfter: offset } : {}),
    },
    payloadAsStream: true,
    signal,
  });
  if (response.statusCode !== 200) {
    let message = `the turn could not be read (${String(response.statusCode)})`;
    let code = 'failed';
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of response.stream()) chunks.push(Buffer.from(chunk as Buffer));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        error?: { code?: string; message?: string };
      };
      code = body.error?.code ?? code;
      message = body.error?.message ?? message;
    } catch {
      // the status says enough
    }
    throw refuse(code, message);
  }
  yield* sseEvents(response.stream() as AsyncIterable<Buffer>);
}

/** One reply of a session: its reply id, and whether it is the one the session is answering now. */
export interface SessionReply {
  readonly replyId: string;
  readonly running: boolean;
}

/**
 * The session's replies, oldest first, whoever started them (the hub through the link, or the person on this
 * computer): the finished ones from its message list (`Message.replyId`, the run key re-attaching names), the turns
 * started through the link that the list does not show yet, and last the one answering now (the session's
 * `answeringReplyId`).
 */
export async function sessionReplies(services: AppServices, sessionId: string): Promise<SessionReply[]> {
  const session = await localApi(services, {
    method: 'GET',
    path: `/v1/code/sessions/${encodeURIComponent(sessionId)}`,
  });
  const answering = session.status === 200 ? (session.body as { answeringReplyId?: unknown } | null) : null;
  const running = typeof answering?.answeringReplyId === 'string' ? answering.answeringReplyId : null;
  const answer = await localApi(services, {
    method: 'GET',
    path: `/v1/code/sessions/${encodeURIComponent(sessionId)}/messages`,
    query: { limit: '100' },
  });
  const listed: SessionReply[] = [];
  const data = answer.status === 200 ? (answer.body as { data?: unknown } | null)?.data : undefined;
  if (Array.isArray(data)) {
    for (const message of data as readonly Readonly<Record<string, unknown>>[]) {
      const replyId = message['replyId'];
      if (message['role'] !== 'assistant' || typeof replyId !== 'string') continue;
      listed.push({ replyId, running: false });
    }
  }
  // The list holds the finished turns; the one answering now, and a link turn not listed yet, come after them.
  const seen = new Set(listed.map((reply) => reply.replyId));
  for (const turnId of await linkTurnsOf(services.db, sessionId)) {
    if (!seen.has(turnId) && turnId !== running) {
      seen.add(turnId);
      listed.push({ replyId: turnId, running: false });
    }
  }
  if (running !== null) {
    const index = listed.findIndex((reply) => reply.replyId === running);
    if (index >= 0) listed.splice(index, 1);
    listed.push({ replyId: running, running: true });
  }
  return listed;
}

const isTurnEnd = (event: AppLinkJson): boolean => {
  const type = (event as { type?: unknown } | null)?.type;
  return type === 'message.completed' || type === 'message.stopped' || type === 'message.error';
};

class SessionSubscription implements Subscription {
  readonly #abort = new AbortController();
  readonly #done = new Set<string>();
  /** Turns to relay, in order; `held`: how many of its events (after the head) the hub holds, null: none. */
  readonly #queue: { turnId: string; held: number | null }[] = [];
  #wake: (() => void) | null = null;
  readonly #scrub: SecretScrubber;
  readonly #relay: EventRelay;
  readonly #out: Outgoing;
  /** The last turn event pushed (a crew event follows it, 2.2), and how many crew events followed it. */
  #lastTurnEvent: { turnId: string; offset: number } | null = null;
  #crewCount = 0;
  /** While it is being placed: the turns opened meanwhile, queued once it is placed (start()). */
  #placing = true;
  readonly #opened: string[] = [];
  readonly id: string;
  readonly topic: Extract<AppLinkEventTopic, { kind: 'session' }>;
  readonly projectId: string;

  constructor(
    relay: EventRelay,
    id: string,
    topic: Extract<AppLinkEventTopic, { kind: 'session' }>,
    projectId: string,
    out: Outgoing,
  ) {
    this.#relay = relay;
    this.id = id;
    this.topic = topic;
    this.projectId = projectId;
    this.#out = out;
    this.#scrub = secretScrubber(relay.services, [projectId]);
  }

  /** Places the subscription in the session's history: what is done, where to continue. */
  async place(
    after: string | null,
    fromTurn: string | undefined,
  ): Promise<{ resumedAfter: string | null; gap: boolean }> {
    const safe = appLinkSeams.placeRaceSafe();
    // The store's reply ids FIRST: a turn whose start is saved after this read is not in it, so it is never marked
    // done below as history (read after the list, a turn opened between the two was marked done and never relayed).
    const storedFirst = safe ? await storedReplyIds(this.#relay.services, this.topic.sessionId) : null;
    const turns = await this.#turns();
    await appLinkSeams.afterPlacementList(this.topic.sessionId);
    const stored = storedFirst ?? (await storedReplyIds(this.#relay.services, this.topic.sessionId));
    const cursor = after === null ? null : parseSessionEventId(after);
    const resume = appLinkSeams.resumeAfter();
    let gap = after !== null && cursor === null;
    if (cursor !== null) {
      const index = turns.indexOf(cursor.turnId);
      if (index < 0) gap = true;
      for (const [position, turnId] of turns.entries()) {
        if (index < 0 || position < index) this.#done.add(turnId);
        else this.#queue.push({ turnId, held: position === index && resume ? cursor.offset : null });
      }
    } else if (fromTurn !== undefined) {
      // A turn not listed yet (or unknown) is relayed once it appears, like any turn that starts after this.
      const index = turns.indexOf(fromTurn);
      for (const [position, turnId] of turns.entries()) {
        if (index < 0 || position < index) this.#done.add(turnId);
        else this.#queue.push({ turnId, held: null });
      }
    } else {
      for (const turnId of turns) this.#done.add(turnId);
    }
    for (const entry of this.#queue) this.#done.add(entry.turnId);
    // Turns older than the list's page are done too, so the backstop's store read never relays them as new.
    const queued = new Set(this.#queue.map((entry) => entry.turnId));
    for (const turnId of stored) {
      if (!queued.has(turnId) && turnId !== fromTurn) this.#done.add(turnId);
    }
    return { resumedAfter: cursor === null ? null : after, gap };
  }

  start(): void {
    // The turns opened while this subscription was being placed (each woke it, held until now) are relayed now.
    this.#placing = false;
    for (const turnId of this.#opened.splice(0)) this.turnStarted(turnId);
    void this.#loop().catch((error: unknown) => {
      this.#end(error instanceof RemoteRefusal ? error.message : 'the relay failed');
    });
  }

  stop(): void {
    this.#abort.abort();
    this.#wake?.();
  }

  get stopped(): boolean {
    return this.#abort.signal.aborted;
  }

  /** A turn of this session (started through the link, or found on its list): relayed from its start. */
  turnStarted(turnId: string): void {
    if (this.#placing) {
      if (appLinkSeams.placeRaceSafe()) this.#opened.push(turnId);
      return;
    }
    if (this.#done.has(turnId)) return;
    this.#done.add(turnId);
    this.#queue.push({ turnId, held: null });
    this.#wake?.();
  }

  /** The session's turns, oldest first (their reply ids): the link's and the person's on this computer alike. */
  async #turns(): Promise<string[]> {
    return (await sessionReplies(this.#relay.services, this.topic.sessionId)).map((reply) => reply.replyId);
  }

  /** Turns found by the backstop's look: the store's, then the link's not saved yet (no API call). */
  async #storedTurns(): Promise<string[]> {
    const services = this.#relay.services;
    const turns = await storedReplyIds(services, this.topic.sessionId);
    const seen = new Set(turns);
    for (const turnId of await linkTurnsOf(services.db, this.topic.sessionId))
      if (!seen.has(turnId)) turns.push(turnId);
    return turns;
  }

  /** Waits `ms`; true when woken first (a turn queued, or the subscription stopped). */
  #sleep(ms: number): Promise<boolean> {
    return new Promise<boolean>((done) => {
      const timer = setTimeout(() => {
        this.#wake = null;
        done(false);
      }, ms);
      timer.unref();
      this.#wake = () => {
        clearTimeout(timer);
        this.#wake = null;
        done(true);
      };
    });
  }

  async #loop(): Promise<void> {
    const signal = this.#abort.signal;
    let backstop = BACKSTOP_MIN_MS;
    while (!signal.aborted) {
      const next = this.#queue.shift();
      if (next !== undefined) {
        await this.#relayTurn(next.turnId, next.held, signal);
        backstop = BACKSTOP_MIN_MS;
        continue;
      }
      // Waiting: a turn opened in this process (or through the link) wakes it; the backstop looks for any other.
      const poll = appLinkSeams.pollDiscovery();
      const woken = await this.#sleep(poll ? POLL_MS : appLinkSeams.backstopMs(backstop));
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the abort lands during the await; TypeScript keeps the loop's narrowing
      if (signal.aborted) return;
      if ((await hiddenProjects(this.#relay.services)).has(this.projectId) && appLinkSeams.guardRemoteHidden()) {
        this.#end('the project is hidden from the hub');
        return;
      }
      if (woken && !poll) continue;
      let found = false;
      for (const turnId of poll ? await this.#turns() : await this.#storedTurns()) {
        if (!this.#done.has(turnId)) {
          this.turnStarted(turnId);
          found = true;
        }
      }
      backstop = found ? BACKSTOP_MIN_MS : Math.min(backstop * 2, BACKSTOP_MAX_MS);
    }
  }

  /** Relays one turn: its head unless the hub holds it, then every event after the `held` it holds. */
  async #relayTurn(turnId: string, held: number | null, signal: AbortSignal): Promise<void> {
    let n = held ?? 0;
    for await (const event of turnEvents(this.#relay.services, this.topic.sessionId, turnId, n, signal)) {
      if (signal.aborted) return;
      const head = (event as { type?: unknown } | null)?.type === 'message.created';
      if (head && held !== null) continue;
      const id = sessionEventId(turnId, head ? 0 : (n += 1));
      let safe: AppLinkJson;
      try {
        safe = await this.#scrub(event);
      } catch (error) {
        safe = { type: 'withheld', reason: error instanceof Error ? error.message : 'withheld' };
      }
      this.#out.push(id, safe);
      this.#lastTurnEvent = { turnId, offset: head ? 0 : n };
      if (isTurnEnd(event)) break;
    }
  }

  /**
   * 2.2: the crew's live card, after the turn event it follows (dropped before the first one: a crew only exists
   * while a turn runs, and the turn's head comes first).
   */
  crew(event: AppLinkJson): void {
    const after = this.#lastTurnEvent;
    if (after === null || this.#abort.signal.aborted) return;
    this.#crewCount += 1;
    const id = crewEventId(after.turnId, after.offset, this.#crewCount);
    void this.#scrub(event)
      .catch((error: unknown) => ({ type: 'withheld', reason: error instanceof Error ? error.message : 'withheld' }))
      .then((safe) => {
        if (!this.#abort.signal.aborted) this.#out.push(id, safe);
      });
  }

  #end(reason: string): void {
    this.stop();
    this.#relay.ended(this, reason);
  }
}

/** One live realtime connection to the app's own socket, shared by the realtime subscriptions. */
class RealtimeTap {
  #socket: WebSocket | null = null;
  #ping: NodeJS.Timeout | undefined;
  #closed = false;
  readonly #url: string;
  readonly #token: string | null;
  readonly #onEvent: (event: AppLinkJson) => void;
  readonly #log: AppServices['log'];
  constructor(url: string, token: string | null, onEvent: (event: AppLinkJson) => void, log: AppServices['log']) {
    this.#url = url;
    this.#token = token;
    this.#onEvent = onEvent;
    this.#log = log;
  }

  open(): Promise<void> {
    return new Promise((done, fail) => {
      const socket = new WebSocket(this.#url, { headers: { host: new URL(this.#url.replace(/^ws/, 'http')).host } });
      this.#socket = socket;
      let ready = false;
      socket.on('open', () => {
        socket.send(JSON.stringify({ kind: 'hello', token: this.#token, cursor: null }));
      });
      socket.on('message', (raw) => {
        let frame: { kind?: string; event?: AppLinkJson };
        try {
          frame = JSON.parse(
            (Array.isArray(raw) ? Buffer.concat(raw) : raw instanceof ArrayBuffer ? Buffer.from(raw) : raw).toString(
              'utf8',
            ),
          ) as {
            kind?: string;
            event?: AppLinkJson;
          };
        } catch {
          return;
        }
        if (frame.kind === 'ready' && !ready) {
          ready = true;
          done();
        } else if (frame.kind === 'event' && frame.event !== undefined) this.#onEvent(frame.event);
      });
      socket.on('error', (error) => {
        if (!ready) fail(error);
        else this.#log.warn({ err: error }, 'app-link: the realtime relay connection failed');
      });
      socket.on('close', () => {
        clearInterval(this.#ping);
        if (!ready) fail(new Error('the realtime socket closed before it was ready'));
        else if (!this.#closed) {
          // Reconnect: realtime events meanwhile are not stored for ephemeral kinds; the next ones flow again.
          setTimeout(() => {
            if (!this.#closed) void this.open().catch(() => undefined);
          }, 500).unref();
        }
      });
      this.#ping = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ kind: 'ping' }));
      }, 20_000);
      this.#ping.unref();
    });
  }

  close(): void {
    this.#closed = true;
    clearInterval(this.#ping);
    this.#socket?.close();
    this.#socket = null;
  }
}

interface ProjectFeed {
  readonly projectId: string;
  readonly buffer: AppLinkEvent[];
  readonly streams: Set<string>;
  readonly sessions: Set<string>;
  readonly listeners: Set<RealtimeSubscription>;
  idleSince: number | null;
}

class RealtimeSubscription implements Subscription {
  readonly #scrub: SecretScrubber;
  /** One event after another: each is scrubbed (async) before it is pushed, in the order relayed. */
  #chain: Promise<void> = Promise.resolve();
  readonly id: string;
  readonly topic: Extract<AppLinkEventTopic, { kind: 'realtime' }>;
  readonly #feed: ProjectFeed;
  readonly #out: Outgoing;
  readonly #relay: EventRelay;
  constructor(
    id: string,
    topic: Extract<AppLinkEventTopic, { kind: 'realtime' }>,
    feed: ProjectFeed,
    out: Outgoing,
    relay: EventRelay,
  ) {
    this.id = id;
    this.topic = topic;
    this.#feed = feed;
    this.#out = out;
    this.#relay = relay;
    this.#scrub = secretScrubber(relay.services, [topic.projectId]);
  }

  /** Replays what the feed holds after `after`; true when `after` was older than that (a gap). */
  replay(after: string | null): boolean {
    if (after === null) return false;
    const n = appLinkSeams.resumeAfter() ? parseRealtimeEventId(after) : 0;
    if (n === null) return true;
    const first = this.#feed.buffer[0];
    const gap = first !== undefined && first.seq > n + 1;
    for (const event of this.#feed.buffer) if (event.seq > n) void this.deliver(event);
    return gap;
  }

  deliver(event: AppLinkEvent): Promise<void> {
    this.#chain = this.#chain.then(async () => {
      if (!this.#feed.listeners.has(this)) return;
      if (appLinkSeams.guardRemoteHidden() && (await hiddenProjects(this.#relay.services)).has(this.topic.projectId)) {
        this.stop();
        this.#relay.ended(this, 'the project is hidden from the hub');
        return;
      }
      let safe: AppLinkJson;
      try {
        safe = await this.#scrub(event.event);
      } catch (error) {
        safe = { type: 'withheld', reason: error instanceof Error ? error.message : 'withheld' };
      }
      this.#out.push(event.id, safe);
    });
    return this.#chain;
  }

  stop(): void {
    this.#feed.listeners.delete(this);
    if (this.#feed.listeners.size === 0) this.#feed.idleSince = Date.now();
  }
}

const str = (value: AppLinkJson | undefined): string | null => (typeof value === 'string' ? value : null);

export class EventRelay {
  readonly #subscriptions = new Map<string, Subscription>();
  /** Session subscriptions being placed: a turn opened meanwhile reaches them too (held until they are placed). */
  readonly #placing = new Map<string, SessionSubscription>();
  readonly #feeds = new Map<string, ProjectFeed>();
  #tap: RealtimeTap | null = null;
  #opening: Promise<void> | null = null;
  #counter = 0;
  #send: SendItem | null = null;
  /** What the link agreed at its handshake (2.2's features are used only when agreed). */
  #agreed: ReadonlySet<AppLinkCapability> = new Set();
  /** Terminals and test runs started through the link, by id: their project (2.2: who may type into them). */
  readonly #linkStreams = new Map<string, string>();
  /** The project of each session a crew event named (2.2), so its card reaches that project's feed. */
  readonly #sessionProjects = new Map<string, string>();

  /** Stops watching the turns this process opens (./../sessions/live.ts). */
  readonly #unwatch: () => void;

  readonly services: AppServices;
  /** The link whose hub this relay answers (accounts phase 4b: one relay per link; its ops act for that hub). */
  readonly linkId: string;
  constructor(services: AppServices, linkId: string = LINK_ROW_ID) {
    this.services = services;
    this.linkId = linkId;
    // A turn opened here (the person's on this computer, the hub's, a resumed one) wakes its session's subscriptions.
    this.#unwatch = onTurnOpened(services, (turnId, sessionId) => {
      if (appLinkSeams.wakeOnOpenedTurn()) this.turnStarted(sessionId, turnId);
    });
  }

  /**
   * Where events go while the link is open (null: it dropped, and every subscription ends), and what the link agreed
   * (2.2's `crewEvents`, `terminalInput`, `turnOptions` are used only when agreed).
   */
  connect(send: SendItem | null, agreed: readonly AppLinkCapability[] = []): void {
    this.#send = send;
    this.#agreed = new Set(send === null ? [] : agreed);
    if (send === null) this.stopAll();
  }

  /** Whether the link agreed a capability (false while it is down). */
  agreed(capability: AppLinkCapability): boolean {
    return this.#agreed.has(capability);
  }

  /** 2.2: whether `terminalId` of `projectId` was opened through the link (only those take the hub's keystrokes). */
  openedThroughLink(projectId: string, terminalId: string): boolean {
    return this.#linkStreams.get(terminalId) === projectId;
  }

  get size(): number {
    return this.#subscriptions.size;
  }

  async subscribe(request: SubscribeRequest): Promise<AppLinkSubscribed> {
    const send = this.#send;
    if (send === null) throw refuse('unsupported', 'the link is not connected');
    this.unsubscribe(request.subscriptionId);
    this.#makeRoom(request.topic);
    const fail = (error: unknown) => {
      this.services.log.info({ err: error, subscription: request.subscriptionId }, 'app-link: events stopped');
      this.unsubscribe(request.subscriptionId);
    };
    const out = new Outgoing(request.subscriptionId, request.after == null ? 0 : (request.afterSeq ?? 0), send, fail);
    const after = request.after ?? null;
    if (request.topic.kind === 'session') {
      const projectId = await projectOfSession(this.services, request.topic.sessionId);
      if (projectId === null) throw refuse('not_found', 'no such session');
      await assertVisible(this.services, [projectId]);
      const subscription = new SessionSubscription(this, request.subscriptionId, request.topic, projectId, out);
      this.#placing.set(request.subscriptionId, subscription);
      let placed: Awaited<ReturnType<SessionSubscription['place']>>;
      try {
        placed = await subscription.place(after, request.fromTurn);
      } finally {
        if (this.#placing.get(request.subscriptionId) === subscription) this.#placing.delete(request.subscriptionId);
        else subscription.stop();
      }
      // Ended while it was placed (unsubscribed, replaced, or the link dropped): never left running.
      if (subscription.stopped || this.#send !== send) {
        subscription.stop();
        throw refuse('failed', 'the subscription ended while it was being placed');
      }
      this.#subscriptions.set(request.subscriptionId, subscription);
      this.#sessionProjects.set(request.topic.sessionId, projectId);
      subscription.start();
      // 2.2: the crew's card comes from the realtime socket; a failure to open it never fails the subscription.
      if (this.agreed('crewEvents')) {
        await this.#ensureTap().catch((error: unknown) => {
          this.services.log.info({ err: error }, 'app-link: the crew card will not be relayed');
        });
      }
      return { subscriptionId: request.subscriptionId, ...placed };
    }
    await assertVisible(this.services, [request.topic.projectId]);
    const project = await localApi(this.services, {
      method: 'GET',
      path: `/v1/code/projects/${encodeURIComponent(request.topic.projectId)}`,
    });
    if (project.status !== 200) throw refuse('not_found', 'no such project');
    await this.#ensureTap();
    const feed = this.#feedOf(request.topic.projectId);
    const subscription = new RealtimeSubscription(request.subscriptionId, request.topic, feed, out, this);
    feed.listeners.add(subscription);
    feed.idleSince = null;
    this.#subscriptions.set(request.subscriptionId, subscription);
    const gap = subscription.replay(after);
    return { subscriptionId: request.subscriptionId, resumedAfter: after, gap };
  }

  unsubscribe(subscriptionId: string): boolean {
    const placing = this.#placing.get(subscriptionId);
    if (placing !== undefined) {
      this.#placing.delete(subscriptionId);
      placing.stop();
    }
    const subscription = this.#subscriptions.get(subscriptionId);
    if (subscription === undefined) return false;
    this.#subscriptions.delete(subscriptionId);
    subscription.stop();
    return true;
  }

  /**
   * Room for one more subscription to `topic`: the oldest of that topic past MAX_SUBSCRIPTIONS_PER_TOPIC, and the
   * oldest of all past MAX_SUBSCRIPTIONS, end (the hub is told, `events.ended`). A hub that never unsubscribes (the
   * page that asked is long gone) cannot pile them up.
   */
  #makeRoom(topic: AppLinkEventTopic): void {
    if (!appLinkSeams.capSubscriptions()) return;
    const key = topicKey(topic);
    const same = [...this.#subscriptions.values()].filter((sub) => topicKey(sub.topic) === key);
    for (const sub of same.slice(0, Math.max(0, same.length - MAX_SUBSCRIPTIONS_PER_TOPIC + 1))) {
      this.#evict(sub, 'replaced by a newer subscription to the same topic');
    }
    const all = [...this.#subscriptions.values()];
    for (const sub of all.slice(0, Math.max(0, all.length - MAX_SUBSCRIPTIONS + 1))) {
      this.#evict(sub, 'too many subscriptions: the oldest ended');
    }
  }

  #evict(subscription: Subscription, reason: string): void {
    subscription.stop();
    this.ended(subscription, reason);
  }

  /** A subscription that ended by itself: the hub is told. */
  ended(subscription: Subscription, reason: string): void {
    if (this.#subscriptions.get(subscription.id) !== subscription) return;
    this.#subscriptions.delete(subscription.id);
    void this.#send?.({ type: 'events.ended', subscriptionId: subscription.id, reason }).catch(() => undefined);
  }

  /** A turn started through the link: every subscription of its session relays it from its start. */
  turnStarted(sessionId: string, turnId: string): void {
    for (const subscription of [...this.#subscriptions.values(), ...this.#placing.values()]) {
      if (subscription instanceof SessionSubscription && subscription.topic.sessionId === sessionId) {
        subscription.turnStarted(turnId);
      }
    }
  }

  /** A terminal or test run of `projectId` started through the link: its output belongs to that project's feed. */
  noteStream(projectId: string, streamId: string): void {
    this.#feedOf(projectId).streams.add(streamId);
    this.#linkStreams.set(streamId, projectId);
  }

  stopAll(): void {
    for (const subscription of [...this.#subscriptions.values(), ...this.#placing.values()]) subscription.stop();
    this.#subscriptions.clear();
    this.#placing.clear();
  }

  /** The app is closing: the realtime connection goes too. */
  close(): void {
    this.stopAll();
    this.#unwatch();
    this.#tap?.close();
    this.#tap = null;
    this.#feeds.clear();
    // A later relayFor() makes a fresh relay that watches the turns again (this one no longer does).
    if (RELAYS.peek(this.services, this.linkId) === this) RELAYS.drop(this.services, this.linkId);
  }

  #feedOf(projectId: string): ProjectFeed {
    let feed = this.#feeds.get(projectId);
    if (feed === undefined) {
      feed = { projectId, buffer: [], streams: new Set(), sessions: new Set(), listeners: new Set(), idleSince: null };
      this.#feeds.set(projectId, feed);
    }
    return feed;
  }

  async #ensureTap(): Promise<void> {
    if (this.#tap !== null) return this.#opening ?? undefined;
    const base = listenAddressOf(this.services);
    if (base === null) throw refuse('unsupported', 'the app is not listening: realtime events cannot be relayed');
    const url = `${base.replace(/^http/, 'ws')}/v1/realtime`;
    this.#tap = new RealtimeTap(
      url,
      this.services.config.LOCAL_TOKEN ?? null,
      (event) => {
        this.#onRealtime(event);
      },
      this.services.log,
    );
    this.#opening = this.#tap.open().finally(() => {
      this.#opening = null;
    });
    try {
      await this.#opening;
    } catch (error) {
      this.#tap.close();
      this.#tap = null;
      throw refuse('unsupported', `the realtime socket could not be opened (${(error as Error).message})`);
    }
  }

  /** Which project a realtime event belongs to (null: none the hub may follow). */
  #projectOf(event: AppLinkJson): string | null {
    const record = (event ?? {}) as Readonly<Record<string, AppLinkJson>>;
    const type = str(record['type']);
    if (type === 'code.files.changed') return str(record['projectId']);
    if (type === 'code.session.updated') {
      return str((record['session'] as Readonly<Record<string, AppLinkJson>> | undefined)?.['projectId']);
    }
    const stream = str(record['streamId']) ?? str(record['runId']) ?? str(record['terminalId']);
    if (stream === null) return null;
    for (const feed of this.#feeds.values()) if (feed.streams.has(stream)) return feed.projectId;
    return null;
  }

  #onRealtime(event: AppLinkJson): void {
    const record = (event ?? {}) as Readonly<Record<string, AppLinkJson>>;
    if (record['type'] === 'code.session.updated') {
      const session = record['session'] as Readonly<Record<string, AppLinkJson>> | undefined;
      const sessionId = str(session?.['id']);
      const projectId = str(session?.['projectId']);
      if (sessionId !== null && projectId !== null) this.#sessionProjects.set(sessionId, projectId);
    }
    if (record['type'] === 'code.crew') {
      void this.#onCrew(event, str(record['sessionId']));
      return;
    }
    const projectId = this.#projectOf(event);
    if (projectId === null) return;
    this.#toFeed(projectId, event);
  }

  /** 2.2 (`crewEvents`): the crew's card to its session's subscriptions and its project's realtime feed. */
  async #onCrew(event: AppLinkJson, sessionId: string | null): Promise<void> {
    if (sessionId === null || !this.agreed('crewEvents')) return;
    for (const subscription of this.#subscriptions.values()) {
      if (subscription instanceof SessionSubscription && subscription.topic.sessionId === sessionId) {
        subscription.crew(event);
      }
    }
    let projectId = this.#sessionProjects.get(sessionId) ?? null;
    if (projectId === null && this.#feeds.size > 0) {
      projectId = await projectOfSession(this.services, sessionId).catch(() => null);
      if (projectId !== null) this.#sessionProjects.set(sessionId, projectId);
    }
    if (projectId !== null) this.#toFeed(projectId, event);
  }

  #toFeed(projectId: string, event: AppLinkJson): void {
    const feed = this.#feeds.get(projectId);
    if (feed === undefined) return;
    this.#counter += 1;
    const relayed: AppLinkEvent = { id: realtimeEventId(this.#counter), seq: this.#counter, event };
    feed.buffer.push(relayed);
    if (feed.buffer.length > REALTIME_KEEP) feed.buffer.splice(0, feed.buffer.length - REALTIME_KEEP);
    // Hidden meanwhile: the subscriptions end at their next look (the hub was told at subscribe time otherwise).
    for (const listener of feed.listeners) void listener.deliver(relayed);
    // A feed nobody listened to for a while is forgotten; the connection goes with the last one.
    const now = Date.now();
    for (const [id, other] of this.#feeds) {
      if (other.idleSince !== null && now - other.idleSince > REALTIME_RETAIN_MS) this.#feeds.delete(id);
    }
    // A session subscription that relays the crew's card (2.2) keeps the connection too.
    const crewRelayed =
      this.agreed('crewEvents') && [...this.#subscriptions.values()].some((sub) => sub instanceof SessionSubscription);
    if (this.#feeds.size === 0 && !crewRelayed) {
      this.#tap?.close();
      this.#tap = null;
    }
  }
}

const RELAYS = perLink((services, linkId) => new EventRelay(services, linkId));

/** The relay of the link `linkId` (the first link's by default, as before accounts phase 4b). */
export function relayFor(services: AppServices, linkId: string = LINK_ROW_ID): EventRelay {
  return RELAYS.of(services, linkId);
}

/** Every link's relay made so far (the app closing closes them all). */
export const relaysOf = (services: AppServices): readonly EventRelay[] => RELAYS.all(services);
