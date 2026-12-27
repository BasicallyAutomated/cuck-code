/**
 * `?message=<id>` on an open conversation (where a `message` deep link lands, capability `reach.deepLinks`): once the
 * message is in the loaded timeline it is brought into view and focused (the timeline's `reveal`), and the param
 * leaves the URL (replace). A message outside the loaded history is not fetched: the conversation opens at its
 * latest, as without the param (loading around a message is docs/backlog.md › Deep links).
 */
import { useEffect, type RefObject } from 'react';
import { useSearchParams } from 'react-router';
import { MESSAGE_PARAM } from './navigation.ts';
import type { TimelineIndex } from './state/timeline-index.ts';
import type { ChatTimelineHandle } from './timeline/ChatTimeline.tsx';
import { useUpdateSearchParams } from '../../app/url-search.ts';

export function useMessageLink(index: TimelineIndex, timeline: RefObject<ChatTimelineHandle | null>): void {
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  const messageId = params.get(MESSAGE_PARAM);

  useEffect(() => {
    if (messageId === null) return undefined;
    const tryReveal = (): boolean => {
      const slot = index.slotOf(messageId);
      if (slot === undefined || timeline.current === null) return false;
      timeline.current.reveal(slot);
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete(MESSAGE_PARAM);
          return next;
        },
        { replace: true },
      );
      return true;
    };
    if (tryReveal()) return undefined;
    const unsubscribe = index.subscribe(() => {
      if (tryReveal()) unsubscribe();
    });
    return unsubscribe;
  }, [messageId, index, timeline, setParams]);
}

/** Builds without deep links: the param means nothing. */
export function useInertMessageLink(_index: TimelineIndex, _timeline: RefObject<ChatTimelineHandle | null>): void {
  // Intentionally empty: the switch is off.
}
