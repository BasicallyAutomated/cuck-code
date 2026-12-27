/**
 * Hub API 2.1, events up (`events.subscribe`, ./remote.ts): a session's turn events and a project's realtime events
 * (terminal output, test progress, file changes) relayed from the app to the hub as `events` items, in order, each
 * with an id the hub resumes after once the stream dropped.
 *
 *   session topic   ids are `<turnId>:<offset>`: offset 0 is the turn's head (`message.created`), 1… its later
 *                   events in the order the app's Code API streams them. They are durable: the app rebuilds a turn's
 *                   events from what it saved, so a hub that resubscribes with `after` gets exactly what it missed,
 *                   across a dropped stream and an app relaunch.
 *   realtime topic  ids are `rt:<n>`, numbered by the app's relay while it runs; it keeps the last few thousand, so a
 *                   resubscribe after a drop replays them; an `after` older than that answers `gap: true`.
 *   crew (2.2)      with capability `crewEvents`, the crew's live card (`code.crew`, a whole snapshot each time) rides
 *                   both topics: on the realtime topic as an `rt:<n>` like any event; on the session topic as
 *                   `<turnId>:<offset>+crew<n>`, the turn event it follows plus a counter. A crew event is not
 *                   replayed (the next snapshot replaces it): resubscribing after one continues after the turn event
 *                   it names (`parseSessionEventId` reads that turn and offset).
 *
 * `seq` numbers a subscription's events as sent (1, 2, …, continuing across resubscribes when the hub resumes), so
 * the hub sees order and loss at a glance; `AppLinkEventLog` is the hub's bookkeeping (one implementation for every
 * hub, the stand-in included).
 */
import type { AppLinkJson } from './wire.ts';

/** What a subscription follows. */
export type AppLinkEventTopic =
  { readonly kind: 'session'; readonly sessionId: string } | { readonly kind: 'realtime'; readonly projectId: string };

/** One event relayed up. `event` is the Code API's own event (a StreamEvent or a RealtimeEvent), scrubbed. */
export interface AppLinkEvent {
  readonly id: string;
  readonly seq: number;
  readonly event: AppLinkJson;
}

/** The most events in one `events` item (the batch body stays far under APP_LINK_MAX_JSON_BYTES). */
export const APP_LINK_MAX_EVENTS_PER_ITEM = 200;

/** A session event's id. */
export const sessionEventId = (turnId: string, offset: number): string => `${turnId}:${String(offset)}`;

/** 2.2: a crew event's id on the session topic: the turn event it follows (`turnId`, `offset`) and a counter. */
export const crewEventId = (turnId: string, offset: number, n: number): string =>
  `${sessionEventId(turnId, offset)}+crew${String(n)}`;

/**
 * The turn and offset of a session event's id, or null when it is not one. A crew event's id (`crewEventId`) reads as
 * the turn event it follows, so a resubscribe after one continues there.
 */
export function parseSessionEventId(id: string): { readonly turnId: string; readonly offset: number } | null {
  const match = /^(.{1,200}):(0|[1-9]\d{0,8})(?:\+crew(?:0|[1-9]\d{0,8}))?$/.exec(id);
  if (match?.[1] === undefined || match[2] === undefined || match[1] === 'rt') return null;
  return { turnId: match[1], offset: Number(match[2]) };
}

/** A realtime event's id. */
export const realtimeEventId = (n: number): string => `rt:${String(n)}`;

export function parseRealtimeEventId(id: string): number | null {
  const match = /^rt:(0|[1-9]\d{0,15})$/.exec(id);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** What the hub's log made of one `events` item. */
export interface AppLinkEventsAccepted {
  /** Events new to the subscription, in order. */
  readonly fresh: readonly AppLinkEvent[];
  /** Ids already held (a resend): dropped. */
  readonly duplicates: readonly string[];
  /** Seq numbers that skip ahead of the last one held (loss on the way), as `[expected, got]`. */
  readonly gaps: readonly (readonly [number, number])[];
}

/**
 * The hub's view of its subscriptions: per subscription the ids it holds and the last seq, so it can resubscribe
 * with `after` (`lastId`) and notice a duplicate or a gap. Kept in memory by the stand-in; AutoHUB keeps the same two
 * numbers per subscription.
 */
export class AppLinkEventLog {
  readonly #seen = new Map<string, Set<string>>();
  readonly #last = new Map<string, { id: string; seq: number }>();

  accept(subscriptionId: string, events: readonly AppLinkEvent[]): AppLinkEventsAccepted {
    const seen = this.#seen.get(subscriptionId) ?? new Set<string>();
    this.#seen.set(subscriptionId, seen);
    const fresh: AppLinkEvent[] = [];
    const duplicates: string[] = [];
    const gaps: [number, number][] = [];
    for (const event of events) {
      if (seen.has(event.id)) {
        duplicates.push(event.id);
        continue;
      }
      const last = this.#last.get(subscriptionId);
      if (last !== undefined && event.seq !== last.seq + 1) gaps.push([last.seq + 1, event.seq]);
      seen.add(event.id);
      fresh.push(event);
      this.#last.set(subscriptionId, { id: event.id, seq: event.seq });
    }
    return { fresh, duplicates, gaps };
  }

  /** The id to resubscribe `after` (null: nothing held yet). */
  lastId(subscriptionId: string): string | null {
    return this.#last.get(subscriptionId)?.id ?? null;
  }

  /** The last seq held (0: none), which the app continues after when the hub resumes. */
  lastSeq(subscriptionId: string): number {
    return this.#last.get(subscriptionId)?.seq ?? 0;
  }

  forget(subscriptionId: string): void {
    this.#seen.delete(subscriptionId);
    this.#last.delete(subscriptionId);
  }
}
