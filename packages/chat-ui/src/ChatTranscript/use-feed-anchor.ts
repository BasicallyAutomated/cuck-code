/**
 * The keyed feed's re-anchoring (moved from the Chat tab's ChatTimeline, one-chat step 13c): it remembers the first
 * visible row while the view scrolls, and puts it back where it was after re-measures Virtuoso leaves to us.
 *
 *  - `keepAnchor`: a width change (rows re-wrap) and the rows a prepend mounts above the view during a scroll
 *    gesture. Virtuoso compensates some of these itself — one animation frame after measuring, later than this
 *    check within that frame — and not others (it compensates measured differences above the view only while it
 *    considers the user to be scrolling up). So a drift is corrected only once it has held for a whole frame:
 *    Virtuoso had its chance and did not take it. Correcting a drift Virtuoso is about to compensate would move the
 *    view twice. The check runs until the anchor row has stayed put for a few frames, and stops at the user's next
 *    scroll input.
 *  - the hold (`startHold`, `holdAnchorFrame`): a prepend no scroll gesture accompanies ("Load earlier", Retry,
 *    buffering while the reader sits still). Virtuoso does not compensate it (it does only while the user scrolls
 *    up), so the reading position is held here, without a single frame painted out of place. The new rows mount at
 *    estimated heights and are measured in the frame they mount; Virtuoso takes the measured sizes into its model
 *    only in the NEXT frame (an animation callback). A scroll correction in the first frame would be read by
 *    Virtuoso against stale sizes (it would then render the wrong rows), so:
 *      - in the measuring frame, the feed's resize observers (notified after Virtuoso's) hold the rows visually:
 *        the feed is translated by the drift, before paint;
 *      - in the next frame, right after Virtuoso's own callback (ours is requested later, from the observer), the
 *        translation is dropped and the drift becomes a scroll correction that agrees with Virtuoso's model — minus
 *        whatever Virtuoso scrolled by itself meanwhile (it does compensate when it still considers the view to be
 *        moving up). Virtuoso renders the rows of its own compensation only when it sees the scroll; when the
 *        anchor row is missing for that reason, a scroll event makes it render them now, in this frame.
 *    Rows mounted by that correction are held the same way. The hold ends once nothing moved for a while, at the
 *    user's next scroll input, or when the view follows the newest message again.
 *
 * Rows are the feed's `article[data-key]` elements.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { FollowStore } from './follow-store.ts';
import { USER_SCROLL_WINDOW_MS, type GestureState } from './feed-dom.ts';

/** Frames the anchor row must stay put before re-anchoring stops (rows above may still be re-measuring). */
const ANCHOR_SETTLE_FRAMES = 3;
/** Frames re-anchoring watches at most (about half a second). */
const ANCHOR_MAX_FRAMES = 30;
/** A held prepend anchor stays held this long after its last correction (ms)... */
const ANCHOR_HOLD_MS = 500;
/**
 * ...and for at least this many painted frames: a page that paints a few frames a second (a slow or loaded device)
 * may not even have mounted the new rows within ANCHOR_HOLD_MS, and a hold that lapsed by then leaves them at
 * Virtuoso's estimated heights, the reader's place gone. At 60 fps this ends well within the time.
 */
const ANCHOR_HOLD_MIN_FRAMES = 12;

/** What the anchoring reads: the scroller, the feed, the mounted rows, the person's input and the follow flag. */
export interface FeedAnchorDom {
  readonly scrollerRef: RefObject<HTMLElement | null>;
  readonly feedRef: RefObject<HTMLDivElement | null>;
  readonly articlesRef: RefObject<Map<string, HTMLElement>>;
  readonly gestureRef: RefObject<GestureState>;
  readonly follow: FollowStore;
}

export interface FeedAnchor {
  /** Re-captures the anchor in the next frame (every scroll event). */
  readonly scheduleAnchorCapture: () => void;
  /** Restores the anchor across a re-measure (a width change). */
  readonly keepAnchor: () => void;
  /** Rows are about to be put before the first: keep the reader's row where it is. */
  readonly onPrepend: () => void;
  /** From the feed's resize observers (after Virtuoso's, before paint): hold a prepend's rows visually. */
  readonly holdAnchorFrame: () => void;
  readonly endHold: () => void;
  /** Ends any re-anchoring: a keyboard move (or Jump to latest) takes the view somewhere on purpose. */
  readonly stopAnchoring: () => void;
}

export function useFeedAnchor({ scrollerRef, feedRef, articlesRef, gestureRef, follow }: FeedAnchorDom): FeedAnchor {
  /** The first visible row and its offset from the scroller's top, as last captured. */
  const anchor = useRef<{ readonly key: string; readonly offset: number } | null>(null);
  const captureFrame = useRef<number | null>(null);
  /** An anchor check is running: scroll events it causes do not re-capture the anchor. */
  const restoring = useRef(false);
  /** The running `keepAnchor` check. */
  const anchorFrame = useRef<number | null>(null);
  /** A prepend's reading position being held (see `startHold` and the comment above `heldDrift`). */
  const hold = useRef<{
    readonly startedAt: number;
    until: number;
    /** The drift the translation holds (px). */
    shift: number;
    /** scrollTop when the translation was applied: Virtuoso's own compensation is measured against it. */
    scrollTop: number;
    fix: number | null;
    /** Frames painted since the hold started or was last renewed, and the callback counting them. */
    frames: number;
    ticker: number | null;
  } | null>(null);

  const endHold = useCallback(() => {
    const current = hold.current;
    if (!current) return;
    if (current.fix !== null) cancelAnimationFrame(current.fix);
    if (current.ticker !== null) cancelAnimationFrame(current.ticker);
    if (feedRef.current) feedRef.current.style.translate = '';
    hold.current = null;
    restoring.current = false;
  }, [feedRef]);

  const stopAnchoring = useCallback(() => {
    endHold();
    if (anchorFrame.current !== null) cancelAnimationFrame(anchorFrame.current);
    anchorFrame.current = null;
    restoring.current = false;
  }, [endHold]);

  /** The first article reaching into the view and its offset from the scroller's top (DOM as it is now). */
  const readAnchor = useCallback((): { readonly key: string; readonly offset: number } | null => {
    const element = scrollerRef.current;
    if (!element) return null;
    const top = element.getBoundingClientRect().top;
    for (const article of element.querySelectorAll<HTMLElement>('article[data-key]')) {
      const rect = article.getBoundingClientRect();
      if (rect.bottom > top) {
        const key = article.dataset['key'];
        return key === undefined ? null : { key, offset: rect.top - top };
      }
    }
    return null;
  }, [scrollerRef]);

  const captureAnchor = useCallback(() => {
    captureFrame.current = null;
    if (restoring.current) return;
    const found = readAnchor();
    if (found) anchor.current = found;
  }, [readAnchor]);

  const scheduleAnchorCapture = useCallback(() => {
    captureFrame.current ??= requestAnimationFrame(captureAnchor);
  }, [captureAnchor]);

  const keepAnchor = useCallback(() => {
    if (follow.isSticky() || anchor.current === null) return;
    restoring.current = true;
    if (anchorFrame.current !== null) cancelAnimationFrame(anchorFrame.current);
    const startedAt = performance.now();
    let previous: number | null = null;
    let still = 0;
    const run = (frame: number): void => {
      anchorFrame.current = null;
      const element = scrollerRef.current;
      const saved = anchor.current;
      const target = saved ? articlesRef.current.get(saved.key) : undefined;
      if (!element || !saved || !target || follow.isSticky() || gestureRef.current.inputAt > startedAt) {
        restoring.current = false;
        return;
      }
      const delta = target.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.offset;
      if (Math.abs(delta) < 0.5) {
        still += 1;
        previous = null;
      } else if (previous !== null && Math.abs(delta - previous) < 0.5) {
        element.scrollTop += delta;
        still = 0;
        previous = null;
      } else {
        still = 0;
        previous = delta;
      }
      if (still < ANCHOR_SETTLE_FRAMES && frame < ANCHOR_MAX_FRAMES) {
        anchorFrame.current = requestAnimationFrame(() => {
          run(frame + 1);
        });
      } else {
        restoring.current = false;
      }
    };
    anchorFrame.current = requestAnimationFrame(() => {
      run(0);
    });
  }, [follow, scrollerRef, articlesRef, gestureRef]);

  /** The held anchor row's distance from where it belongs (without our own translation), or null. */
  const heldDrift = useCallback((): number | null => {
    const current = hold.current;
    const element = scrollerRef.current;
    const saved = anchor.current;
    const target = saved ? articlesRef.current.get(saved.key) : undefined;
    if (!current || !element || !saved || !target) return null;
    return target.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.offset + current.shift;
  }, [scrollerRef, articlesRef]);

  const holdActive = useCallback((): boolean => {
    const current = hold.current;
    if (!current) return false;
    const lapsed = performance.now() > current.until && current.frames >= ANCHOR_HOLD_MIN_FRAMES;
    if (follow.isSticky() || gestureRef.current.inputAt > current.startedAt || lapsed) {
      endHold();
      return false;
    }
    return true;
  }, [follow, gestureRef, endHold]);

  /** Second half: after Virtuoso's frame callback, the visual hold becomes a scroll correction. */
  const settleHold = useCallback(() => {
    const current = hold.current;
    if (!current) return;
    current.fix = null;
    if (!holdActive()) return;
    const element = scrollerRef.current;
    if (!element) return;
    const shift = current.shift;
    current.shift = 0;
    if (feedRef.current) feedRef.current.style.translate = '';
    const measured = heldDrift();
    const drift = measured ?? shift - (element.scrollTop - current.scrollTop);
    if (Math.abs(drift) >= 0.5) {
      element.scrollTop += drift;
      current.until = performance.now() + ANCHOR_HOLD_MS;
      current.frames = 0;
    }
    current.scrollTop = element.scrollTop;
    // Virtuoso's rows lag its own compensation by a frame: have it render them for where the view is now.
    if (measured === null) element.dispatchEvent(new Event('scroll'));
  }, [holdActive, heldDrift, scrollerRef, feedRef]);

  const holdAnchorFrame = useCallback(() => {
    const current = hold.current;
    if (!current || !holdActive()) return;
    const drift = heldDrift();
    if (drift !== null) {
      current.shift = Math.abs(drift) < 0.5 ? 0 : drift;
      current.scrollTop = scrollerRef.current?.scrollTop ?? 0;
      if (feedRef.current) feedRef.current.style.translate = current.shift === 0 ? '' : `0 ${String(-current.shift)}px`;
    }
    current.fix ??= requestAnimationFrame(settleHold);
  }, [holdActive, heldDrift, settleHold, scrollerRef, feedRef]);

  const startHold = useCallback(() => {
    endHold();
    if (follow.isSticky() || anchor.current === null) return;
    if (anchorFrame.current !== null) cancelAnimationFrame(anchorFrame.current);
    restoring.current = true;
    const now = performance.now();
    const held = {
      startedAt: now,
      until: now + ANCHOR_HOLD_MS,
      shift: 0,
      scrollTop: scrollerRef.current?.scrollTop ?? 0,
      fix: null,
      frames: 0,
      ticker: null as number | null,
    };
    hold.current = held;
    // Counts the frames (and ends a lapsed hold even when no row is measured any more).
    const tick = (): void => {
      if (hold.current !== held) return;
      held.frames += 1;
      held.ticker = holdActive() ? requestAnimationFrame(tick) : null;
    };
    held.ticker = requestAnimationFrame(tick);
  }, [follow, endHold, holdActive, scrollerRef]);

  const onPrepend = useCallback(() => {
    // The rows are in the host's list, not yet in the DOM (React renders them in a microtask): the anchor read now
    // is where the reader is. A prepend during a scroll gesture is Virtuoso's to compensate.
    const now = performance.now();
    const gesturing = gestureRef.current.pointerHeld || now - gestureRef.current.inputAt < USER_SCROLL_WINDOW_MS;
    const found = gesturing ? null : readAnchor();
    if (found) {
      anchor.current = found;
      startHold();
    } else {
      keepAnchor();
    }
  }, [gestureRef, readAnchor, startHold, keepAnchor]);

  useEffect(
    () => () => {
      if (captureFrame.current !== null) cancelAnimationFrame(captureFrame.current);
      if (anchorFrame.current !== null) cancelAnimationFrame(anchorFrame.current);
      endHold();
    },
    [endHold],
  );

  return { scheduleAnchorCapture, keepAnchor, onPrepend, holdAnchorFrame, endHold, stopAnchoring };
}
