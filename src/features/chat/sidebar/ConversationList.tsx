/**
 * The conversation list (sidebar column, drawer, or the compact layout's main pane): a virtualized listbox
 * of conversation summaries, newest first, paged with an inline edge (loading / error + Retry / end) and an
 * explicit "Load more conversations" control for keyboard and assistive-technology users.
 *
 * Rows are listbox options (VirtualList): the title on one line. Rows are grouped by recency (Today, This
 * week, Earlier) under small labels the list draws for sighted users; each row carries its last update (Intl,
 * catalog locale) as visually hidden text, so assistive technology hears when a conversation is from. The open
 * conversation is the current row (`aria-current="page"`: choosing a row navigates, it is not a form selection),
 * drawn with the list's pill fill and a semibold title against the others' regular weight — the cue that is not
 * colour, so the list draws no tick.
 *
 * The groups are worked out when the list's data changes (a page, a refetch), against the clock at that moment.
 *
 * Messenger mode (`messaging.enabled`) splits the list in two with a segmented control (A2.40, UI-SPEC § 8): the
 * assistant chats a person came for (by recency, pinned first), and Messages — direct messages, groups and channels,
 * each in its section, with the unread count on the segment and "New message" at the top. It opens on the kind of
 * the open conversation. A search looks at every kind, without the split. A build without the Code tab has messages only
 * (one chat, step 17, D4): the Messages view alone, with no split, and the assistant list is never asked for.
 *
 * Power features (config/capabilities.ts › chat), each absent with its switch off:
 *  - search: a search field above the list; its words (debounced) filter the list on the server (`q`), and a
 *    search with no results says so instead of the empty state.
 *  - conversationActions: rename, pin and delete in a ContextMenu over the list (right click, long press, Shift+F10
 *    or the Menu key on a row; the conversation header's More menu is the visible path), and pinned conversations
 *    on top under "Pinned" (each pinned row says so for assistive technology).
 *
 * The footer's controls come and go with the paging state, often under keyboard focus: "Load more" gives way
 * to the Retry when a page fails and to the end of the list after the last page; the Retry gives way to "Load
 * more" (or the end) once its page arrives. Focus moves along each time — to the control that took the place,
 * or to the last conversation at the end — and never falls to <body>.
 */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { ConversationKind, ConversationSummary } from '../../../api/contract/index.ts';
import { useRowIntent, type RowPrefetchContext } from '../../../app/prefetch/intent.ts';
import { toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { useRenderProbe } from '../../../dev/probes.ts';
import {
  Button,
  ContextMenu,
  PageEdge,
  SegmentedControl,
  StateView,
  Text,
  TextField,
  VirtualList,
  VisuallyHidden,
  type VirtualListHandle,
} from '@cuckcode/ui';
import { cx } from '../../../app/markdown/props.ts';
import { formatShortTimestamp, recencySection } from '../format.ts';
import { useChatRuntime } from '../state/hooks.ts';
import { conversationQueryOptions, conversationsQueryOptions, messagesQueryOptions } from '../state/queries.ts';
import { ConversationBadge, ConversationMark } from '../messenger/ConversationMark.tsx';
import { messengerConversationsQueryOptions } from '../messenger/queries.ts';
import { useBlockedIds } from '../../../app/moderation/queries.ts';
import { useConversationActions } from './conversation-actions.tsx';
import { CHATS_ON_SESSIONS, mergeChats, sessionChatsQueryOptions, sessionSummary } from '../sessions/chats.ts';
import type { ListProjectlessChatsResult } from '../../../api/contract/index.ts';
import { lastListView, rememberListView, type ListView } from './list-view.ts';
import styles from './sidebar.module.css';

/** Typing pauses this long before the search is sent (ms). */
const SEARCH_DEBOUNCE_MS = 300;

/** Pinned conversations first (CAPABILITIES.chat.conversationActions), each group in the server's order. */
function pinnedFirst(list: readonly ConversationSummary[]): readonly ConversationSummary[] {
  if (!CAPABILITIES.chat.conversationActions || !list.some((conversation) => conversation.pinned)) return list;
  return [
    ...list.filter((conversation) => conversation.pinned),
    ...list.filter((conversation) => !conversation.pinned),
  ];
}

/** The search words, sent once typing pauses. */
function useDebounced(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [value]);
  return settled;
}

export interface ConversationListHandle {
  /**
   * Focuses the row of `conversationId` (or the first row when it is not listed), bringing it into view.
   * False while the list has no rows to focus (loading, failed, empty).
   */
  focusConversation(conversationId: string): boolean;
}

export interface ConversationListProps {
  /** The open conversation (the current row). */
  readonly activeId: string | null;
  readonly onChoose: (conversation: ConversationSummary) => void;
  /**
   * `page`: the compact layout's list page, whose rows keep a usable share of a short viewport (the page then
   * scrolls as a whole); `sidebar` (default): the column or drawer, which the shell sizes.
   */
  readonly placement?: 'sidebar' | 'page';
  /** Messenger mode: "New message" at the top of the Messages view; absent: no button. */
  readonly onNewMessage?: () => void;
  readonly ref?: Ref<ConversationListHandle>;
}

/** The sections' order under "Pinned" (messenger mode). */
const KIND_ORDER: readonly ConversationKind[] = ['direct', 'group', 'channel', 'assistant'];

/** Messenger mode's list: pinned first (both kinds), then each kind's section, newest first within each. */
function sectioned(
  messenger: readonly ConversationSummary[],
  assistant: readonly ConversationSummary[],
): readonly ConversationSummary[] {
  const pinned = CAPABILITIES.chat.conversationActions;
  const all = [...messenger, ...assistant];
  return [
    ...(pinned ? all.filter((conversation) => conversation.pinned) : []),
    ...KIND_ORDER.flatMap((kind) =>
      all.filter((conversation) => conversation.kind === kind && !(pinned && conversation.pinned)),
    ),
  ];
}

const getKey = (conversation: ConversationSummary): string => conversation.id;

/**
 * A row the user may be about to open (the pointer resting on it, focus, a press): its record and its newest page
 * of messages, with the options ConversationView and the history read them with, so opening finds them cached.
 */
function prefetchConversation(conversationId: string, { queryClient, api }: RowPrefetchContext): Promise<unknown> {
  // A chat on sessions is the surface's to read (it loads with it).
  const sessions = CHATS_ON_SESSIONS
    ? queryClient.getQueryData<ListProjectlessChatsResult>(sessionChatsQueryOptions(api).queryKey)
    : undefined;
  if (sessions?.chats.some((chat) => chat.id === conversationId) === true) return Promise.resolve();
  return Promise.all([
    queryClient.query(conversationQueryOptions(api, conversationId)),
    queryClient.infiniteQuery(messagesQueryOptions(api, conversationId)),
  ]);
}

/** The paging edge's state as PageEdge shows it (its `data-state`). */
type FooterEdge = 'idle' | 'loading' | 'error' | 'end';

/** The rendered option closest to the end of the list (the footer sits right after it). */
function lastRenderedOption(footer: HTMLElement): HTMLElement | null {
  const scroller = footer.closest('[data-virtuoso-scroller]');
  const options = scroller?.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]');
  return options === undefined || options.length === 0 ? null : (options[options.length - 1] ?? null);
}

/** The footer edge's Retry (inside PageEdge's error state), if shown. */
const edgeRetryOf = (footer: HTMLElement): HTMLButtonElement | null =>
  footer.querySelector<HTMLButtonElement>('[data-state="error"] button');

const focusLost = (): boolean => {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
};

export const ConversationList = memo(function ConversationList({
  activeId,
  onChoose,
  placement = 'sidebar',
  onNewMessage,
  ref,
}: ConversationListProps) {
  useRenderProbe('chat.sidebar');
  const t = useCopy();
  const runtime = useChatRuntime();
  const { api } = runtime.services;
  const [search, setSearch] = useState('');
  const words = useDebounced(CAPABILITIES.chat.search ? search.trim() : '');
  const searching = words !== '';
  // Messenger mode lists the other kinds on their own (a search looks at every kind); off, assistant ones only.
  // Messenger mode (CAPABILITIES.messaging.enabled) lists its kinds first, in sections, and the assistant ones under
  // "Assistant"; a search looks at every kind. Off: the assistant conversations alone.
  const kind = CAPABILITIES.messaging.enabled && searching ? undefined : 'assistant';
  // Without the Code tab the Chat tab has messages only (D4): the assistant list is never asked for.
  const query = useInfiniteQuery({
    ...conversationsQueryOptions(api, words, kind),
    enabled: CHATS_ON_SESSIONS || (CAPABILITIES.messaging.enabled && searching),
  });
  const sections = useInfiniteQuery({
    ...messengerConversationsQueryOptions(api),
    enabled: CAPABILITIES.messaging.enabled && !searching,
  });
  const { data, refetch } = query;
  // On sessions (../sessions/chats.ts) the assistant chats are the person's chats, beside the conversations the import
  // has not brought in yet.
  const fromSessions = useQuery({ ...sessionChatsQueryOptions(api), enabled: CHATS_ON_SESSIONS });
  const untitled = t('chat.sidebar.untitled');
  const actions = useConversationActions(activeId);
  const split = CAPABILITIES.messaging.enabled && !searching && CHATS_ON_SESSIONS;
  const blocked = useBlockedIds();
  // A direct conversation with someone the user blocked leaves the list (the server drops it too).
  const messenger = useMemo(
    () =>
      sections.data?.pages
        .flatMap((page) => page.data.toReversed())
        .filter(
          (summary) => summary.kind !== 'direct' || !summary.participants.some((person) => blocked.has(person.id)),
        ),
    [sections.data, blocked],
  );
  // The view follows the open conversation's kind until the person picks one; with none open (the phone's list
  // page) it is the one last shown, so Back from a direct message returns to the messages.
  const [picked, setPicked] = useState<ListView | null>(null);
  const activeIsMessage = activeId !== null && messenger?.some((summary) => summary.id === activeId) === true;
  const view: ListView = !CHATS_ON_SESSIONS
    ? 'messages'
    : (picked ?? (activeIsMessage ? 'messages' : activeId === null ? lastListView() : 'assistant'));
  useEffect(() => {
    rememberListView(view === 'messages');
  }, [view]);
  const withSections = CAPABILITIES.messaging.enabled && !searching && view === 'messages';
  /** Messages only and messenger mode off: nothing to list. */
  const nothing = !CHATS_ON_SESSIONS && !CAPABILITIES.messaging.enabled;
  // Paging follows the list on screen: the Messages view pages the messenger kinds.
  const paged = withSections ? sections : query;
  const { fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = paged;
  const unreadMessages = messenger?.reduce((sum, summary) => sum + (summary.unreadCount > 0 ? 1 : 0), 0) ?? 0;

  // Pages are ascending (oldest → newest within a page) and fetched newest-first: reverse each for display.
  const items = useMemo(() => {
    if (nothing) return [];
    if (withSections) return messenger === undefined ? undefined : sectioned(messenger, []);
    if (data === undefined) return undefined;
    const listed = data.pages.flatMap((page) => page.data.toReversed());
    // Messages only: a search lists the messenger kinds.
    if (!CHATS_ON_SESSIONS) return pinnedFirst(listed.filter((one) => one.kind !== 'assistant'));
    const chats = fromSessions.data?.chats;
    if (chats === undefined) return undefined;
    // A temporary chat is never listed (it shows only while it is open, as a draft does).
    const sessions = chats
      .filter((chat) => chat.temporary !== true || chat.id === activeId)
      .map((chat) => sessionSummary(chat, untitled));
    return pinnedFirst(mergeChats(sessions, listed, { words, activeId }));
  }, [nothing, data, messenger, withSections, fromSessions.data, untitled, words, activeId]);
  const { refetch: refetchSessions } = fromSessions;
  const { refetch: refetchSections } = sections;
  const retry = useCallback(() => {
    if (CHATS_ON_SESSIONS || searching) void refetch();
    if (CHATS_ON_SESSIONS) void refetchSessions();
    if (withSections) void refetchSections();
  }, [refetch, refetchSections, refetchSessions, withSections, searching]);
  const sessionsStatus = CHATS_ON_SESSIONS ? fromSessions.status : 'success';
  const status = nothing
    ? 'success'
    : withSections
      ? sections.status
      : sessionsStatus === 'success' || query.status === 'error'
        ? query.status
        : sessionsStatus;
  const state = toAsyncState(
    {
      status,
      data: items,
      error:
        withSections && sections.error !== null
          ? sections.error
          : CHATS_ON_SESSIONS && fromSessions.error !== null
            ? fromSessions.error
            : query.error,
    },
    retry,
  );

  // Reaching the end loads the next page by itself: the end scrolling into view (Virtuoso's endReached), and focus
  // arriving on "Load more" — Chromium scrolls a focused control into view, WebKit does not scroll the list for it.
  const loadMore = useCallback(() => {
    if (!hasNextPage || isFetchingNextPage) return;
    void fetchNextPage({ cancelRefetch: false });
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  // ── focus handover in the footer ────────────────────────────────────────────────────────────
  const footerRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLButtonElement | null>(null);
  /** A footer control was activated from the keyboard (focus in the footer): its successor takes focus. */
  const handover = useRef(false);
  const armHandover = useCallback(() => {
    handover.current = footerRef.current?.contains(document.activeElement) === true;
  }, []);
  // Focus going anywhere else (not lost: moved) ends the handover.
  useEffect(() => {
    const onFocusIn = (event: globalThis.FocusEvent): void => {
      if (event.target instanceof Node && footerRef.current?.contains(event.target) !== true) handover.current = false;
    };
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  const listRef = useRef<VirtualListHandle>(null);
  const rowIntent = useRowIntent('chat', prefetchConversation);
  const itemsRef = useRef(items);
  useLayoutEffect(() => {
    itemsRef.current = items;
  });

  /** Where focus goes when the focused footer control disappeared: its successor, or the last row. */
  const rescueFooterFocus = useCallback((edge: FooterEdge, leaving: HTMLElement | null) => {
    const footer = footerRef.current;
    if (!footer) return;
    const retry = edge === 'error' ? edgeRetryOf(footer) : null;
    const more =
      loadMoreRef.current?.isConnected === true && loadMoreRef.current !== leaving ? loadMoreRef.current : null;
    const target = retry ?? more ?? (edge === 'end' ? lastRenderedOption(footer) : null);
    target?.focus();
    // The last row: through the list's keyboard move, which keeps it in view and focused while the rows of the
    // page that just arrived are laid out (on a busy machine they render a commit later and can push it out of
    // Virtuoso's range, which would leave focus parked on the listbox).
    const key = target?.getAttribute('role') === 'option' ? target.dataset['key'] : undefined;
    if (key !== undefined) listRef.current?.focusKey(key);
  }, []);

  /**
   * "Load more" sits in its own wrapper after the PageEdge, so when both change in one commit the PageEdge's
   * new content (the Retry, the end marker) is in the DOM before this button's ref cleanup runs — and that
   * runs before React removes the button: focus moves on without passing through <body>.
   */
  const attachLoadMore = useCallback(
    (element: HTMLButtonElement | null) => {
      loadMoreRef.current = element;
      if (element === null) return undefined;
      if (handover.current && focusLost()) element.focus();
      return () => {
        if (loadMoreRef.current === element) loadMoreRef.current = null;
        if (document.activeElement !== element) return;
        const state = footerRef.current?.querySelector('[data-state]')?.getAttribute('data-state');
        handover.current = true;
        rescueFooterFocus(state === 'error' || state === 'end' || state === 'loading' ? state : 'idle', element);
      };
    },
    [rescueFooterFocus],
  );

  const retryMore = useCallback(() => {
    armHandover();
    loadMore();
  }, [armHandover, loadMore]);

  const pressLoadMore = useCallback(() => {
    armHandover();
    loadMore();
  }, [armHandover, loadMore]);

  useImperativeHandle(
    ref,
    () => ({
      focusConversation(conversationId) {
        const list = itemsRef.current;
        const handle = listRef.current;
        const first = list?.[0];
        if (!handle || !list || first === undefined) return false;
        // The row takes focus as soon as it is mounted (a list that just mounted renders its rows a frame
        // later; a row further down is scrolled into view first).
        handle.focusKey(list.some((conversation) => conversation.id === conversationId) ? conversationId : first.id);
        return true;
      },
    }),
    [],
  );

  const onEndReached = useCallback(() => {
    if (!isFetchNextPageError) loadMore();
  }, [isFetchNextPageError, loadMore]);

  const sectionOf = useCallback(
    (conversation: ConversationSummary): CopyText => {
      if (CAPABILITIES.chat.conversationActions && conversation.pinned) return t('chat.sidebar.sections.pinned');
      if (withSections) {
        switch (conversation.kind) {
          case 'direct':
            return t('chat.messenger.sidebar.sections.direct');
          case 'group':
            return t('chat.messenger.sidebar.sections.groups');
          case 'channel':
            return t('chat.messenger.sidebar.sections.channels');
          case 'assistant':
            return t('chat.messenger.sidebar.sections.assistant');
        }
      }
      return t(`chat.sidebar.sections.${recencySection(conversation.updatedAt)}`);
    },
    [t, withSections],
  );

  // The row the context menu acts on: the one right-clicked, long-pressed or focused for Shift+F10 / Menu.
  const [target, setTarget] = useState<string | null>(null);
  const menuAreaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const area = menuAreaRef.current;
    if (!CAPABILITIES.chat.conversationActions || area === null) return undefined;
    const onContextMenu = (event: MouseEvent): void => {
      const option = event.target instanceof Element ? event.target.closest<HTMLElement>('[role="option"]') : null;
      const key = option?.dataset['key'];
      // Not on a conversation (the footer, a gap): no menu of ours; the browser's own shows.
      if (key === undefined) event.stopPropagation();
      setTarget(key ?? null);
    };
    area.addEventListener('contextmenu', onContextMenu, { capture: true });
    return () => {
      area.removeEventListener('contextmenu', onContextMenu, { capture: true });
    };
  });
  const targeted = target === null ? undefined : items?.find((conversation) => conversation.id === target);
  const menuItems = targeted === undefined ? [] : actions.itemsFor(targeted);

  const renderItem = useCallback(
    (conversation: ConversationSummary, { current }: { readonly current: boolean }) => (
      <ConversationRow conversation={conversation} current={current} />
    ),
    [],
  );

  const edgeState: FooterEdge = isFetchNextPageError
    ? 'error'
    : isFetchingNextPage
      ? 'loading'
      : hasNextPage
        ? 'idle'
        : 'end';
  const footer = (
    <div ref={footerRef} className={styles['footer']}>
      <PageEdge
        state={edgeState}
        loadingLabel={t('chat.sidebar.loadingMore')}
        endLabel={t('chat.sidebar.end')}
        {...(isFetchNextPageError ? { error: toApiErrorBody(paged.error) } : {})}
        onRetry={retryMore}
      />
      <div className={styles['load-more']}>
        {hasNextPage && !isFetchNextPageError ? (
          <Button
            ref={attachLoadMore}
            size="sm"
            variant="ghost"
            loading={isFetchingNextPage}
            onClick={pressLoadMore}
            onFocus={loadMore}
          >
            {t('chat.sidebar.loadMore')}
          </Button>
        ) : null}
      </div>
      <FooterFocus edge={edgeState} handover={handover} onLost={rescueFooterFocus} />
    </div>
  );

  // Loading, failed and empty: the state sits in the column's inline padding, like New chat above it (rows
  // inset themselves, and the scroller stays edge to edge so its scrollbar is at the panel's edge).
  const showsRows = state.status === 'success' && state.data.length > 0;
  const listLabel = searching ? t('chat.sidebar.search.results') : t('chat.sidebar.listLabel');
  return (
    <div className={styles['list-area']}>
      {CAPABILITIES.chat.search ? (
        <div className={styles['search']}>
          <TextField
            type="search"
            label={t('chat.sidebar.search.label')}
            hideLabel
            placeholder={t('chat.sidebar.search.label')}
            value={search}
            onChange={setSearch}
          />
        </div>
      ) : null}
      {split || (withSections && onNewMessage !== undefined) ? (
        <div className={styles['views']}>
          {split ? (
            <SegmentedControl<ListView>
              label={t('chat.sidebar.views.label')}
              value={view}
              options={[
                { value: 'assistant', label: t('chat.sidebar.views.assistant') },
                {
                  value: 'messages',
                  label:
                    unreadMessages > 0
                      ? t('chat.sidebar.views.messagesUnread', { count: unreadMessages })
                      : t('chat.sidebar.views.messages'),
                },
              ]}
              onChange={setPicked}
            />
          ) : null}
          {view === 'messages' && onNewMessage !== undefined ? (
            <Button icon="message" variant="ghost" fullWidth align="start" onClick={onNewMessage}>
              {t('chat.messenger.sidebar.newMessage')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {CAPABILITIES.chat.conversationActions ? actions.dialog : null}
      <div
        className={cx(styles['list'], placement === 'page' && styles['page-list'], !showsRows && styles['list-inset'])}
      >
        <StateView
          state={state}
          label={listLabel}
          isEmpty={(list) => list.length === 0}
          empty={
            searching
              ? {
                  title: t('chat.sidebar.search.empty.title'),
                  description: t('chat.sidebar.search.empty.description'),
                  icon: 'search',
                }
              : {
                  title: t('chat.sidebar.empty.title'),
                  description: t('chat.sidebar.empty.description'),
                  icon: 'routeChat',
                }
          }
          errorTitle={t('chat.sidebar.error')}
        >
          {(list) => {
            const rows = (
              <VirtualList
                ref={listRef}
                items={list}
                getKey={getKey}
                renderItem={renderItem}
                label={listLabel}
                currentKey={activeId}
                onActivate={onChoose}
                rowIntent={rowIntent}
                hasMore={hasNextPage}
                onEndReached={onEndReached}
                footer={footer}
                sectionOf={sectionOf}
                selectionCue="content"
              />
            );
            return (
              <div ref={menuAreaRef} className={styles['virtual']}>
                {CAPABILITIES.chat.conversationActions ? (
                  <ContextMenu
                    label={t('chat.sidebar.actions.label')}
                    items={menuItems}
                    disabled={menuItems.length === 0}
                  >
                    {rows}
                  </ContextMenu>
                ) : (
                  rows
                )}
              </div>
            );
          }}
        </StateView>
      </div>
    </div>
  );
});

interface FooterFocusProps {
  readonly edge: FooterEdge;
  readonly handover: { readonly current: boolean };
  readonly onLost: (edge: FooterEdge, leaving: HTMLElement | null) => void;
}

/**
 * Rendered last in the footer, so its layout effect runs in the commit that changed the footer (Virtuoso may
 * render its footer in a commit of its own), after the footer's DOM is final and before paint: a focused
 * Retry that just disappeared (its page arrived) hands focus to "Load more" or the last row.
 */
function FooterFocus({ edge, handover, onLost }: FooterFocusProps) {
  useLayoutEffect(() => {
    if (handover.current && focusLost()) onLost(edge, null);
  }, [edge, handover, onLost]);
  return null;
}

interface ConversationRowProps {
  readonly conversation: ConversationSummary;
  /** The open conversation: its title is semibold (the others regular), the row's cue that is not colour. */
  readonly current: boolean;
}

const ConversationRow = memo(function ConversationRow({ conversation, current }: ConversationRowProps) {
  const t = useCopy();
  // Messenger mode: a direct, group or channel row shows its picture, presence and unread count.
  const messenger = CAPABILITIES.messaging.enabled && conversation.kind !== 'assistant';
  const unread = messenger && !current && conversation.unreadCount > 0;
  return (
    <div className={styles['row']}>
      {messenger ? <ConversationMark conversation={conversation} /> : null}
      <Text weight={current || unread ? 'semibold' : 'regular'} truncate>
        {conversation.kind === 'channel' && CAPABILITIES.messaging.enabled
          ? t('chat.messenger.channel', { title: conversation.title })
          : conversation.title}
      </Text>
      {unread ? <ConversationBadge count={conversation.unreadCount} /> : null}
      {/* What groups the row (the group label is drawn for sighted users only). */}
      {CAPABILITIES.chat.conversationActions && conversation.pinned ? (
        <VisuallyHidden>{t('chat.sidebar.pinned')}</VisuallyHidden>
      ) : null}
      <VisuallyHidden>
        <Text as="time" dateTime={conversation.updatedAt}>
          {formatShortTimestamp(conversation.updatedAt)}
        </Text>
      </VisuallyHidden>
    </div>
  );
});
