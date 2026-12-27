/**
 * The kit's `RealtimeTransport` (A1.11, A1.12) over a host's connection. A host supplies a `RealtimeLink` (the app:
 * its realtime WebSocket, src/features/code/backend/terminal-link.ts; the AutoHUB plugin: SSE plus POST) that can ask
 * the server for a channel from an offset and passes the server's frames through. This file does the bookkeeping that
 * makes a resume exact, so no host writes it twice:
 *
 *  - each channel remembers the offset of the last event it delivered, and every (re)attach asks from there;
 *  - an event covers `(after, offset]`. One that ends at or before what was delivered is a repeat and is dropped
 *    (live output and a replay may both carry it). One that does not start where the last ended (a gap: live output
 *    the connection missed, or a partial overlap) is not applied: the channel asks again from its offset, and the
 *    server's replay starts exactly there;
 *  - when the connection comes back (`open` after anything else), every channel re-attaches from its offset;
 *  - `reset` (the server no longer holds what the channel asked for) moves the offset and tells the consumer;
 *  - `end` delivers once everything before it has been delivered (it asks again otherwise); `gone` ends the channel;
 *  - actions sent while the connection is not open are kept (once per `id`) and sent, in order, when it opens.
 *
 * One subscription per channel per transport (a second is a programming error: share the first). Environment-neutral,
 * no React, no timers.
 */
import type {
  RealtimeAction,
  RealtimeHandlers,
  RealtimeOffset,
  RealtimeState,
  RealtimeTransport,
} from '../adapters/transport.ts';

/** What a link passes on from the server, for any channel. */
export type RealtimeLinkFrame =
  /** An event covering `(after, offset]` (a terminal: `after` is where its `data` starts). */
  | {
      readonly kind: 'event';
      readonly channel: string;
      readonly after: RealtimeOffset;
      readonly offset: RealtimeOffset;
      readonly payload: unknown;
    }
  /** What came before `offset` is gone: the channel continues from `offset`. */
  | { readonly kind: 'reset'; readonly channel: string; readonly offset: RealtimeOffset }
  /** The channel ended at `offset`. */
  | { readonly kind: 'end'; readonly channel: string; readonly offset: RealtimeOffset; readonly detail: unknown }
  /** No such channel (for this person). */
  | { readonly kind: 'gone'; readonly channel: string };

/** A host's connection, as the transport drives it. */
export interface RealtimeLink {
  /** The connection's state now. */
  state(): RealtimeState;
  /** Asks the server for `channel` after `fromOffset` (null: from now). Only called while `open`. */
  attach(channel: string, fromOffset: RealtimeOffset | null): void;
  /** Tells the server this client no longer follows `channel` (best effort). */
  detach(channel: string): void;
  /** Sends an action. Only called while `open`. */
  send(action: RealtimeAction): void;
  /** Every frame from the server; returns the unsubscribe. */
  onFrame(listener: (frame: RealtimeLinkFrame) => void): () => void;
  /** The connection's state changes; returns the unsubscribe. */
  onState(listener: (state: RealtimeState) => void): () => void;
}

interface Channel {
  readonly handlers: RealtimeHandlers<unknown>;
  /** End of the last event delivered; null until the first frame of a "from now" subscription fixes it. */
  last: RealtimeOffset | null;
  /** The offset of the attach in flight since the last delivered event (so a run of gap frames asks once). */
  asked: RealtimeOffset | null | undefined;
  ended: boolean;
}

export interface RealtimeTransportHandle extends RealtimeTransport {
  /** Where `channel` has got to (the offset to keep for a resume after a reload); null when unknown. */
  offset(channel: string): RealtimeOffset | null;
  /** Stops listening to the link (every channel is detached). */
  dispose(): void;
}

export function createRealtimeTransport(link: RealtimeLink): RealtimeTransportHandle {
  const channels = new Map<string, Channel>();
  const queued = new Map<
    string,
    { readonly action: RealtimeAction; readonly sent: Promise<void>; readonly done: () => void }
  >();
  let state: RealtimeState = link.state();

  const attach = (name: string, channel: Channel, from: RealtimeOffset | null): void => {
    if (state !== 'open' || channel.ended) return;
    channel.asked = from;
    link.attach(name, from);
  };
  const askAgain = (name: string, channel: Channel): void => {
    if (channel.asked === channel.last) return;
    attach(name, channel, channel.last);
  };
  const finish = (name: string, channel: Channel): void => {
    channel.ended = true;
    channels.delete(name);
  };

  const onFrame = (frame: RealtimeLinkFrame): void => {
    const channel = channels.get(frame.channel);
    if (channel === undefined || channel.ended) return;
    switch (frame.kind) {
      case 'reset':
        channel.last = frame.offset;
        channel.asked = undefined;
        channel.handlers.reset?.(frame.offset);
        return;
      case 'event': {
        channel.last ??= frame.after;
        if (frame.offset <= channel.last) return;
        if (frame.after !== channel.last) {
          askAgain(frame.channel, channel);
          return;
        }
        channel.last = frame.offset;
        channel.asked = undefined;
        // The channel's payload type is the subscriber's to name (the server's frames for it carry that shape).
        channel.handlers.event({ channel: frame.channel, offset: frame.offset, payload: frame.payload });
        return;
      }
      case 'end':
        channel.last ??= frame.offset;
        if (frame.offset > channel.last) {
          askAgain(frame.channel, channel);
          return;
        }
        finish(frame.channel, channel);
        channel.handlers.end?.(frame.detail);
        return;
      case 'gone':
        finish(frame.channel, channel);
        channel.handlers.gone?.();
        return;
    }
  };

  const onState = (next: RealtimeState): void => {
    const was = state;
    state = next;
    for (const channel of channels.values()) channel.handlers.state?.(next);
    if (next !== 'open' || was === 'open') return;
    for (const [name, channel] of channels) attach(name, channel, channel.last);
    for (const [id, entry] of [...queued]) {
      queued.delete(id);
      link.send(entry.action);
      entry.done();
    }
  };

  const offFrame = link.onFrame(onFrame);
  const offState = link.onState(onState);

  return {
    subscribe<T, E>(name: string, fromOffset: RealtimeOffset | null, handlers: RealtimeHandlers<T, E>) {
      if (channels.has(name)) throw new Error(`realtime transport: '${name}' already has a subscriber`);
      const channel: Channel = {
        handlers,
        last: fromOffset,
        asked: undefined,
        ended: false,
      };
      channels.set(name, channel);
      handlers.state?.(state);
      attach(name, channel, fromOffset);
      return () => {
        if (channels.get(name) !== channel) return;
        channels.delete(name);
        channel.ended = true;
        if (state === 'open') link.detach(name);
      };
    },
    send(action) {
      if (state === 'open') {
        link.send(action);
        return Promise.resolve();
      }
      const kept = queued.get(action.id);
      if (kept !== undefined) return kept.sent;
      let done = (): void => undefined;
      const sent = new Promise<void>((resolve) => {
        done = resolve;
      });
      queued.set(action.id, { action, sent, done });
      return sent;
    },
    offset: (name) => channels.get(name)?.last ?? null,
    dispose() {
      offFrame();
      offState();
      for (const name of [...channels.keys()]) {
        if (state === 'open') link.detach(name);
        channels.delete(name);
      }
      queued.clear();
    },
  };
}
