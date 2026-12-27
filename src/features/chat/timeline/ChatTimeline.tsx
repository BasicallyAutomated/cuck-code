/**
 * ChatTimeline — the Chat tab's messenger feed (a direct, group or channel conversation; an assistant chat is the one
 * chat's surface since one-chat step 17), on the chat kit's one transcript engine (one-chat step 13c:
 * packages/chat-ui/src/ChatTranscript/TranscriptFeed.tsx, which this file's engine moved to). The engine virtualizes
 * the rows, follows the newest one (ONE sticky flag, cleared only by the person's gestures), keeps the reader's place
 * across prepends and width changes, keeps focus when a focused row is virtualized away, moves between rows with
 * PageUp/PageDown, and leaves the feed with Ctrl+Home / Ctrl+End. What is the Chat tab's own lives here:
 *
 *  - its rows: one `<article>` per message (aria-labelledby author, aria-describedby time, aria-posinset =
 *    message.position, aria-setsize = messageCount), drawn by MessengerRow from its own row subscription
 *    (useTimelineRow), engaged once hovered or focused (its heavier controls mount then); a message that just arrived
 *    glides in (`arrivedAt`);
 *  - its history: the edge above the feed is a constant-height header (PageEdge: loading / error + Retry /
 *    "Beginning of conversation"), so its state changes never move the rows; "Load earlier messages" is a real button
 *    there (keyboard and assistive-technology path), outside the feed. Older pages are asked for when fewer than
 *    PREFETCH_ITEMS rows or BUFFER_VIEWPORTS viewports are above the view; only pages the user asked for are
 *    announced ("Loaded N earlier messages"), buffering ahead is silent. Focus never falls to <body> as the history
 *    edge changes under it (a pressed "Load earlier" gives way to the Retry or the first message, a pressed Retry to
 *    "Load earlier");
 *  - its renders: the render gate (./render-gate.ts), and render-cache misses rendered ahead of the viewport.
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
  type FocusEvent,
  type KeyboardEvent,
  type Ref,
  type RefObject,
} from 'react';
import type { ApiErrorBody } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { useRenderProbe } from '../../../dev/probes.ts';
import { Button, PageEdge, type MessageDensity } from '@cuckcode/ui';
import {
  TranscriptFeed,
  type TranscriptFeedHandle,
  type TranscriptFeedRowProps,
} from '@cuckcode/chat-ui/internal/ChatTranscript/TranscriptFeed.tsx';
import { focusLost } from '@cuckcode/chat-ui/internal/ChatTranscript/feed-dom.ts';
import type { MarkdownClient, RowKey } from '../../../app/markdown/index.ts';
import { cx } from '../../../app/markdown/props.ts';
import type { ConversationTimeline, EdgeState } from '../state/conversation-timeline.ts';
import type { FollowStore } from '../state/follow-store.ts';
import { useMembership, useTimelineRow, useTimelineState } from '../state/hooks.ts';
import { BUFFER_VIEWPORTS, PREFETCH_ITEMS } from '../state/paging.ts';
import { renderItemsOf, type TimelineIndex, type TimelineRow } from '../state/timeline-index.ts';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { MessengerRow } from '../messenger/MessengerRow.tsx';
import { buildOrder, messengerRowView, type MessengerTimelineView, type TimelineOrder } from '../messenger/row-view.ts';
import { authorIdOf, timeIdOf } from './row-ids.ts';
import { RenderGate } from './render-gate.ts';
import { RowServicesContext, type MessengerRowActions, type RowServices } from './row-context.ts';
import styles from './timeline.module.css';

/**
 * Screens that cannot hover show every message's actions at once (MessageFrame), so their rows start engaged.
 * Read once: a device does not change its primary pointer while the page is open.
 */
const NO_HOVER =
  typeof window !== 'undefined' &&
  // Typed as optional: jsdom lacks matchMedia even though the DOM lib says otherwise.
  (window as { readonly matchMedia?: (query: string) => MediaQueryList }).matchMedia?.('(hover: none)').matches ===
    true;

/** Rows ahead of the rendered range whose renders are fetched on a cache miss. */
const RENDER_LOOKAHEAD = 30;
/** How long a Retry that held focus hands it to the "Load earlier" button taking its place (ms). */
const FOCUS_HANDOVER_MS = 1_000;
/** When older pages are asked for (../state/paging.ts). */
const PREFETCH = { rows: PREFETCH_ITEMS, viewports: BUFFER_VIEWPORTS } as const;

export type ChatTimelineHandle = Pick<TranscriptFeedHandle, 'jumpToLatest' | 'follow' | 'reveal'>;

export interface RowActions {
  /** Messenger rows' actions (absent while the conversation's kind is not known yet). */
  readonly messenger?: MessengerRowActions;
}

export interface ChatTimelineProps {
  readonly timeline: ConversationTimeline;
  /** Accessible name of the feed (the conversation title). */
  readonly label: CopyText;
  readonly markdown: MarkdownClient;
  readonly follow: FollowStore;
  readonly actions: RowActions;
  /** Ctrl+End target. */
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  /** Ctrl+Home fallback when there is no "Load earlier messages" control (the page heading). */
  readonly focusBeforeFeed: () => void;
  /** Older rows the user asked for were inserted (announced by the owner; buffering ahead is not). */
  readonly onLoadedOlder?: (count: number) => void;
  /** Focus entered (true) or left (false) the history edge above the feed ("Load earlier", Retry). */
  readonly onHistoryEdgeFocus?: (inside: boolean) => void;
  /** The `compactMessages` setting: less space between and inside messages. Default `comfortable`. */
  readonly density?: MessageDensity;
  /** The `showTimestamps` setting: false keeps each time for assistive technology only. Default true. */
  readonly showTimestamps?: boolean;
  /**
   * Messenger mode: the conversation is a direct, group or channel one, and its rows are messenger bubbles
   * (../messenger/MessengerRow.tsx) drawn from this view. Null (default): no rows (the kind is not known yet).
   */
  readonly messenger?: MessengerTimelineView | null;
  readonly ref?: Ref<ChatTimelineHandle>;
}

/** What every row reads (memoized: a change re-renders the rendered rows, whose memoized bodies mostly skip). */
interface TimelineContext {
  readonly index: TimelineIndex;
  readonly messageCount: number;
  readonly density: MessageDensity;
  readonly showTimestamps: boolean;
  /** Messenger mode: what the rows need, and the order (each row's predecessor). Null until the kind is known. */
  readonly messenger: MessengerTimelineView | null;
  readonly order: TimelineOrder | null;
  /** "Someone" (an author the client does not know). */
  readonly someone: string;
}

/** One message's article, from the row's own subscription (the engine's Item is memoized around it). */
function TimelineArticle({
  rowKey: item,
  context,
  itemProps,
  articleRef,
  glide,
}: TranscriptFeedRowProps<TimelineContext>) {
  const { index } = context;
  const row = useTimelineRow(index, item);
  // The pointer or focus has been in this message: its quiet action bar may show, so its heavier controls mount
  // (see MessengerRow `engaged`). Once engaged, it stays so; rows scrolled past mount without them.
  const [engaged, setEngaged] = useState(NO_HOVER);
  const engage = useCallback(() => {
    setEngaged(true);
  }, []);
  // Focus on a control inside the message engages it; the article itself taking focus (PageUp/PageDown through the
  // feed) does not, so moving through the feed re-renders no row.
  const engageOnInnerFocus = useCallback((event: FocusEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) setEngaged(true);
  }, []);
  const message = row?.message;
  return (
    <article
      ref={articleRef}
      {...itemProps}
      data-key={item}
      tabIndex={-1}
      aria-posinset={row?.unsent === true ? undefined : message?.position}
      aria-setsize={context.messageCount > 0 ? context.messageCount : -1}
      aria-labelledby={authorIdOf(item)}
      aria-describedby={timeIdOf(item)}
      className={cx(styles['article'], context.density === 'compact' && styles['compact'], glide && styles['glide'])}
      {...(engaged ? {} : { onPointerEnter: engage, onFocus: engageOnInnerFocus })}
    >
      {CAPABILITIES.messaging.enabled && row && message && context.messenger !== null && context.order !== null ? (
        <MessengerItem context={context} row={row} glide={glide} engaged={engaged} />
      ) : null}
    </article>
  );
}

/** A messenger row: its view worked out from the timeline (../messenger/row-view.ts), then the memoized row. */
function MessengerItem({
  context,
  row,
  glide,
  engaged,
}: {
  readonly context: TimelineContext;
  readonly row: TimelineRow;
  readonly glide: boolean;
  readonly engaged: boolean;
}) {
  const { messenger, order, index } = context;
  if (messenger === null || order === null) return null;
  const { message } = row;
  const view = messengerRowView(messenger, order, index, row, context.someone);
  return (
    <MessengerRow
      rowKey={row.key}
      renderKey={row.renderKey}
      outgoing={view.outgoing}
      authorName={view.authorName}
      authorInitials={view.authorInitials}
      bot={view.bot}
      createdAt={message.createdAt}
      groupStart={view.groupStart}
      dayStart={view.dayStart}
      unreadBefore={view.unreadBefore}
      density={context.density}
      showTimestamp={context.showTimestamps}
      reactions={message.reactions}
      parts={message.parts}
      quoteAuthor={view.quoteAuthor}
      quoteExcerpt={view.quoteExcerpt}
      quoteId={message.replyToId ?? null}
      threadCount={message.thread?.replyCount ?? 0}
      threadLastAt={message.thread?.lastReplyAt ?? null}
      delivery={view.delivery}
      readers={view.readers}
      edited={message.editedAt !== undefined}
      deleted={message.deletedAt !== undefined}
      own={view.own}
      blocked={view.blocked}
      fromPerson={view.fromPerson}
      threads={messenger.threads}
      engaged={engaged}
      glide={glide}
    />
  );
}

interface HistoryEdgeProps {
  readonly edge: EdgeState;
  readonly edgeError: ApiErrorBody | null;
  readonly hasOlder: boolean;
  /** Ref callback of the "Load earlier messages" button. */
  readonly attachLoadEarlier: (element: HTMLButtonElement | null) => void;
  /** Ref callback of the history edge (PageEdge + "Load earlier"). */
  readonly attachHistoryEdge: (element: HTMLDivElement | null) => void;
  readonly onLoadEarlier: () => void;
  readonly onRetryOlder: () => void;
}

/** The edge above the feed: PageEdge (loading / error + Retry / the beginning) and "Load earlier messages". */
const HistoryEdge = memo(function HistoryEdge({
  edge,
  edgeError,
  hasOlder,
  onRetryOlder,
  onLoadEarlier,
  attachLoadEarlier,
  attachHistoryEdge,
}: HistoryEdgeProps) {
  const t = useCopy();
  const showButton = hasOlder && edge !== 'error';
  // While an older page loads on its own (the view buffering ahead of the reader), the button is busy and takes no
  // press. A press then still makes that page the user's (fetchOlder joins the one in flight), so its arrival is
  // announced like the page they asked for, instead of the press being lost and the page arriving in silence.
  const pressWhileBusy =
    edge === 'loading'
      ? {
          onClickCapture: onLoadEarlier,
          onKeyDownCapture: (event: KeyboardEvent<HTMLDivElement>) => {
            if (event.key === 'Enter' || event.key === ' ') onLoadEarlier();
          },
        }
      : {};
  return (
    <div ref={attachHistoryEdge} className={styles['history-edge']}>
      <PageEdge
        state={edge}
        loadingLabel={t('chat.timeline.loadingOlder')}
        endLabel={t('chat.timeline.beginning')}
        {...(edgeError === null ? {} : { error: edgeError })}
        onRetry={onRetryOlder}
        reserveSpace
      />
      <div className={styles['load-earlier']} {...pressWhileBusy}>
        {showButton ? (
          <Button
            ref={attachLoadEarlier}
            size="sm"
            variant="ghost"
            icon="arrowUp"
            loading={edge === 'loading'}
            onClick={onLoadEarlier}
          >
            {t('chat.timeline.loadEarlier')}
          </Button>
        ) : null}
      </div>
    </div>
  );
});

// ── ChatTimeline ──────────────────────────────────────────────────────────────────────────────────

export const ChatTimeline = memo(function ChatTimeline({
  timeline,
  label,
  markdown,
  follow,
  actions,
  composerRef,
  focusBeforeFeed,
  onLoadedOlder,
  onHistoryEdgeFocus,
  density = 'comfortable',
  showTimestamps = true,
  messenger = null,
  ref,
}: ChatTimelineProps) {
  useRenderProbe('chat.timeline');
  const { index } = timeline;
  const membership = useMembership(index);
  const state = useTimelineState(timeline);
  const [gate] = useState(() => new RenderGate());
  const feed = useRef<TranscriptFeedHandle>(null);
  const loadEarlierRef = useRef<HTMLButtonElement | null>(null);
  const historyEdgeEl = useRef<HTMLDivElement | null>(null);

  // Latest props/state for the stable callbacks below (handed to the engine and the rows).
  const latest = useRef({
    membership,
    timeline,
    actions,
    composerRef,
    focusBeforeFeed,
    onLoadedOlder,
  });
  useLayoutEffect(() => {
    latest.current = { membership, timeline, actions, composerRef, focusBeforeFeed, onLoadedOlder };
  });

  useEffect(
    () => () => {
      gate.dispose();
    },
    [gate],
  );

  // ── paging and renders ─────────────────────────────────────────────────────────────────────

  /** The view nears the start: the next older page, unless one is loading, failed or there is none. */
  const onStartNear = useCallback(() => {
    const { timeline: controller } = latest.current;
    if (!controller.hasOlder || controller.state.edge !== 'idle') return;
    void controller.fetchOlder('prefetch');
  }, []);

  /** Older rows are about to be put before the first (the user's page is announced; buffering is not). */
  const subscribePrepend = useCallback(
    (listener: () => void) =>
      timeline.onPrepend((added, origin) => {
        if (origin === 'user') latest.current.onLoadedOlder?.(added);
        listener();
      }),
    [timeline],
  );

  const ensureRendered = useCallback(
    (slots: readonly RowKey[]) => {
      const missing = [];
      for (const slot of slots) {
        const row = index.get(slot);
        // The row's own document and, for a reply whose parts place its words, each stretch's (./reply-flow.tsx).
        if (row) {
          for (const item of renderItemsOf(row.message, index.conversationId)) {
            if (markdown.store.get(item.key) === undefined) missing.push(item);
          }
        }
      }
      if (missing.length > 0) void markdown.renderMessages(missing).catch(() => undefined);
    },
    [index, markdown],
  );

  /** Render-cache misses ahead of the rendered range, in both directions. */
  const onRange = useCallback(
    (first: number, last: number) => {
      const { ids } = latest.current.membership;
      const start = Math.max(0, first - RENDER_LOOKAHEAD);
      const end = Math.min(ids.length, last + RENDER_LOOKAHEAD + 1);
      ensureRendered(ids.slice(start, end));
    },
    [ensureRendered],
  );

  const arrivedAt = useCallback((key: RowKey) => index.arrivedAt(key), [index]);

  /** Ctrl+Home: the "Load earlier messages" control, else what comes before the feed (the page heading). */
  const onExitStart = useCallback(() => {
    const button = loadEarlierRef.current;
    if (button?.isConnected) button.focus();
    else latest.current.focusBeforeFeed();
  }, []);
  /** Ctrl+End: the composer. */
  const onExitEnd = useCallback(() => {
    latest.current.composerRef.current?.focus();
  }, []);

  // ── the history edge ("Load earlier", Retry) ─────────────────────────────────────────────────

  /** Until when the "Load earlier" button takes focus as it mounts (a focused Retry was pressed). */
  const focusLoadEarlierUntil = useRef(Number.NEGATIVE_INFINITY);

  /**
   * The history edge's Retry (PageEdge), which replaces "Load earlier" when a page fails. It is in the DOM
   * by the time the button's ref cleanup runs: React inserts the PageEdge content (earlier in the same
   * parent) before it processes the button's removal.
   */
  const focusEdgeRetry = useCallback((replaced: HTMLElement) => {
    const retry = (): HTMLButtonElement | undefined =>
      [...(historyEdgeEl.current?.querySelectorAll('button') ?? [])].find(
        (button) => button !== replaced && button.isConnected,
      );
    const found = retry();
    if (found) {
      found.focus({ preventScroll: true });
      return;
    }
    requestAnimationFrame(() => {
      if (focusLost()) retry()?.focus({ preventScroll: true });
    });
  }, []);

  /**
   * The "Load earlier messages" button disappears when its page fails (the Retry takes its place) or when the
   * beginning is reached — possibly under the user's focus (a keyboard user pressing it repeatedly). Its
   * cleanup runs before React removes it, so focus moves on instead of falling to <body>: to the Retry, or
   * to the first message, where "earlier" ends.
   */
  const attachLoadEarlier = useCallback(
    (element: HTMLButtonElement | null) => {
      loadEarlierRef.current = element;
      if (element === null) return undefined;
      // A Retry that held focus was replaced by this button (same place, same job): focus follows.
      if (performance.now() < focusLoadEarlierUntil.current) {
        focusLoadEarlierUntil.current = Number.NEGATIVE_INFINITY;
        element.focus({ preventScroll: true });
      }
      return () => {
        if (loadEarlierRef.current === element) loadEarlierRef.current = null;
        if (document.activeElement !== element) return;
        // Read live (the controller), not from `latest`: this runs in the commit, before layout effects.
        const { timeline: controller } = latest.current;
        if (controller.state.edge === 'error') {
          focusEdgeRetry(element);
          return;
        }
        const first = controller.index.ids[0];
        if (first !== undefined) feed.current?.focusRow(first);
      };
    },
    [focusEdgeRetry],
  );

  const attachHistoryEdge = useCallback((element: HTMLDivElement | null) => {
    if (element !== null) historyEdgeEl.current = element;
  }, []);

  const onLoadEarlier = useCallback(() => {
    follow.setSticky(false);
    void timeline.fetchOlder('user');
  }, [timeline, follow]);

  const onRetryOlder = useCallback(() => {
    // The Retry disappears as the page starts loading, and "Load earlier" (busy) takes its place: when the
    // Retry had focus, focus moves there instead of falling to <body>.
    const active = document.activeElement;
    if (active instanceof HTMLElement && historyEdgeEl.current?.contains(active) === true) {
      focusLoadEarlierUntil.current = performance.now() + FOCUS_HANDOVER_MS;
    }
    void timeline.retryOlder();
  }, [timeline]);

  const header = useMemo(
    () => (
      <HistoryEdge
        edge={state.edge}
        edgeError={state.edgeError}
        hasOlder={timeline.hasOlder}
        attachLoadEarlier={attachLoadEarlier}
        attachHistoryEdge={attachHistoryEdge}
        onLoadEarlier={onLoadEarlier}
        onRetryOlder={onRetryOlder}
      />
    ),
    [state.edge, state.edgeError, timeline.hasOlder, attachLoadEarlier, attachHistoryEdge, onLoadEarlier, onRetryOlder],
  );

  // ── imperative handle ──────────────────────────────────────────────────────────────────────

  useImperativeHandle(
    ref,
    () => ({
      jumpToLatest() {
        feed.current?.jumpToLatest();
      },
      follow() {
        feed.current?.follow();
      },
      reveal(key) {
        feed.current?.reveal(key);
      },
    }),
    [],
  );

  // ── the rows' context ──────────────────────────────────────────────────────────────────────

  // Messenger rows read their predecessor (grouping, day breaks): the order, rebuilt when membership changes.
  const messengerMode = CAPABILITIES.messaging.enabled && messenger !== null;
  const order = useMemo(() => (messengerMode ? buildOrder(membership.ids) : null), [messengerMode, membership.ids]);
  const t = useCopy();
  const someone = t('chat.messenger.someone');

  const rowContext = useMemo<TimelineContext>(
    () => ({
      index,
      messageCount: membership.messageCount,
      density,
      showTimestamps,
      messenger,
      order,
      someone,
    }),
    [index, membership.messageCount, density, showTimestamps, messenger, order, someone],
  );

  const rowServices = useMemo<RowServices>(
    () => ({
      store: markdown.store,
      gate,
      ensureRendered: (slot) => {
        ensureRendered([slot]);
      },
      messenger: {
        react: (slot, emoji, reacted) => latest.current.actions.messenger?.react(slot, emoji, reacted),
        reply: (slot) => latest.current.actions.messenger?.reply(slot),
        openThread: (slot) => latest.current.actions.messenger?.openThread(slot),
        edit: (slot) => latest.current.actions.messenger?.edit(slot),
        remove: (slot) => latest.current.actions.messenger?.remove(slot),
        retrySend: (slot) => latest.current.actions.messenger?.retrySend(slot),
        jumpTo: (messageId) => latest.current.actions.messenger?.jumpTo(messageId),
        call: (media) => latest.current.actions.messenger?.call?.(media),
      } satisfies MessengerRowActions,
    }),
    [markdown, gate, ensureRendered],
  );

  return (
    <RowServicesContext value={rowServices}>
      <TranscriptFeed<TimelineContext>
        ref={feed}
        label={label}
        rows={membership.ids}
        prepended={membership.prepended}
        follow={follow}
        gate={gate}
        busy={state.edge === 'loading'}
        Row={TimelineArticle}
        rowContext={rowContext}
        header={header}
        headerRef={historyEdgeEl}
        {...(onHistoryEdgeFocus === undefined ? {} : { onHeaderFocus: onHistoryEdgeFocus })}
        arrivedAt={arrivedAt}
        prefetch={PREFETCH}
        onStartNear={onStartNear}
        subscribePrepend={subscribePrepend}
        onRange={onRange}
        onExitStart={onExitStart}
        onExitEnd={onExitEnd}
      />
    </RowServicesContext>
  );
});
