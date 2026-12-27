/**
 * MockRealtime — the realtime connection in mock mode: an in-memory emitter with the same statuses as the
 * WebSocket (`connecting` → `open`; `?mock=realtime:error` stays `reconnecting`, `realtime:loading` stays
 * `connecting`). It is quiet by default, so the default mock data and e2e runs stay deterministic;
 * `simulateIncoming` (dev hook `window.__app.simulateIncoming()`) plays one exchange: the other person in a
 * `direct` conversation types for a moment, then sends a message, which is stored in the thread like any
 * other and announced with `message.created` and `conversation.updated`. `simulatePresence` (dev hook
 * `window.__app.simulatePresence()`) changes someone's presence and announces it with `presence`.
 * `setOffline` (dev hook `window.__app.simulateConnection(online)`) takes the connection down — `reconnecting`, and
 * every request fails with `network` — and back up (`open`, then `realtime.resync`: what happened meanwhile was not
 * replayed). Messenger activity (other people answering a post) comes through `push` (./messenger-sim.ts).
 */
import type {
  ApiEvent,
  Conversation,
  Id,
  Message,
  Presence,
  RealtimeAction,
  RealtimeStatus,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { toSummary } from '../../../mocks/chat.mock.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import { resolvePlaceholders } from '../../../mocks/placeholders.ts';
import {
  MOCK_DIRECT_CONVERSATION,
  MOCK_DIRECT_PERSON,
  MOCK_INCOMING_LINES,
  MOCK_INCOMING_TEMPLATE,
  MOCK_REALTIME_TIMING,
} from '../../../mocks/realtime.mock.ts';
import { linkSignals, sleep } from '../delay.ts';
import { queryBehavior } from '../mock-scenario.ts';
import type { MockContext } from './context.ts';

/** The order `simulatePresence` steps through when no state is given. */
const PRESENCE_CYCLE: readonly Presence[] = ['online', 'away', 'busy', 'offline'];

export class MockRealtime {
  readonly #mock: MockContext;
  readonly #lifetime: AbortSignal;
  #active = false;
  #status: RealtimeStatus = 'offline';
  #connection: AbortController | undefined;
  #sent = 0;
  #offline = false;
  readonly #presence: Map<Id, Presence>;

  constructor(mock: MockContext, lifetime: AbortSignal, presence = new Map<Id, Presence>()) {
    this.#mock = mock;
    this.#lifetime = lifetime;
    this.#presence = presence;
  }

  get status(): RealtimeStatus {
    return this.#status;
  }

  start(): void {
    if (this.#active) return;
    this.#active = true;
    const connection = new AbortController();
    this.#connection = connection;
    const behavior = queryBehavior(this.#mock.scenario.next('realtime'));
    this.#setStatus('connecting');
    if (behavior === 'pend') return;
    const { signal, unlink } = linkSignals(connection.signal, this.#lifetime);
    sleep(this.#mock.latency(MOCK_REALTIME_TIMING.connectMs), signal).then(
      () => {
        unlink();
        this.#setStatus(behavior === 'fail' || this.#offline ? 'reconnecting' : 'open');
      },
      () => {
        unlink();
      },
    );
  }

  stop(): void {
    this.#active = false;
    this.#connection?.abort();
    this.#connection = undefined;
    this.#setStatus('offline');
  }

  /** The simulated connection is down: requests fail and the status says `reconnecting`. */
  get offline(): boolean {
    return this.#offline;
  }

  /** Takes the simulated connection down (true) or back up (false; then `realtime.resync`). */
  setOffline(offline: boolean): void {
    if (offline === this.#offline) return;
    this.#offline = offline;
    if (!this.#active) return;
    if (offline) {
      this.#setStatus('reconnecting');
      return;
    }
    this.#setStatus('open');
    this.#mock.emit({ type: 'realtime.resync' });
  }

  /** A server event from another fragment (the messenger simulation): delivered only over an open connection. */
  push(event: ApiEvent): void {
    this.#emit(event);
  }

  /**
   * An action from the client: true when the connection is open and the mock server takes it (MockBackend then
   * hands it to the fragments that listen, `MockRealtimeLink.onAction`); dropped otherwise, like the socket does.
   */
  send(_action: RealtimeAction): boolean {
    return this.#status === 'open';
  }

  /** Someone else types, then sends a message (in `conversationId`, or the mock direct conversation). */
  async simulateIncoming(conversationId: Id | null): Promise<null> {
    const { chat } = this.#mock;
    let conversation: Conversation | undefined;
    if (conversationId === null) {
      chat.ensure(resolvePlaceholders(MOCK_DIRECT_CONVERSATION, this.#mock.placeholders));
      conversation = chat.conversations.get(MOCK_DIRECT_CONVERSATION.id);
    } else {
      conversation = chat.conversations.get(conversationId);
    }
    const thread = conversation ? chat.conversations.thread(conversation.id) : undefined;
    if (!conversation || !thread) throw new ApiFailure(this.#mock.data.errors.conversationNotFound.error);
    const id = conversation.id;
    const person =
      conversation.participants.find((participant) => participant.id !== MOCK_ME.id && participant.kind === 'user') ??
      MOCK_DIRECT_PERSON;

    this.#emit({ type: 'typing', conversationId: id, personId: person.id, typing: true });
    await sleep(this.#mock.latency(MOCK_REALTIME_TIMING.typingMs), this.#lifetime);
    this.#emit({ type: 'typing', conversationId: id, personId: person.id, typing: false });

    const line = MOCK_INCOMING_LINES[this.#sent % MOCK_INCOMING_LINES.length] ?? '';
    this.#sent += 1;
    const previous = thread.at(thread.total);
    const message: Message = {
      ...MOCK_INCOMING_TEMPLATE,
      author: { kind: 'user', id: person.id },
      id: this.#mock.newId(),
      conversationId: id,
      position: thread.total + 1,
      content: line,
      createdAt: this.#mock.iso(),
      ...(previous ? { parentId: previous.id } : {}),
    };
    thread.append(message);
    chat.touch(id, message);
    const record = chat.conversations.get(id);
    if (record) chat.conversations.put({ ...record, unreadCount: record.unreadCount + 1 });
    this.#emit({ type: 'message.created', message });
    const updated = chat.conversations.get(id);
    if (updated) this.#emit({ type: 'conversation.updated', conversation: toSummary(updated) });
    return null;
  }

  /**
   * Someone's presence changes: `personId` (default: the direct conversation's person) to `presence` (default:
   * the state after their last simulated one, cycling online → away → busy → offline). Recorded for later reads
   * (MockContext.presence), then announced with a `presence` event while the connection is open.
   */
  simulatePresence(personId: Id | null, presence: Presence | null): null {
    const id = personId ?? MOCK_DIRECT_PERSON.id;
    const previous = this.#presence.get(id) ?? (id === MOCK_DIRECT_PERSON.id ? MOCK_DIRECT_PERSON.presence : null);
    const next =
      presence ?? PRESENCE_CYCLE[(PRESENCE_CYCLE.indexOf(previous ?? 'offline') + 1) % PRESENCE_CYCLE.length];
    if (next === undefined) return null;
    this.#presence.set(id, next);
    this.#emit({ type: 'presence', personId: id, presence: next });
    return null;
  }

  #setStatus(status: RealtimeStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#mock.emit({ type: 'realtime.status', status });
  }

  /** Server events flow only over an open connection. */
  #emit(event: ApiEvent): void {
    if (this.#status === 'open') this.#mock.emit(event);
  }
}
