/**
 * The keyed feed's following and the person's gestures (moved from the Chat tab's ChatTimeline, one-chat step 13c).
 *
 * Follow: ONE mechanism (./follow-store.ts). The sticky flag is cleared only by user gestures (wheel up, upward
 * touch, PageUp/ArrowUp/Home/Shift+Space, scrollbar-thumb pointerdown, an upward scroll within 300 ms of a pointerdown
 * or while the pointer is held, focus moving to older content). It is set again by sending, by "Jump to latest", or
 * by the person moving the view down to the bottom. While sticky, a total-height change pins the scroller once
 * (`scrollTop = scrollHeight`) — observed by the resize observer here in the frame of the change, and by Virtuoso's
 * `totalListHeightChanged` (a frame later, the feed's `pin`) — except under a held pointer or on a hidden page;
 * becoming visible again re-pins. Virtuoso's `followOutput` stays OFF: it follows with scrollToIndex, which retries
 * for as long as the list keeps changing — through a whole streaming reply — and so overrides a user who scrolls up
 * meanwhile.
 *
 * Also here: the render gate's wiring (a streaming row holds still while the person scrolls up, ./render-gate.ts) and
 * its other half, the upward-compensation guard; the keys (PageUp/PageDown between rows, Ctrl+Home and Ctrl+End out
 * of the feed); and the report of focus entering or leaving the header above the feed.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type RefObject } from 'react';
import type { FollowStore } from './follow-store.ts';
import {
  AT_BOTTOM_THRESHOLD,
  focusLost,
  isEditable,
  isNavigationKey,
  POINTER_SCROLL_WINDOW_MS,
  USER_SCROLL_WINDOW_MS,
  type GestureState,
  type ScrollerHandlers,
} from './feed-dom.ts';
import type { FeedAnchor } from './use-feed-anchor.ts';
import type { FeedFocus } from './use-feed-focus.ts';

/** What the feed asks of its render gate (./render-gate.ts › RenderGate). */
export interface FeedGate {
  readonly held: boolean;
  setScrolling(scrolling: boolean): void;
  activity(): void;
  release(): void;
}

export interface FeedFollowOptions {
  readonly follow: FollowStore;
  readonly gate: FeedGate;
  readonly scrollerRef: RefObject<HTMLElement | null>;
  readonly feedRef: RefObject<HTMLDivElement | null>;
  readonly articlesRef: RefObject<Map<string, HTMLElement>>;
  readonly gestureRef: RefObject<GestureState>;
  /** The header above the feed (the history's edge): focus entering or leaving it is reported. */
  readonly headerRef: RefObject<HTMLElement | null>;
  readonly anchor: Pick<
    FeedAnchor,
    'scheduleAnchorCapture' | 'keepAnchor' | 'holdAnchorFrame' | 'endHold' | 'stopAnchoring'
  >;
  readonly focus: Pick<FeedFocus, 'focusRow' | 'currentRow' | 'dropFocusChase' | 'focusLeft'>;
  /** The rows' keys as they are now, oldest first. */
  readonly keys: () => readonly string[];
  /** The view may have settled where it opens (the paging trigger waits for it). */
  readonly notePositioned: () => void;
  /** Ctrl+Home: focus what comes before the feed. */
  readonly onExitStart: () => void;
  /** Ctrl+End: focus what comes after the feed (the composer). */
  readonly onExitEnd: () => void;
  /** Focus entered (true) or left (false) the header. */
  readonly onHeaderFocus?: ((inside: boolean) => void) | undefined;
}

export interface FeedFollow {
  /** The view to the bottom, once (not on a hidden page, not under a held pointer). */
  readonly pin: () => void;
  /** Virtuoso's `isScrolling`: the render gate holds while the person scrolls a view that does not follow. */
  readonly onScrolling: (scrolling: boolean) => void;
  /** The scroller's handlers (for its own DOM's events only: wrap them with `ownEvents`). */
  readonly handlers: ScrollerHandlers;
  /** A row mounted or unmounted: the upward-compensation guard watches its size. */
  readonly observeRow: (element: HTMLElement) => void;
  readonly unobserveRow: (element: HTMLElement) => void;
}

export function useFeedFollow(options: FeedFollowOptions): FeedFollow {
  const {
    follow,
    gate,
    scrollerRef,
    feedRef,
    articlesRef,
    gestureRef,
    headerRef,
    anchor,
    focus,
    keys,
    notePositioned,
  } = options;
  const { scheduleAnchorCapture, keepAnchor, holdAnchorFrame, endHold, stopAnchoring } = anchor;
  const { focusRow, currentRow, dropFocusChase, focusLeft } = focus;
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  /** Records user input on the scroller; an upward input starts (or continues) an upward gesture at `top`. */
  const noteInput = useCallback(
    (direction: 'up' | 'down' | 'any', top: number) => {
      const current = gestureRef.current;
      const continuing = current.inputDirection === 'up' && direction === 'up' && current.gestureTop !== Infinity;
      current.inputAt = performance.now();
      current.inputDirection = direction;
      current.scrollTop = top;
      current.gestureTop =
        direction !== 'up' ? Number.POSITIVE_INFINITY : continuing ? Math.min(current.gestureTop, top) : top;
    },
    [gestureRef],
  );

  const pin = useCallback(() => {
    // A hidden page does no layout work (browsers do not render it); becoming visible re-pins. A pointer held
    // on the scroller (a scrollbar drag, a text selection) is the user's: the view does not move under it.
    if (document.visibilityState === 'hidden' || gestureRef.current.pointerHeld) return;
    const element = scrollerRef.current;
    if (element && element.scrollHeight - element.scrollTop - element.clientHeight > 0) {
      element.scrollTop = element.scrollHeight;
      gestureRef.current.scrollTop = element.scrollTop;
    }
  }, [gestureRef, scrollerRef]);

  const unstick = useCallback(() => {
    follow.setSticky(false);
  }, [follow]);

  const onScrolling = useCallback(
    (scrolling: boolean) => {
      gate.setScrolling(scrolling && !follow.isSticky());
    },
    [gate, follow],
  );

  useEffect(() => {
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible' && follow.isSticky()) requestAnimationFrame(pin);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [follow, pin]);

  // The pointer is released anywhere (a scrollbar drag often ends outside the scroller).
  useEffect(() => {
    const release = (): void => {
      if (!gestureRef.current.pointerHeld) return;
      gestureRef.current.pointerHeld = false;
      if (follow.isSticky()) pin();
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [follow, pin, gestureRef]);

  // Following again (send, Jump to latest, back at the bottom) releases a held streaming render at once.
  useEffect(
    () =>
      follow.subscribe(() => {
        if (follow.isSticky()) gate.release();
      }),
    [follow, gate],
  );

  /** Whether focus is in the header, as last reported to the owner. */
  const headerFocused = useRef(false);
  /** Reports focus entering or leaving the header (from the scroller's focusin/focusout). */
  const noteHeaderFocus = useCallback(
    (focused: Node | null) => {
      const inside = focused !== null && headerRef.current?.contains(focused) === true;
      if (inside === headerFocused.current) return;
      headerFocused.current = inside;
      latest.current.onHeaderFocus?.(inside);
    },
    [headerRef],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
      const upward =
        event.key === 'PageUp' ||
        event.key === 'ArrowUp' ||
        event.key === 'Home' ||
        (event.key === ' ' && event.shiftKey);
      const downward =
        event.key === 'PageDown' ||
        event.key === 'ArrowDown' ||
        event.key === 'End' ||
        (event.key === ' ' && !event.shiftKey);
      // Space on a button activates it ("Load earlier", Retry, a message action): not a scroll.
      const activates = event.key === ' ' && target.closest('button') !== null;
      if ((upward || downward) && !activates) noteInput(upward ? 'up' : 'down', event.currentTarget.scrollTop);
      if (plain && upward && !activates && !isEditable(target)) unstick();

      const ctrlOnly = event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
      if (ctrlOnly && event.key === 'Home') {
        event.preventDefault();
        latest.current.onExitStart();
        return;
      }
      if (ctrlOnly && event.key === 'End') {
        event.preventDefault();
        latest.current.onExitEnd();
        return;
      }
      if (!plain || event.shiftKey) return;
      // The row the user is on, for the keys below: the one a move is still bringing into view (a key
      // pressed before it mounted continues from there), else the parked one when focus is parked on the
      // feed (its row was virtualized away), else the focused article.
      const onFeed = target === feedRef.current;
      const current = currentRow(onFeed);
      // Arrow keys on the parked feed bring that row back; PageUp/PageDown move on from it, so no key press is
      // spent getting it back.
      if (
        onFeed &&
        current !== null &&
        isNavigationKey(event.key) &&
        event.key !== 'PageUp' &&
        event.key !== 'PageDown'
      ) {
        event.preventDefault();
        focusRow(current);
        return;
      }
      if (event.key !== 'PageUp' && event.key !== 'PageDown') return;
      const fromKey = current ?? target.closest<HTMLElement>('article[data-key]')?.dataset['key'];
      if (fromKey === undefined) return;
      event.preventDefault();
      const ids = keys();
      const position = ids.indexOf(fromKey);
      const next = ids[event.key === 'PageDown' ? position + 1 : Math.max(0, position - 1)];
      if (next !== undefined) focusRow(next);
    },
    [unstick, focusRow, noteInput, currentRow, feedRef, keys],
  );

  const handlers = useMemo<ScrollerHandlers>(
    () => ({
      onWheel: (event) => {
        noteInput(event.deltaY < 0 ? 'up' : 'down', event.currentTarget.scrollTop);
        dropFocusChase();
        if (event.deltaY >= 0) return;
        unstick();
        gate.activity();
      },
      onTouchStart: (event) => {
        gestureRef.current.touchY = event.touches[0]?.clientY ?? 0;
        gestureRef.current.inputAt = performance.now();
      },
      onTouchMove: (event) => {
        const y = event.touches[0]?.clientY ?? gestureRef.current.touchY;
        // The finger moving down drags the content down: towards older messages.
        const upward = y > gestureRef.current.touchY;
        noteInput(upward ? 'up' : 'down', event.currentTarget.scrollTop);
        dropFocusChase();
        if (upward) unstick();
        gestureRef.current.touchY = y;
      },
      onPointerDown: (event) => {
        noteInput('any', event.currentTarget.scrollTop);
        gestureRef.current.pointerAt = gestureRef.current.inputAt;
        gestureRef.current.pointerHeld = true;
        // A drag moves the view from where it was grabbed. A pin made since the last scroll event (its event not
        // dispatched yet) would otherwise make the drag's first upward event, coalesced with it, read as a move
        // down: following would stay on and pin the view back to the bottom on release.
        gestureRef.current.scrollTop = event.currentTarget.scrollTop;
        const element = event.currentTarget;
        const gutter = element.offsetWidth - element.clientWidth;
        if (gutter <= 0) return;
        const rect = element.getBoundingClientRect();
        const rtl = getComputedStyle(element).direction === 'rtl';
        if (rtl ? event.clientX < rect.left + gutter : event.clientX > rect.right - gutter) {
          dropFocusChase();
          unstick();
        }
      },
      onScroll: (event) => {
        const element = event.currentTarget;
        const top = element.scrollTop;
        const recorded = gestureRef.current;
        if (top < recorded.scrollTop) {
          if (recorded.pointerHeld || performance.now() - recorded.pointerAt < POINTER_SCROLL_WINDOW_MS) unstick();
          if (!follow.isSticky()) gate.activity();
          recorded.gestureTop = Math.min(recorded.gestureTop, top);
        }
        // Following resumes only when the USER moves the view down to the bottom (wheel, touch, keys, a
        // scrollbar drag) — not from Virtuoso's at-bottom signal (debounced: it can report the bottom after
        // the user started scrolling up), and not from programmatic scrolls such as a prepend's
        // compensation, which moves scrollTop down while the view stays where it is.
        // The input must also have asked to go down: right after a wheel UP, a coalesced scroll event can show
        // a net downward move (Virtuoso's compensation outweighing the gesture) while still at the bottom.
        const userScroll =
          recorded.pointerHeld ||
          (performance.now() - recorded.inputAt < USER_SCROLL_WINDOW_MS && recorded.inputDirection !== 'up');
        if (top > recorded.scrollTop && userScroll && !follow.isSticky()) {
          const remaining = element.scrollHeight - top - element.clientHeight;
          if (remaining <= AT_BOTTOM_THRESHOLD) follow.setSticky(true);
        }
        recorded.scrollTop = top;
        scheduleAnchorCapture();
        notePositioned();
      },
      onKeyDown,
      onFocus: (event) => {
        // Focus moving to older content (Tab to "Load earlier" or a Retry, a message's controls): the user is
        // reading there, and following would pull the focused element out of view. Focus parked on the feed,
        // or on the newest message (e.g. "Jump to latest"), keeps following.
        const target = event.target as HTMLElement;
        noteHeaderFocus(target);
        if (target === feedRef.current) return;
        const article = target.closest<HTMLElement>('article[data-key]');
        if (article?.dataset['key'] === keys().at(-1)) return;
        unstick();
      },
      onBlur: (event) => {
        // Focus left the timeline (Tab to the composer, a click elsewhere): nothing here may take it back.
        const next = event.relatedTarget;
        noteHeaderFocus(next instanceof Node ? next : null);
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        // The focused node is being removed: parking (./use-feed-focus.ts) or the native listener below handles it.
        if (next === null && focusLost()) return;
        focusLeft();
      },
    }),
    [
      unstick,
      follow,
      gate,
      gestureRef,
      feedRef,
      keys,
      noteInput,
      scheduleAnchorCapture,
      onKeyDown,
      dropFocusChase,
      focusLeft,
      notePositioned,
      noteHeaderFocus,
    ],
  );

  // One observer for the scroller (its width: re-anchor; its height: a pinned view stays pinned) and the
  // feed (its height grows with a streaming reply, and with the rows a prepend mounts). Observers run after
  // layout and before paint, so a pin (or a held anchor) written here is painted in the same frame as the
  // growth — Virtuoso's own size handling (and with it `totalListHeightChanged`) runs one animation frame
  // later.
  useEffect(() => {
    const element = scrollerRef.current;
    const list = feedRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    let width = element.clientWidth;
    const observer = new ResizeObserver((entries) => {
      notePositioned();
      if (follow.isSticky()) {
        pin();
        width = element.clientWidth;
        return;
      }
      holdAnchorFrame();
      if (!entries.some((entry) => entry.target === element)) return;
      const widthChanged = element.clientWidth !== width;
      width = element.clientWidth;
      if (widthChanged) {
        endHold();
        keepAnchor();
      }
    });
    observer.observe(element);
    if (list) observer.observe(list);
    return () => {
      observer.disconnect();
      stopAnchoring();
    };
  }, [scrollerRef, feedRef, follow, pin, keepAnchor, holdAnchorFrame, endHold, stopAnchoring, notePositioned]);

  // A control that leaves a row that stays (a failed reply's Retry, once pressed): focus goes to that row, never to
  // <body>. Natively: React hands no event to a node it is removing. (A whole row that leaves parks focus on the feed
  // before it goes: ./use-feed-focus.ts.) A control that only lost focus (a click on the page) is still there.
  useEffect(() => {
    const onFocusOut = (event: FocusEvent): void => {
      const control = event.target;
      if (event.relatedTarget !== null || !(control instanceof Element)) return;
      if (scrollerRef.current?.contains(control) !== true) return;
      const row = control.closest<HTMLElement>('article[data-key]');
      if (row === null || row === control) return;
      queueMicrotask(() => {
        if (!control.isConnected && row.isConnected && focusLost()) row.focus({ preventScroll: true });
      });
    };
    document.addEventListener('focusout', onFocusOut, true);
    return () => {
      document.removeEventListener('focusout', onFocusOut, true);
    };
  }, [scrollerRef]);

  /** Watches the streaming article's resizes (see the compensation guard below). */
  const guardObserver = useRef<ResizeObserver | null>(null);

  // Upward-compensation guard (the render gate's other half). A reply that grew just BEFORE the user started
  // scrolling up is measured by Virtuoso one animation frame later — when its scroll direction is already
  // "up" — and "compensated" as if a row above had grown: the view jumps down against the gesture. When the
  // streaming article resizes during an upward gesture, the view is put back to the lowest point the gesture
  // reached, before the frame is painted: checked in this observer's callback (it runs after the frame's
  // animation callbacks, where Virtuoso compensates) and once more in the next animation frame (engines order
  // those callbacks differently). Only for the streaming article (aria-busy) and only during an upward
  // gesture: Virtuoso's compensation for rows above (mounted and measured as they scroll into view) is
  // legitimate and left alone. The same observer sees every article mount (its first observation), so a held
  // prepend anchor (./use-feed-anchor.ts) is held here too, in the frame the new rows are measured.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    let frame: number | null = null;
    const check = (): void => {
      const element = scrollerRef.current;
      const current = gestureRef.current;
      if (!element) return;
      if (follow.isSticky() || !gate.held || current.inputDirection !== 'up') {
        current.gestureTop = Number.POSITIVE_INFINITY;
        return;
      }
      if (element.scrollTop > current.gestureTop + 0.5) element.scrollTop = current.gestureTop;
      else current.gestureTop = element.scrollTop;
    };
    const observer = new ResizeObserver((entries) => {
      holdAnchorFrame();
      // Watched whatever the follow state: the growth may predate the gesture (it usually does).
      if (!entries.some((entry) => entry.target.getAttribute('aria-busy') === 'true')) return;
      check();
      frame ??= requestAnimationFrame(() => {
        frame = null;
        check();
      });
    });
    guardObserver.current = observer;
    for (const article of articlesRef.current.values()) observer.observe(article);
    return () => {
      observer.disconnect();
      guardObserver.current = null;
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [scrollerRef, gestureRef, articlesRef, follow, gate, holdAnchorFrame]);

  const observeRow = useCallback((element: HTMLElement) => {
    guardObserver.current?.observe(element);
  }, []);
  const unobserveRow = useCallback((element: HTMLElement) => {
    guardObserver.current?.unobserve(element);
  }, []);

  return { pin, onScrolling, handlers, observeRow, unobserveRow };
}
