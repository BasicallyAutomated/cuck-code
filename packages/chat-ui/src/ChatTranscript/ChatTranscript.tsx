/**
 * ChatTranscript — the one transcript engine of a chat's turns (one-chat step 13b; it replaces packages/ui's
 * AgentTranscript, whose props it keeps): a keyboard-scrollable region (ScrollArea) holding an APG feed, one
 * `<article>` per row (each child is a row), named after the conversation and busy while the agent replies.
 *
 * Every transcript, short or long, runs on the engine every chat runs on, ./TranscriptFeed.tsx (the Chat tab's
 * timeline: only the rows near the view are rendered; the follow rules, anchoring, paging and focus are one set):
 * ONE sticky follow flag (./follow-store.ts) cleared only by the person's gestures, pinned on every height change
 * while it holds, and "Jump to latest" (its one subscriber) brings it back. PageUp/PageDown move between rows;
 * Ctrl+Home and Ctrl+End leave the feed (`onExitStart`, `onExitEnd`). Rows put before the first (older history) keep
 * the view where it was. `header` sits above the feed (the history's edge: "Load earlier", loading, its start), and
 * `onStartReached` is called when the view nears the top. `reveal` (a row's key: a deep link names its message) stops
 * following, brings that row into view and focuses it, once it is a row (once per key). Nothing here is a live region:
 * the cards that need the person announce themselves.
 *
 * The header's focus: "Jump to latest" steps aside while a keyboard user's focus is in the header (on a short view it
 * would cover its "Load earlier" or Retry), and when the header's focused control goes away with nothing in its place (the start of
 * the history is loaded: "Load earlier" is gone), focus moves to the first row, where "earlier" ends, never to <body>.
 *
 * The engine measures with ResizeObserver: where there is none (a test's DOM) the rows are drawn whole in a plain
 * region, with no following.
 */
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import { ScrollArea } from '@cuckcode/ui/internal/ScrollArea/ScrollArea.tsx';
import { createFollowStore, type FollowStore } from './follow-store.ts';
import { JumpToLatest } from './JumpToLatest.tsx';
import { useRowInView } from './use-row-in-view.ts';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { TranscriptFeed, type TranscriptFeedHandle, type TranscriptFeedRowProps } from './TranscriptFeed.tsx';
import { RenderGate } from './render-gate.ts';
import { focusLost, TRANSCRIPT_ROW } from './feed-dom.ts';
import styles from './ChatTranscript.module.css';

export interface ChatTranscriptProps {
  /** Names the region and its feed ("Agent conversation"). */
  readonly label: CopyText;
  /** The rows: one keyed element per message (and per divider or notice between them). */
  readonly children?: ReactNode;
  /** Shown instead of the rows while `isEmpty` (an EmptyState with things to try). */
  readonly empty?: ReactNode;
  readonly isEmpty?: boolean;
  /** The agent is replying: turning on follows the newest content again; the feed is busy meanwhile. */
  readonly following?: boolean;
  /** Above the feed: the history's edge (a "Load earlier" button, loading, the start). Keep its height steady. */
  readonly header?: ReactNode;
  /** The view neared the top: load older rows (put them before the first child; the view keeps its place). */
  readonly onStartReached?: () => void;
  /** The follow flag, when the host shares it (a send that follows); else the transcript keeps its own. */
  readonly follow?: FollowStore;
  /** Ctrl+Home: focus what comes before the feed. */
  readonly onExitStart?: () => void;
  /** Ctrl+End: focus what comes after the feed (the composer). */
  readonly onExitEnd?: () => void;
  /** A row to show (a deep link names its message): brought into view and focused once it is a row. */
  readonly reveal?: string | null;
  /**
   * A row to jump back to (the person's last message, by the host's key), shown as a button in the corner while that
   * row is out of view; pressing it brings the row in and focuses it. Absent or null: no such button.
   */
  readonly jumpBack?: { readonly key: string; readonly label: CopyText } | null;
  /** The host's own corner controls, above the jumps (a chat's "Choose what this chat shows"). */
  readonly controls?: ReactNode;
}

/** Virtuoso's index of the first row before any is put before it (prepends count down from here). */
const FIRST_INDEX = 1_000_000;

/** The first row's key, Virtuoso's index for it, and how many rows were last put before the one it was. */
interface Anchor {
  readonly key: string | null;
  readonly index: number;
  readonly moved: number;
}

const keyOf = (row: ReactNode, index: number): string =>
  isValidElement(row) && row.key !== null ? row.key : `row-${String(index)}`;

/**
 * The row `key` names, as `keys` hold them: Children.toArray prefixes a row's own key with its place (`.$k`, or
 * `.0:$k` for a row in a list beside others) and escapes `=` and `:` in it (React's key escaping).
 */
function rowKeyFor(keys: readonly string[], key: string): string | null {
  if (keys.includes(key)) return key;
  const own = `$${key.replace(/[=:]/g, (found) => (found === '=' ? '=0' : '=2'))}`;
  return keys.find((one) => one.endsWith(own) && /[.:]$/.test(one.slice(0, -own.length))) ?? null;
}

/** The rows by key, for the engine's row component. */
interface ChildRows {
  readonly rows: ReadonlyMap<string, { readonly row: ReactNode; readonly at: number }>;
  readonly size: number;
  /** The row still growing (the newest, while the agent replies): the engine's upward-compensation guard watches it. */
  readonly busyKey: string | null;
}

/** One row's article on the engine (./TranscriptFeed.tsx): the child it is, as the plain form draws it. */
function ChildArticle({ rowKey, context, itemProps, articleRef }: TranscriptFeedRowProps<ChildRows>) {
  const entry = context.rows.get(rowKey);
  return (
    <article
      ref={articleRef}
      {...itemProps}
      data-key={rowKey}
      {...{ [TRANSCRIPT_ROW]: '' }}
      aria-posinset={(entry?.at ?? 0) + 1}
      aria-setsize={context.size}
      aria-busy={rowKey === context.busyKey}
      tabIndex={-1}
      className={styles['virtual-row']}
    >
      {entry?.row}
    </article>
  );
}

/**
 * Rows put before the first, told to the engine as the render that puts them starts (the DOM still shows the rows
 * the reader sees): once per count, however often that render runs.
 */
function createPrepends() {
  const listeners = new Set<() => void>();
  let told = 0;
  return {
    tell: (prepended: number): void => {
      if (prepended <= told) return;
      told = prepended;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * The header's element (kept in the returned `header`, for the engine), watched: when its focused control goes away and nothing
 * took its place (focus fell to <body>), `handOn` runs. The header's own hand-over (a failed page's Retry for "Load
 * earlier") runs first, in the commit that removed it; this looks once the DOM has changed (a mutation's microtask,
 * after that commit). Returns the element's ref callback.
 */
function useHeaderFocusHandOn(handOn: () => void): {
  readonly header: RefObject<HTMLDivElement | null>;
  readonly ref: (element: HTMLDivElement | null) => (() => void) | undefined;
} {
  const header = useRef<HTMLDivElement | null>(null);
  const latest = useRef(handOn);
  useLayoutEffect(() => {
    latest.current = handOn;
  });
  const ref = useCallback((element: HTMLDivElement | null) => {
    header.current = element;
    if (element === null || typeof MutationObserver === 'undefined') return undefined;
    return watchFocusHandOn(element, () => {
      latest.current();
    });
  }, []);
  return { header, ref };
}

/** Whether the focused element shows its focus the keyboard's way (`:focus-visible`), as after Tab or a script's focus. */
function keyboardFocused(): boolean {
  const active = document.activeElement;
  if (active === null) return false;
  try {
    return active.matches(':focus-visible');
  } catch {
    // An engine without the selector: every focus counts.
    return true;
  }
}

/** Watches `element` (see useHeaderFocusHandOn); returns the stop. */
function watchFocusHandOn(element: HTMLElement, handOn: () => void): () => void {
  /** The header's element that last took focus, until focus moved on to something else. */
  let focused: Element | null = null;
  const onFocusIn = (event: FocusEvent): void => {
    focused = event.target instanceof Element ? event.target : null;
  };
  const onFocusOut = (event: FocusEvent): void => {
    // Moved on (not taken away with its control): nothing to hand on.
    if (event.relatedTarget instanceof Element && !element.contains(event.relatedTarget)) focused = null;
  };
  const observer = new MutationObserver(() => {
    if (focused === null || focused.isConnected || !focusLost()) return;
    focused = null;
    handOn();
  });
  element.addEventListener('focusin', onFocusIn);
  element.addEventListener('focusout', onFocusOut);
  observer.observe(element, { childList: true, subtree: true });
  return () => {
    element.removeEventListener('focusin', onFocusIn);
    element.removeEventListener('focusout', onFocusOut);
    observer.disconnect();
  };
}

/** Older rows are asked for when fewer than this many rows, or this many viewports, are above the view. */
const PREFETCH = { rows: 10, viewports: 1 } as const;
const nothing = (): void => undefined;

export function ChatTranscript({
  label,
  children,
  empty,
  isEmpty = false,
  following = false,
  header,
  onStartReached,
  follow: shared,
  onExitStart,
  onExitEnd,
  reveal = null,
  jumpBack = null,
  controls,
}: ChatTranscriptProps) {
  const [own] = useState(createFollowStore);
  const follow = shared ?? own;

  const rows = Children.toArray(children);
  // Virtuoso measures with ResizeObserver: without it (a test's DOM) the rows are drawn whole, in a plain region.
  const engine = typeof ResizeObserver !== 'undefined' && !isEmpty;
  // Rows put before the first one: Virtuoso's first index moves down by as many, so the view stays on its rows.
  const firstKey = rows.length === 0 ? null : keyOf(rows[0], 0);
  const [anchor, setAnchor] = useState<Anchor>({ key: firstKey, index: FIRST_INDEX, moved: 0 });
  let current = anchor;
  if (firstKey !== anchor.key) {
    const at = anchor.key === null ? -1 : rows.findIndex((row, index) => keyOf(row, index) === anchor.key);
    const moved = at > 0 ? at : 0;
    current = { key: firstKey, index: anchor.index - moved, moved };
    setAnchor(current);
  }
  // The rows put before the first so far (the engine's paging and anchoring count them), told to it before they
  // render (the reader's place is read then; once per prepend).
  const prepended = FIRST_INDEX - current.index;
  const [prepends] = useState(createPrepends);
  if (engine) prepends.tell(prepended);
  const feed = useRef<TranscriptFeedHandle>(null);
  useEffect(() => {
    if (following) feed.current?.follow();
  }, [following]);
  const keys = useMemo(() => rows.map(keyOf), [rows]);
  const childRows = useMemo<ChildRows>(
    () => ({
      rows: new Map(rows.map((row, at) => [keyOf(row, at), { row, at }])),
      size: rows.length,
      busyKey: following ? (keys.at(-1) ?? null) : null,
    }),
    [rows, keys, following],
  );
  // The engine's gate: whether the reader is scrolling (children have no render store to hold; the gate's hold is
  // what lets the engine put back a view pulled down under an upward gesture by the growing row).
  const [gate] = useState(() => new RenderGate());
  useEffect(
    () => () => {
      gate.dispose();
    },
    [gate],
  );
  // The header's element: focus in it hides "Jump to latest"; a focused control of it that goes away with nothing in
  // its place hands focus to the first row (the rows as they are then: the page that ended the history is in them).
  const [headerFocused, setHeaderFocused] = useState(false);
  // A keyboard user's focus (a pointer's press on "Load earlier" leaves focus there while the person scrolls away).
  const onHeaderFocus = useCallback((inside: boolean) => {
    setHeaderFocused(inside && keyboardFocused());
  }, []);
  const latestKeys = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    latestKeys.current = keys;
  });
  const { header: headerEl, ref: headerRef } = useHeaderFocusHandOn(() => {
    const first = latestKeys.current[0];
    if (first !== undefined) feed.current?.focusRow(first);
  });
  const engineHeader = useMemo(
    () =>
      header === undefined ? null : (
        <div ref={headerRef} className={styles['virtual-header']}>
          {header}
        </div>
      ),
    [header, headerRef],
  );
  // A row a deep link names: shown once it is a row (the engine scrolls it in and focuses it as it mounts).
  const plain = useRef<HTMLDivElement>(null);
  const revealed = useRef<string | null>(null);
  // The host names the row by its own key (a message's), `keys` by the one Children.toArray gave it.
  const revealKey = reveal === null ? null : rowKeyFor(keys, reveal);
  useEffect(() => {
    if (revealKey === null || revealed.current === revealKey) return;
    revealed.current = revealKey;
    if (engine) {
      feed.current?.reveal(revealKey);
      return;
    }
    const article = [...(plain.current?.querySelectorAll<HTMLElement>('[data-key]') ?? [])].find(
      (element) => element.dataset['key'] === revealKey,
    );
    article?.scrollIntoView({ block: 'center' });
    article?.focus({ preventScroll: true });
  }, [revealKey, engine]);
  // "Jump to your last message": shown while that row is out of view.
  const box = useRef<HTMLDivElement>(null);
  const backKey = jumpBack === null ? null : rowKeyFor(keys, jumpBack.key);
  const backInView = useRowInView(box, isEmpty ? null : backKey);
  const goBack = (): void => {
    if (backKey === null) return;
    if (engine) {
      // Following stops first (a streaming reply would pin the view back down), then the row comes in, focused.
      feed.current?.reveal(backKey);
      return;
    }
    const article = [...(plain.current?.querySelectorAll<HTMLElement>('[data-key]') ?? [])].find(
      (element) => element.dataset['key'] === backKey,
    );
    article?.scrollIntoView({ block: 'start' });
    article?.focus({ preventScroll: true });
  };
  const back =
    jumpBack === null || backKey === null || backInView || isEmpty ? null : (
      <IconButton icon="arrowUp" variant="secondary" label={jumpBack.label} onClick={goBack} />
    );
  const exitStart = onExitStart ?? nothing;
  const exitEnd = onExitEnd ?? nothing;

  if (engine)
    return (
      <div ref={box} className={styles['transcript']} data-ui="chat-transcript">
        <div className={styles['engine']}>
          <TranscriptFeed<ChildRows>
            ref={feed}
            label={label}
            regionLabel={label}
            rows={keys}
            prepended={prepended}
            follow={follow}
            gate={gate}
            busy={following}
            Row={ChildArticle}
            rowContext={childRows}
            header={engineHeader}
            headerRef={headerEl}
            onHeaderFocus={onHeaderFocus}
            prefetch={PREFETCH}
            onStartNear={onStartReached ?? nothing}
            subscribePrepend={prepends.subscribe}
            onExitStart={exitStart}
            onExitEnd={exitEnd}
          />
        </div>
        <div className={styles['corner']}>
          {controls}
          {back}
          <JumpToLatest
            follow={follow}
            suppressed={headerFocused}
            onJump={() => feed.current?.jumpToLatest()}
            stacked
          />
        </div>
      </div>
    );

  return (
    <div ref={box} className={styles['transcript']} data-ui="chat-transcript">
      <ScrollArea label={label} focusable>
        <div className={styles['content']}>
          {isEmpty ? (
            <div className={styles['empty']}>{empty}</div>
          ) : (
            <>
              {header}
              <div ref={plain} role="feed" aria-label={label} aria-busy={following} className={styles['feed']}>
                {rows.map((row, index) => (
                  <article
                    key={keyOf(row, index)}
                    data-key={keyOf(row, index)}
                    {...{ [TRANSCRIPT_ROW]: '' }}
                    aria-posinset={index + 1}
                    aria-setsize={rows.length}
                    tabIndex={-1}
                    className={styles['row']}
                  >
                    {row}
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      </ScrollArea>
      {controls === undefined && back === null ? null : (
        <div className={styles['corner']}>
          {controls}
          {back}
        </div>
      )}
    </div>
  );
}
