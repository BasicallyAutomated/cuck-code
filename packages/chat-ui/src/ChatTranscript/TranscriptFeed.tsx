/**
 * TranscriptFeed — the transcript engine's keyed form (one-chat step 13c: the Chat tab's timeline engine, moved here
 * from src/features/chat/timeline/ChatTimeline.tsx so every chat runs on one engine). The host gives the rows' keys
 * and draws each row's `<article>`; the engine virtualizes them, follows the newest one, keeps the reader's place and
 * keeps focus. Hosts that hand over their rows as children use ChatTranscript (./ChatTranscript.tsx).
 *
 * Virtuoso wiring
 *  - `data` = the rows' keys (changes on membership changes only, never per token), `computeItemKey` = the key,
 *    `firstItemIndex = 1e6 − rows prepended` (prepends keep the anchor), `initialTopMostItemIndex` = the last row
 *    aligned to the end, `alignToBottom` for short threads.
 *  - Module-scope parts (Virtuoso remounts a part whose type changes): Scroller = the UI library's
 *    ScrollAreaViewport, List = the APG feed (`role=feed`, named `label`, `aria-busy` while `busy`), Item = the host's
 *    `Row` (one `<article data-key>` per row: its ref is `articleRef`, Virtuoso's attributes `itemProps`), Header =
 *    the host's `header` (the history's edge: keep its height constant). The `context` object is memoized, so the
 *    parts re-render only when what they show changes.
 *  - Overscan: `increaseViewportBy {top: 800, bottom: 400}` — "only the visible rows", read generously enough that
 *    scrolling never reveals an unrendered row.
 *
 * Paging: ONE trigger, on `rangeChanged` (and again after every prepend, until the buffer is full): `onStartNear`
 * when fewer than `prefetch.rows` rows or `prefetch.viewports` viewports of content are above the view. It is
 * evaluated only once the view has settled on the newest row (or the user has moved it): while Virtuoso is still
 * positioning a freshly mounted transcript, scrollTop and the range say nothing about where the reader is.
 *
 * Follow, gestures and keys: ./use-feed-follow.ts. Re-anchoring (width change, prepend hold): ./use-feed-anchor.ts.
 * Focus never falls to <body> when a focused row is virtualized away: ./use-feed-focus.ts. A row that is still
 * growing (a streaming reply) carries `aria-busy="true"`: the upward-compensation guard watches it.
 *
 * Glide-in: a row that arrives while the transcript is on screen (`arrivedAt` at most GLIDE_WINDOW_MS before its
 * article first mounts, once the view has settled) mounts with `glide`, once. Nothing else glides: rows of a
 * transcript that is still settling (Virtuoso keeps it hidden and may mount a row twice meanwhile), rows virtualized
 * away and back, history pages, a row that arrived while the reader was far up, a transcript opened again later.
 */
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import {
  Virtuoso,
  type Components,
  type ItemProps,
  type ListProps,
  type ListRange,
  type ScrollerProps,
  type VirtuosoHandle,
} from 'react-virtuoso';
import { ScrollAreaViewport } from '@cuckcode/ui/internal/ScrollArea/ScrollAreaViewport.tsx';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import type { FollowStore } from './follow-store.ts';
import {
  AT_BOTTOM_THRESHOLD,
  initialGesture,
  ownEvents,
  type GestureState,
  type ScrollerHandlers,
} from './feed-dom.ts';
import { useFeedAnchor } from './use-feed-anchor.ts';
import { useFeedFocus } from './use-feed-focus.ts';
import { useFeedFollow, type FeedGate } from './use-feed-follow.ts';
import styles from './TranscriptFeed.module.css';

/** Virtuoso's firstItemIndex base: must stay positive for any history length. */
const BASE_INDEX = 1_000_000;
const INCREASE_VIEWPORT_BY = { top: 800, bottom: 400 } as const;
const INITIAL_INDEX = { index: 'LAST', align: 'end' } as const;
/**
 * A row glides in only when its article first mounts this soon after it arrived (ms): the next frames when the
 * reader is at the newest row, never once they scrolled down to it later.
 */
const GLIDE_WINDOW_MS = 1_000;
/**
 * Frames a reveal waits at most for the view to settle where it opens (about two seconds): until then the list is
 * hidden (a hidden row takes no focus) and the opening scroll to the newest row would carry the view away from it.
 */
const REVEAL_WAIT_FRAMES = 120;

export interface TranscriptFeedHandle {
  /** Scrolls to the newest row, follows again and focuses the newest row. */
  jumpToLatest(): void;
  /** Re-pins to the bottom and follows (the person sent something). */
  follow(): void;
  /** Stops following and focuses the row of `key`, bringing it into view (a quote's original). */
  reveal(key: string): void;
  /** Focuses the row of `key`, bringing it into view. */
  focusRow(key: string): void;
}

/** Virtuoso's attributes for a row's article (its index and measured size): spread them on it. */
export type TranscriptFeedItemProps = Omit<ItemProps<string>, 'item' | 'context' | 'children'>;

/** What the host's `Row` gets: it draws ONE `<article data-key={rowKey} tabIndex={-1}>` with these. */
export interface TranscriptFeedRowProps<C> {
  readonly rowKey: string;
  readonly context: C;
  readonly itemProps: TranscriptFeedItemProps;
  readonly articleRef: (element: HTMLElement | null) => (() => void) | undefined;
  /** It just arrived and mounts for the first time: it glides in (decided once, as it mounts). */
  readonly glide: boolean;
}

export interface TranscriptFeedProps<C> {
  /** Names the feed (the conversation's title). */
  readonly label: CopyText;
  /** The rows' keys, oldest first (a new array only when rows come or go). */
  readonly rows: readonly string[];
  /** How many rows were put before the first since the transcript began (older history). */
  readonly prepended: number;
  readonly follow: FollowStore;
  /** Holds a growing row's render while the reader scrolls up (./render-gate.ts); the host disposes it. */
  readonly gate: FeedGate;
  /** New content is arriving (a reply, a page of history): the feed is busy. */
  readonly busy: boolean;
  /** Draws one row (memoize what it draws: Virtuoso re-renders the rendered rows on every size change). */
  readonly Row: ComponentType<TranscriptFeedRowProps<C>>;
  /** Handed to every `Row` (a new object re-renders every rendered row: memoize it). */
  readonly rowContext: C;
  /** Above the feed: the history's edge ("Load earlier", loading, its start). Keep its height constant. */
  readonly header?: ReactNode;
  /** The header's element: focus entering or leaving it is reported (`onHeaderFocus`). */
  readonly headerRef?: RefObject<HTMLElement | null>;
  readonly onHeaderFocus?: (inside: boolean) => void;
  /** When a row arrived (ms, `performance.now()`), for rows that may glide in; undefined: it never glides. */
  readonly arrivedAt?: (key: string) => number | undefined;
  /** How much must be above the view before older rows are asked for. */
  readonly prefetch: { readonly rows: number; readonly viewports: number };
  /** The view nears the start (see Paging): load older rows (put them before the first; the view keeps its place). */
  readonly onStartNear: () => void;
  /** Subscribes to rows being put before the first, told before they render (the reader's place is read then). */
  readonly subscribePrepend: (listener: () => void) => () => void;
  /** The rendered rows changed: their first and last positions (for work ahead of the view, e.g. renders). */
  readonly onRange?: (first: number, last: number) => void;
  /** Ctrl+Home: focus what comes before the feed. */
  readonly onExitStart: () => void;
  /** Ctrl+End: focus what comes after the feed (the composer). */
  readonly onExitEnd: () => void;
  /**
   * Where it opens when not on the newest row: the row of this key at the top (a transcript that became long while
   * the reader was up in it). Read on mount only. Absent: the newest row, at the end.
   */
  readonly startAt?: string;
  /** Names the scroller as a region (a host with no region of its own around it: ./ChatTranscript.tsx). */
  readonly regionLabel?: CopyText;
  readonly ref?: Ref<TranscriptFeedHandle>;
}

/** What the module-scope parts read. */
interface FeedContext {
  readonly label: CopyText;
  readonly regionLabel: CopyText | undefined;
  readonly busy: boolean;
  readonly header: ReactNode;
  readonly attachFeed: (element: HTMLDivElement | null) => void;
  /** The view has settled where it opens (see `positioned`): the list may show. */
  readonly isPositioned: () => boolean;
  readonly attachArticle: (key: string, element: HTMLElement) => () => void;
  /** Whether the article of `key`, mounting now, glides in (it just arrived and mounts for the first time). */
  readonly glides: (key: string) => boolean;
  readonly scroller: ScrollerHandlers;
  readonly Row: ComponentType<TranscriptFeedRowProps<unknown>>;
  readonly rowContext: unknown;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

function Scroller({ context, tabIndex: _tabIndex, ref, ...props }: ScrollerProps & { readonly context: FeedContext }) {
  // Only events of the scroller's own DOM (see ownEvents): one wrapped set per handler set.
  const scroller = useMemo(() => ownEvents(context.scroller), [context.scroller]);
  // Not a tab stop of its own (its rows' controls are; Firefox would otherwise add the scroller itself).
  // No overscroll bounce: WebKit drops scrollTop writes made during a rubber-band bounce, which would lose a
  // prepend's compensation.
  return (
    <ScrollAreaViewport
      {...props}
      {...(context.regionLabel === undefined ? {} : { regionLabel: context.regionLabel })}
      {...(ref === undefined ? {} : { ref })}
      tabIndex={-1}
      overscroll="none"
      onWheel={scroller.onWheel}
      onTouchStart={scroller.onTouchStart}
      onTouchMove={scroller.onTouchMove}
      onPointerDown={scroller.onPointerDown}
      onScroll={scroller.onScroll}
      onKeyDown={scroller.onKeyDown}
      onFocus={scroller.onFocus}
      onBlur={scroller.onBlur}
    />
  );
}

function List({ context, ref, children, style, ...rest }: ListProps & { readonly context: FeedContext }) {
  const { attachFeed, isPositioned } = context;
  const feedRef = useCallback(
    (element: HTMLDivElement | null) => {
      attachFeed(element);
      assignRef(ref, element);
    },
    [attachFeed, ref],
  );
  // tabIndex -1: the feed is where focus parks when the focused row is virtualized away. `rest` carries
  // Virtuoso's positioning style (the virtual space above and below the rendered rows) untouched.
  return (
    <div
      {...rest}
      // Virtuoso keeps the list hidden until its own initial scroll is confirmed (a debounce a reply that grows every
      // frame never lets pass): once the view has settled on the newest row here, the rows show, and take focus.
      style={style?.visibility === 'hidden' && isPositioned() ? { ...style, visibility: 'visible' } : style}
      ref={feedRef}
      role="feed"
      aria-label={context.label}
      aria-busy={context.busy}
      tabIndex={-1}
      className={styles['feed']}
    >
      {children}
    </div>
  );
}

/**
 * Memoized: Virtuoso re-renders its item list on every size change (a streaming reply grows every frame), but
 * hands each item stable props (a shared style object, the same key and context) unless that item itself
 * changed — so only the growing article re-renders.
 */
const Item = memo(function Item({
  context,
  item,
  children: _children,
  ...itemProps
}: ItemProps<string> & { readonly context: FeedContext }) {
  const { attachArticle, glides, Row, rowContext } = context;
  // Decided once, as the article mounts: it never changes for its lifetime.
  const [glide] = useState(() => glides(item));
  const articleRef = useCallback(
    (element: HTMLElement | null) => (element === null ? undefined : attachArticle(item, element)),
    [attachArticle, item],
  );
  return <Row rowKey={item} context={rowContext} itemProps={itemProps} articleRef={articleRef} glide={glide} />;
});

function Header({ context }: { readonly context: FeedContext }) {
  return context.header;
}

const COMPONENTS: Components<string, FeedContext> = { Scroller, List, Item, Header };

const computeItemKey = (_index: number, key: string): string => key;
/** Item renders the whole article (the host's Row); Virtuoso's children are unused. */
const renderNothing = (): ReactNode => null;

export function TranscriptFeed<C>({
  label,
  rows,
  prepended,
  follow,
  gate,
  busy,
  Row,
  rowContext,
  header = null,
  headerRef,
  onHeaderFocus,
  arrivedAt,
  prefetch,
  onStartNear,
  subscribePrepend,
  onRange,
  onExitStart,
  onExitEnd,
  startAt,
  regionLabel,
  ref,
}: TranscriptFeedProps<C>) {
  // Where it opens (read once: Virtuoso reads it on mount only).
  const [initialIndex] = useState(() => {
    const at = startAt === undefined ? -1 : rows.indexOf(startAt);
    return at < 0 ? INITIAL_INDEX : { index: at, align: 'start' as const };
  });
  const virtuoso = useRef<VirtuosoHandle>(null);
  const scrollerEl = useRef<HTMLElement | null>(null);
  const feedEl = useRef<HTMLDivElement | null>(null);
  const ownHeader = useRef<HTMLElement | null>(null);
  /** The mounted articles by row key (Item's ref callbacks keep it current). */
  const articles = useRef(new Map<string, HTMLElement>());

  // Latest props for the stable callbacks below (handed to Virtuoso and the module-scope parts).
  const latest = useRef({ rows, prepended, prefetch, onStartNear, onRange, arrivedAt });
  useLayoutEffect(() => {
    latest.current = { rows, prepended, prefetch, onStartNear, onRange, arrivedAt };
  });
  const keys = useCallback(() => latest.current.rows, []);

  const gesture = useRef<GestureState>(initialGesture());
  const { scheduleAnchorCapture, keepAnchor, onPrepend, holdAnchorFrame, endHold, stopAnchoring } = useFeedAnchor({
    scrollerRef: scrollerEl,
    feedRef: feedEl,
    articlesRef: articles,
    gestureRef: gesture,
    follow,
  });

  // ── paging ───────────────────────────────────────────────────────────────────────────────────

  const lastRange = useRef<ListRange | null>(null);
  /**
   * The view has settled where it opens (the newest row at the bottom) or the user has moved it. Until then the
   * paging trigger is not evaluated: during Virtuoso's initial positioning scrollTop is still near 0 and the range
   * may be empty, which would read as "at the top" and fetch a page nobody needs.
   */
  const positioned = useRef(false);

  const isPositioned = useCallback(() => positioned.current, []);

  const maybeFetchOlder = useCallback(() => {
    const element = scrollerEl.current;
    const range = lastRange.current;
    if (!positioned.current || !element || range === null) return;
    const { prefetch: wanted } = latest.current;
    const rowsAbove = range.startIndex - (BASE_INDEX - latest.current.prepended);
    if (rowsAbove < wanted.rows || element.scrollTop < element.clientHeight * wanted.viewports) {
      latest.current.onStartNear();
    }
  }, []);

  /**
   * Marks the initial positioning as done once the newest row is on screen at the bottom of the scrolled view —
   * read from the DOM, not from the range or scroll offsets alone: while Virtuoso has not laid the rows out yet, an
   * empty scroller is trivially "at the bottom" — or once the user has moved the view.
   */
  const notePositioned = useCallback(() => {
    if (positioned.current) return;
    const element = scrollerEl.current;
    const newestKey = latest.current.rows.at(-1);
    if (!element || newestKey === undefined) return;
    if (gesture.current.inputAt === Number.NEGATIVE_INFINITY) {
      const newest = articles.current.get(newestKey);
      if (!newest || lastRange.current === null) return;
      const view = element.getBoundingClientRect();
      const bottom = newest.getBoundingClientRect().bottom;
      const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= AT_BOTTOM_THRESHOLD;
      if (!atBottom || bottom > view.bottom + AT_BOTTOM_THRESHOLD || bottom < view.top) return;
    }
    positioned.current = true;
    maybeFetchOlder();
  }, [maybeFetchOlder]);

  // ── focus, following, gestures and keys ──────────────────────────────────────────────────────

  const { focusRow, focusLatest, rowMounted, rowUnmounting, currentRow, refocusPending, dropFocusChase, focusLeft } =
    useFeedFocus({ scrollerRef: scrollerEl, articlesRef: articles, virtuoso, keys, stopAnchoring });

  const { pin, onScrolling, handlers, observeRow, unobserveRow } = useFeedFollow({
    follow,
    gate,
    scrollerRef: scrollerEl,
    feedRef: feedEl,
    articlesRef: articles,
    gestureRef: gesture,
    headerRef: headerRef ?? ownHeader,
    anchor: { scheduleAnchorCapture, keepAnchor, holdAnchorFrame, endHold, stopAnchoring },
    focus: { focusRow, currentRow, dropFocusChase, focusLeft },
    keys,
    notePositioned,
    onExitStart,
    onExitEnd,
    onHeaderFocus,
  });

  const onTotalHeight = useCallback(() => {
    if (follow.isSticky()) pin();
    notePositioned();
  }, [follow, pin, notePositioned]);

  const onRangeChanged = useCallback(
    (range: ListRange) => {
      lastRange.current = range;
      if (positioned.current) maybeFetchOlder();
      else notePositioned();
      const first = BASE_INDEX - latest.current.prepended;
      latest.current.onRange?.(range.startIndex - first, range.endIndex - first);
    },
    [maybeFetchOlder, notePositioned],
  );

  // ── rows ──────────────────────────────────────────────────────────────────────────────────

  const attachFeed = useCallback((element: HTMLDivElement | null) => {
    // Virtuoso re-creates the list's ref callback on every render: React detaches (null) and re-attaches the
    // same element around each commit. Keep the element; a different one replaces it.
    if (element !== null) feedEl.current = element;
  }, []);

  /** Arrived rows whose article has mounted in this transcript: a row glides in on its first mount only. */
  const mountedRows = useRef(new Set<string>());

  const glides = useCallback((key: string): boolean => {
    if (!positioned.current || mountedRows.current.has(key)) return false;
    const at = latest.current.arrivedAt?.(key);
    return at !== undefined && performance.now() - at < GLIDE_WINDOW_MS;
  }, []);

  const attachArticle = useCallback(
    (key: string, element: HTMLElement): (() => void) => {
      articles.current.set(key, element);
      // Only rows that can glide are remembered (history rows never do): the set stays small in a long thread.
      if (latest.current.arrivedAt?.(key) !== undefined) mountedRows.current.add(key);
      observeRow(element);
      rowMounted(key, element);
      return () => {
        unobserveRow(element);
        if (articles.current.get(key) === element) articles.current.delete(key);
        rowUnmounting(key, element);
      };
    },
    [rowMounted, rowUnmounting, observeRow, unobserveRow],
  );

  useEffect(
    () =>
      subscribePrepend(() => {
        onPrepend();
        // Keep buffering: once Virtuoso has compensated for the new rows, check again. A row being brought back
        // for focus moved by as many positions as were added: ask for it again at its new position.
        requestAnimationFrame(() => {
          maybeFetchOlder();
          refocusPending();
        });
      }),
    [subscribePrepend, maybeFetchOlder, refocusPending, onPrepend],
  );

  const scrollerRef = useCallback((element: HTMLElement | Window | null) => {
    scrollerEl.current = element instanceof HTMLElement ? element : null;
  }, []);

  // ── imperative handle ──────────────────────────────────────────────────────────────────────

  useImperativeHandle(
    ref,
    () => ({
      jumpToLatest() {
        // Focus moves first, while "Jump to latest" (which disappears once following) still has it: to the
        // newest row if it is mounted, else onto the feed until that row mounts. Never via <body>.
        stopAnchoring();
        focusLatest(feedEl.current);
        // A direct pin, not Virtuoso's scrollToIndex: that retries for as long as the list keeps changing
        // (a streaming reply) and would hold the view against the user's next scroll. Following converges
        // on its own: rows rendered at the bottom are measured, and every height change pins again.
        follow.setSticky(true);
        pin();
      },
      follow() {
        stopAnchoring();
        // Asked for by a press (Send, a row's Retry): the scrolls that follow it are not a scrollbar drag,
        // even when the press was a tap inside the scroller (overlay scrollbars count an upward scroll right
        // after a pointerdown as one).
        gesture.current.pointerAt = Number.NEGATIVE_INFINITY;
        follow.setSticky(true);
        requestAnimationFrame(pin);
      },
      reveal(key) {
        // A deep link asks as the chat opens: once the view has settled (shown, at the newest row), it goes there.
        const go = (frames: number): void => {
          if (!positioned.current && frames < REVEAL_WAIT_FRAMES) {
            requestAnimationFrame(() => {
              go(frames + 1);
            });
            return;
          }
          follow.setSticky(false);
          focusRow(key);
        };
        go(0);
      },
      focusRow,
    }),
    [follow, pin, stopAnchoring, focusRow, focusLatest],
  );

  // ── context ────────────────────────────────────────────────────────────────────────────────

  const context = useMemo<FeedContext>(
    () => ({
      label,
      regionLabel,
      busy,
      header,
      attachFeed,
      isPositioned,
      attachArticle,
      glides,
      scroller: handlers,
      // The parts are module-scope (one type for every host): the host's row component and its context, as given.
      Row: Row as ComponentType<TranscriptFeedRowProps<unknown>>,
      rowContext,
    }),
    [label, regionLabel, busy, header, attachFeed, isPositioned, attachArticle, glides, handlers, Row, rowContext],
  );

  return (
    <Virtuoso<string, FeedContext>
      ref={virtuoso}
      data={rows}
      firstItemIndex={BASE_INDEX - prepended}
      initialTopMostItemIndex={initialIndex}
      alignToBottom
      computeItemKey={computeItemKey}
      itemContent={renderNothing}
      context={context}
      components={COMPONENTS}
      increaseViewportBy={INCREASE_VIEWPORT_BY}
      followOutput={false}
      atBottomThreshold={AT_BOTTOM_THRESHOLD}
      isScrolling={onScrolling}
      rangeChanged={onRangeChanged}
      totalListHeightChanged={onTotalHeight}
      scrollerRef={scrollerRef}
    />
  );
}
