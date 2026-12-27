/**
 * React bindings of messenger mode: each hook subscribes to one slice of the messenger runtime's stores
 * (useSyncExternalStore) or one query, so a component re-renders only for what it shows.
 */
import { useBlockedIds } from '../../../app/moderation/queries.ts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Conversation, Id, Participant, Presence, RealtimeStatus } from '../../../api/contract/index.ts';
import { useLocalPerson } from '../../../app/shell/account/local-person.ts';
import type { ChatPerson } from '@cuckcode/ui';
import type { ChatRuntime } from '../state/runtime.ts';
import type { TimelineIndex, TimelineMembership } from '../state/timeline-index.ts';
import type { OutboxState } from './outbox.ts';
import { participantsQueryOptions } from './queries.ts';
import { deliveryFrom, firstUnread, type Delivery } from './reducers.ts';
import { chatPerson, type MessengerTimelineView } from './row-view.ts';
import type { MessengerRuntime } from './runtime.ts';
import type { ReceiptMap } from './stores.ts';

const NO_STATES: ReadonlyMap<string, OutboxState> = new Map();
const NO_RECEIPTS: ReceiptMap = new Map();
const NOBODY: readonly Id[] = [];
const noSubscription = (): (() => void) => () => undefined;

/** Holds the live subscription while the chat page is mounted (nothing when messenger mode is off). */
export function useMessengerLive(runtime: ChatRuntime): void {
  const { messenger } = runtime;
  useEffect(() => messenger?.acquire(), [messenger]);
}

/** The realtime connection's status. */
export function useConnectionStatus(messenger: MessengerRuntime | null): RealtimeStatus {
  return useSyncExternalStore(
    messenger?.connection.subscribe ?? noSubscription,
    () => messenger?.connection.status ?? 'open',
  );
}

/** True while the connection has been lost for longer than a blip (ConnectionStore's grace period). */
export function useOffline(messenger: MessengerRuntime | null): boolean {
  return useSyncExternalStore(
    messenger?.connection.subscribe ?? noSubscription,
    () => messenger?.connection.offline ?? false,
  );
}

/** Who is typing in a conversation (person ids, most recent first). */
export function useTyping(messenger: MessengerRuntime | null, conversationId: Id): readonly Id[] {
  const subscribe = useCallback(
    (listener: () => void) => messenger?.typing.subscribe(conversationId, listener) ?? (() => undefined),
    [messenger, conversationId],
  );
  return useSyncExternalStore(subscribe, () =>
    CAPABILITIES.messaging.typing ? (messenger?.typing.typing(conversationId) ?? NOBODY) : NOBODY,
  );
}

/** A person's presence: what realtime said, else `fallback` (the list's). */
export function usePresence(messenger: MessengerRuntime | null, personId: Id, fallback: Presence): Presence {
  const subscribe = useCallback(
    (listener: () => void) => messenger?.presence.subscribe(personId, listener) ?? (() => undefined),
    [messenger, personId],
  );
  return useSyncExternalStore(subscribe, () => messenger?.presence.presence(personId, fallback) ?? fallback);
}

export function useOutboxStates(
  messenger: MessengerRuntime | null,
  conversationId: Id,
): ReadonlyMap<string, OutboxState> {
  const subscribe = useCallback(
    (listener: () => void) => messenger?.outbox.subscribe(conversationId, listener) ?? (() => undefined),
    [messenger, conversationId],
  );
  return useSyncExternalStore(subscribe, () => messenger?.outbox.states(conversationId) ?? NO_STATES);
}

export function useReceipts(messenger: MessengerRuntime | null, conversationId: Id): ReceiptMap {
  const subscribe = useCallback(
    (listener: () => void) => messenger?.receipts.subscribe(conversationId, listener) ?? (() => undefined),
    [messenger, conversationId],
  );
  return useSyncExternalStore(subscribe, () => messenger?.receipts.receipts(conversationId) ?? NO_RECEIPTS);
}

/** Everyone in the conversation: the record's list, completed by the participants endpoint (a channel's is long). */
export function useParticipants(
  runtime: ChatRuntime,
  record: Conversation | undefined,
  enabled: boolean,
): readonly Participant[] {
  const listed = useQuery({
    ...participantsQueryOptions(runtime.services.api, record?.id ?? ''),
    enabled: enabled && record !== undefined,
  });
  // Keyed on the record's participants (not the record): a read marker or a new preview must not re-render rows.
  const known = record?.participants;
  return useMemo(() => {
    const byId = new Map<Id, Participant>();
    for (const person of known ?? []) byId.set(person.id, person);
    for (const person of listed.data?.data ?? []) byId.set(person.id, person);
    return [...byId.values()];
  }, [known, listed.data]);
}

/** The signed-in user's person id (the profile), or null while it loads. */
export function useMeId(): Id | null {
  return useLocalPerson().data?.id ?? null;
}

/**
 * What a messenger conversation's rows need (MessengerTimelineView), kept as one object that is replaced only when
 * something in it changed: the people, where the unread divider sits (decided once, when the conversation opens),
 * the outbox's states, and the delivery of the user's newest message.
 */
export function useMessengerView(options: {
  readonly runtime: ChatRuntime;
  readonly conversationId: Id;
  readonly record: Conversation | undefined;
  readonly participants: readonly Participant[];
  readonly index: TimelineIndex;
  readonly membership: TimelineMembership;
  readonly ready: boolean;
  readonly enabled: boolean;
}): MessengerTimelineView | null {
  const { runtime, conversationId, record, participants, index, membership, ready, enabled } = options;
  const { messenger } = runtime;
  const meId = useMeId();
  const pending = useOutboxStates(enabled ? messenger : null, conversationId);
  const receipts = useReceipts(enabled && CAPABILITIES.messaging.readReceipts ? messenger : null, conversationId);

  // Receipts are read once per opening (then kept current by `read` / `delivered` events).
  useEffect(() => {
    if (!enabled || !CAPABILITIES.messaging.readReceipts || !messenger) return;
    void messenger.loadReceipts(conversationId);
  }, [enabled, messenger, conversationId]);

  // The unread divider: where the conversation was unread when it opened. It stays put while the user reads.
  const [unread, setUnread] = useState<{ readonly key: string | null; readonly count: number } | null>(null);
  if (enabled && unread === null && ready && record !== undefined && meId !== null) {
    const key = firstUnread(index.ids, (row) => index.get(row)?.message, record.unreadCount, meId);
    setUnread({ key, count: key === null ? 0 : record.unreadCount });
  }

  const people = useMemo(() => new Map(participants.map((person) => [person.id, person])), [participants]);

  // The user's newest message the server has, and how far it got.
  const latestOwn = useMemo(() => {
    if (!enabled || meId === null) return null;
    for (let at = membership.ids.length - 1; at >= 0; at -= 1) {
      const key = membership.ids[at];
      const row = key === undefined ? undefined : index.get(key);
      if (!row || pending.has(row.key)) continue;
      if (row.message.author?.id === meId && row.message.deletedAt === undefined) return row;
    }
    return null;
  }, [enabled, meId, membership, index, pending]);

  const delivery = useMemo<Delivery | null>(() => {
    if (latestOwn === null) return null;
    return deliveryFrom(latestOwn.message.position, receipts.values(), (messageId) => {
      const slot = index.slotOf(messageId);
      return slot === undefined ? undefined : index.get(slot)?.message.position;
    });
  }, [latestOwn, receipts, index]);

  const blocked = useBlockedIds();
  const readers = useMemo<readonly ChatPerson[]>(
    () =>
      (delivery?.readBy ?? []).flatMap((personId) => {
        const person = people.get(personId);
        return person ? [chatPerson(person)] : [];
      }),
    [delivery, people],
  );

  const unreadKey = unread?.key ?? null;
  const unreadCount = unread?.count ?? 0;
  const latestOwnKey = latestOwn?.key ?? null;
  return useMemo(
    () =>
      enabled
        ? {
            meId,
            people,
            unreadKey,
            unreadCount,
            pending,
            latestOwnKey,
            delivery,
            readers,
            threads: CAPABILITIES.messaging.threads,
            blocked,
          }
        : null,
    [enabled, meId, people, unreadKey, unreadCount, pending, latestOwnKey, delivery, readers, blocked],
  );
}

/** How often the user's typing is re-announced while they keep typing (the others' indicator holds ~6 s). */
export const TYPING_REFRESH_MS = 3_000;
/** A pause this long ends the user's typing. */
export const TYPING_IDLE_MS = 4_000;

/** Announces the user's own typing (`api.sendTyping`), throttled; call `typed()` on input and `stop()` on send. */
export function useTypingSender(
  runtime: ChatRuntime,
  conversationId: Id,
  enabled: boolean,
): { readonly typed: () => void; readonly stop: () => void } {
  const { api } = runtime.services;
  const state = useRef<{ sentAt: number; idle: ReturnType<typeof setTimeout> | null }>({ sentAt: 0, idle: null });
  const stop = useCallback(() => {
    const current = state.current;
    if (current.idle !== null) clearTimeout(current.idle);
    current.idle = null;
    if (current.sentAt === 0) return;
    current.sentAt = 0;
    api.sendTyping(conversationId, false);
  }, [api, conversationId]);
  const typed = useCallback(() => {
    if (!enabled || !CAPABILITIES.messaging.typing) return;
    const current = state.current;
    const now = Date.now();
    if (now - current.sentAt > TYPING_REFRESH_MS) {
      current.sentAt = now;
      api.sendTyping(conversationId, true);
    }
    if (current.idle !== null) clearTimeout(current.idle);
    current.idle = setTimeout(stop, TYPING_IDLE_MS);
  }, [api, conversationId, enabled, stop]);
  useEffect(() => stop, [stop]);
  return { typed, stop };
}
