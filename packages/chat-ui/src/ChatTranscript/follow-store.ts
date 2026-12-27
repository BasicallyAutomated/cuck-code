/**
 * A transcript's ONE follow mechanism (ChatTranscript, the Chat tab's ChatTimeline): a "sticky" flag in a tiny external
 * store.
 *
 *  - Sticky means "keep the newest content in view". It is set by the user returning to the bottom (or Jump to
 *    latest, or sending a message) and cleared ONLY by user gestures that move the view up — never by a
 *    programmatic scroll, a re-measure or a prepend.
 *  - While sticky the transcript pins on height changes (see ChatTranscript, ChatTimeline); nothing else re-pins.
 *  - Only "Jump to latest" subscribes to it; the timeline itself reads it imperatively, so flipping it
 *    re-renders that one button and nothing else.
 */
type Listener = () => void;

export interface FollowStore {
  readonly isSticky: () => boolean;
  readonly setSticky: (sticky: boolean) => void;
  readonly subscribe: (listener: Listener) => () => void;
}

export function createFollowStore(initial = true): FollowStore {
  let sticky = initial;
  const listeners = new Set<Listener>();
  return {
    isSticky: () => sticky,
    setSticky(next) {
      if (next === sticky) return;
      sticky = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
