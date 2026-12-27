/**
 * Tells a person's open pages that their chat strip changed (./chat-strip.ts): a realtime `resource.changed` for
 * `CODE_CHATS_RESOURCE`, to that person only. A hint, never a payload: the page asks `listCodeChatStrip` again.
 *
 * Coalesced per person: the first change in a window sends one hint at its end (`HINT_WINDOW_MS`), however many
 * changes arrive meanwhile (a reply's steps, a sync of many turns), so a busy session costs a page at most one read
 * per window and never a storm. Callers are synchronous and never wait; a failed publish is logged.
 *
 * What sends one: a session's status or title changing and a turn ending (./store.ts), a card starting or stopping to
 * wait on the person (./live.ts › onWaitingChanged, wired in ./module.ts), and the person marking a session seen.
 */
import { CODE_CHATS_RESOURCE } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';

/** One hint per person per window at most. */
export const HINT_WINDOW_MS = 750;

const scheduled = new WeakMap<AppServices, Set<string>>();

export function hintChatStrip(services: AppServices, userId: string): void {
  let waiting = scheduled.get(services);
  if (waiting === undefined) {
    waiting = new Set();
    scheduled.set(services, waiting);
  }
  if (waiting.has(userId)) return;
  waiting.add(userId);
  const held = waiting;
  setTimeout(() => {
    held.delete(userId);
    void services.hooks
      .publishRealtime(services.db, { users: [userId] }, { type: 'resource.changed', resource: CODE_CHATS_RESOURCE })
      .catch((error: unknown) => {
        services.log.warn({ err: error }, 'sessions: a chat strip hint was not published');
      });
  }, HINT_WINDOW_MS).unref();
}
