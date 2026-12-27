/**
 * The keyed feed's focus (moved from the Chat tab's ChatTimeline, one-chat step 13c): focus never falls to <body>
 * when a focused row is virtualized away. It parks on the feed and returns when the row comes back (to the same
 * control when the row has the same shape, ./focus-path.ts); navigation keys bring the row back first. A keyboard move
 * (PageUp/PageDown, Jump to latest, a quote's original) brings its row into view from the row's real box, and chases
 * it while Virtuoso, still holding estimates for rows above (tall rows at 200% text), drops and mounts it again.
 */
import { useCallback, useRef, type RefObject } from 'react';
import type { VirtuosoHandle } from 'react-virtuoso';
import { feedOf, focusLost } from './feed-dom.ts';
import { focusPathOf, focusTargetAt } from './focus-path.ts';

/**
 * How often a keyboard move brings its row back when Virtuoso virtualizes it away under its focus (its size model
 * still estimates rows above: tall rows at 200% text). Each pass measures more rows, so it settles in one or two.
 */
const MOVE_CHASES = 3;
/** Frames a keyboard move's view must hold still, its row not mounted, before the move asks again. */
const MOVE_SETTLE_FRAMES = 3;
/** Frames a keyboard move watches for its row at most (about two seconds). */
const MOVE_WATCH_FRAMES = 120;

export interface FeedFocusDom {
  readonly scrollerRef: RefObject<HTMLElement | null>;
  readonly articlesRef: RefObject<Map<string, HTMLElement>>;
  readonly virtuoso: RefObject<VirtuosoHandle | null>;
  /** The rows' keys as they are now, oldest first (Virtuoso's scroll methods take the position among them). */
  readonly keys: () => readonly string[];
  /** Ends any re-anchoring (a move takes the view somewhere on purpose). */
  readonly stopAnchoring: () => void;
}

export interface FeedFocus {
  /** Focuses the row of `key`, bringing it into view (mounting it first when it is virtualized away). */
  readonly focusRow: (key: string) => void;
  /** Focus to the newest row, or onto the feed until it mounts (never via <body>). */
  readonly focusLatest: (feed: HTMLElement | null) => void;
  /** A row mounted: it takes focus back when a move or a park was waiting for it. */
  readonly rowMounted: (key: string, element: HTMLElement) => void;
  /** A row is about to unmount (before React removes it): focus in it parks on the feed. */
  readonly rowUnmounting: (key: string, element: HTMLElement) => void;
  /** The row a key press continues from: a move still bringing one into view, else the parked one (on the feed). */
  readonly currentRow: (onFeed: boolean) => string | null;
  /** After rows were put before the first: a row being brought back moved, so it is asked for again. */
  readonly refocusPending: () => void;
  /** A user scroll gesture: the user takes the view, so no keyboard target is chased any more. */
  readonly dropFocusChase: () => void;
  /** Focus left the feed: nothing here may take it back. */
  readonly focusLeft: () => void;
}

export function useFeedFocus({ scrollerRef, articlesRef, virtuoso, keys, stopAnchoring }: FeedFocusDom): FeedFocus {
  /** The row whose unmount parked focus on the feed: it takes focus back when it mounts again. */
  const parkedKey = useRef<string | null>(null);
  /** Where in that row focus was (focus-path.ts): the same control takes it back when the row has the same shape. */
  const parkedPath = useRef<readonly number[] | null>(null);
  /**
   * The row a keyboard move (or "Jump to latest") is bringing into view: it takes focus as soon as it mounts —
   * also after Virtuoso dropped and re-mounted it while measuring (tall rows at 200% text). No time limit; it
   * ends when the row got focus, at the next move, at a scroll gesture, or when focus leaves the timeline.
   */
  const pendingFocus = useRef<string | null>(null);
  /**
   * The row the last keyboard move went to. When it unmounts with focus in it before the user did anything else
   * (Virtuoso re-laid out from estimates: no gesture moved the view), the move is not over: it is brought back
   * and refocused (at most MOVE_CHASES times). A scroll gesture, the next move or focus leaving ends it.
   */
  const moveTarget = useRef<{ readonly key: string; chases: number } | null>(null);

  /**
   * Brings a mounted article into view from its real box (not Virtuoso's size model, which still holds
   * estimates for rows it has not measured — with rows taller than the viewport, at 200% text, its
   * `scrollIntoView` can scroll the wrong way and unmount the row it was asked to show): an article that
   * fits is scrolled just into view; a taller one, or one cut off at the top, is aligned with the top, where
   * reading starts.
   */
  const revealArticle = useCallback(
    (element: HTMLElement) => {
      const box = scrollerRef.current;
      if (!box || !element.isConnected) return;
      const view = box.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      if (rect.top < view.top || rect.height > view.height) box.scrollTop += rect.top - view.top;
      else if (rect.bottom > view.bottom) box.scrollTop += rect.bottom - view.bottom;
    },
    [scrollerRef],
  );

  /**
   * A move whose row has not mounted once the view has held still for a few frames asks Virtuoso again (at most
   * MOVE_CHASES times): with tall rows above it still at estimated heights (200% text, a phone), scrollToIndex can
   * land past the row and stop there, the row never mounted and focus parked on the feed. Each ask measures more
   * rows. It ends when the row mounts (pendingFocus is cleared), at the next move, or at a scroll gesture.
   */
  const askAgainUntilMounted = useCallback(
    (key: string) => {
      let frames = 0;
      let still = 0;
      let asks = 0;
      let last = Number.NaN;
      const check = (): void => {
        const element = scrollerRef.current;
        if (pendingFocus.current !== key || moveTarget.current?.key !== key || !element) return;
        const top = element.scrollTop;
        still = top === last ? still + 1 : 0;
        last = top;
        frames += 1;
        if (still >= MOVE_SETTLE_FRAMES) {
          if (asks >= MOVE_CHASES) return;
          asks += 1;
          still = 0;
          const position = keys().indexOf(key);
          if (position >= 0) virtuoso.current?.scrollToIndex({ index: position, align: 'start' });
        }
        if (frames < MOVE_WATCH_FRAMES) requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    },
    [scrollerRef, keys, virtuoso],
  );

  /**
   * Virtuoso's scroll methods take the 0-based position in `data` (unlike `rangeChanged`, which reports indices
   * offset by firstItemIndex).
   */
  const focusRow = useCallback(
    (key: string) => {
      const position = keys().indexOf(key);
      if (position < 0) return;
      // A new target: an older park or chase must not pull focus back to another row later, and a held
      // reading position must not pull the view back from where the move takes it.
      parkedKey.current = null;
      moveTarget.current = { key, chases: 0 };
      stopAnchoring();
      const element = articlesRef.current.get(key);
      if (element) {
        pendingFocus.current = null;
        // An earlier move's scrollToIndex may still be retrying (Virtuoso renews it while rows above are being
        // measured: tall rows at 200% text, a slow machine): it would pull the view back to that row and
        // virtualize this one away under its focus. This move takes over.
        virtuoso.current?.cancelScrollToIndex();
        element.focus({ preventScroll: true });
        revealArticle(element);
        return;
      }
      pendingFocus.current = key;
      virtuoso.current?.scrollToIndex({ index: position, align: 'start' });
      askAgainUntilMounted(key);
    },
    [keys, stopAnchoring, articlesRef, virtuoso, revealArticle, askAgainUntilMounted],
  );

  const focusLatest = useCallback(
    (feed: HTMLElement | null) => {
      const last = keys().at(-1);
      if (last === undefined) return;
      parkedKey.current = null;
      const element = articlesRef.current.get(last);
      if (element) {
        pendingFocus.current = null;
        element.focus({ preventScroll: true });
      } else {
        pendingFocus.current = last;
        feed?.focus({ preventScroll: true });
      }
    },
    [keys, articlesRef],
  );

  const rowMounted = useCallback(
    (key: string, element: HTMLElement) => {
      const feed = feedOf(element);
      const active = document.activeElement;
      // Only while focus is still the timeline's to give (on the feed, a row, or nowhere): never steal it from
      // a control the user moved to meanwhile.
      const focusIsOurs =
        focusLost() || (active instanceof HTMLElement && feed !== null && (active === feed || feed.contains(active)));
      if (pendingFocus.current === key && focusIsOurs) {
        pendingFocus.current = null;
        parkedKey.current = null;
        element.focus({ preventScroll: true });
        // Virtuoso scrolled to where its model put the row (estimates above it): show it where it really is.
        requestAnimationFrame(() => {
          if (document.activeElement === element) revealArticle(element);
        });
      } else if (parkedKey.current === key && feed !== null && active === feed) {
        parkedKey.current = null;
        (focusTargetAt(element, parkedPath.current) ?? element).focus({ preventScroll: true });
        parkedPath.current = null;
      }
    },
    [revealArticle],
  );

  const rowUnmounting = useCallback(
    (key: string, element: HTMLElement) => {
      // Runs before React removes the node: focus moves without ever passing through <body>.
      const parent = feedOf(element);
      if (parent === null || !element.contains(document.activeElement)) return;
      parkedKey.current = key;
      parkedPath.current = focusPathOf(element, document.activeElement);
      parent.focus({ preventScroll: true });
      const move = moveTarget.current;
      if (move?.key === key && move.chases < MOVE_CHASES) {
        move.chases += 1;
        pendingFocus.current = key;
        // After this commit: Virtuoso is mid-render here.
        requestAnimationFrame(() => {
          const position = keys().indexOf(key);
          if (pendingFocus.current === key && position >= 0) {
            virtuoso.current?.scrollToIndex({ index: position, align: 'start' });
          }
        });
      }
    },
    [keys, virtuoso],
  );

  const currentRow = useCallback(
    (onFeed: boolean): string | null => pendingFocus.current ?? (onFeed ? parkedKey.current : null),
    [],
  );

  const refocusPending = useCallback(() => {
    const pending = pendingFocus.current;
    if (pending !== null) focusRow(pending);
  }, [focusRow]);

  const dropFocusChase = useCallback(() => {
    pendingFocus.current = null;
    moveTarget.current = null;
  }, []);

  const focusLeft = useCallback(() => {
    pendingFocus.current = null;
    parkedKey.current = null;
    moveTarget.current = null;
  }, []);

  return {
    focusRow,
    focusLatest,
    rowMounted,
    rowUnmounting,
    currentRow,
    refocusPending,
    dropFocusChase,
    focusLeft,
  };
}
