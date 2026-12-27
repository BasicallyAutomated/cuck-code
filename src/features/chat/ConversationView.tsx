/**
 * An open conversation of the chat store (/chat/:conversationId): since one chat step 17 a messenger conversation (a
 * direct, group or channel one, config/capabilities.ts › messaging). An assistant chat is a session, drawn by the one
 * chat's surface (./sessions/SessionThread.tsx); an old assistant conversation the import has not moved yet, and any
 * in a build without the Code tab (decision D4: messages only), says so instead (./sessions/ChatNotMoved.tsx).
 *
 * Header (the conversation title as the page h1; a back control on the compact layout), the thread in its four
 * states — loading, not found / error (with Retry), empty, populated (the virtualized timeline) — and the composer.
 * The composer stays the same element in every state, so focus and the draft never drop.
 *
 * The timeline mounts only once the last screenful is parsed (history) and the brand fonts are ready, so its
 * first measurement is final.
 *
 * Loaded data wins over a later background failure: a record refresh that fails never replaces a thread that is on
 * screen. The heading names the conversation from the first frame when the conversation list already knows it (the
 * focus target of a compact list → thread navigation), and says the conversation could not be loaded when that is the
 * case.
 *
 * The header's More menu: rename, pin, delete (chat.conversationActions), Export… (export.conversations), then mute,
 * report and block (moderation). What messenger mode adds comes from ./messenger/use-conversation-messenger.tsx
 * (members, the offline banner, typing, the thread panel, reactions, replies, edits). Calls (media.calls): the
 * header's Call buttons and a call log's Call back.
 */
import { useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useStore } from 'zustand';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { ConversationSummary, CursorPage } from '../../api/contract/index.ts';
import { paths } from '../../app/route-paths.ts';
import { formatCount, pluralForm, ShellHeader, toApiErrorBody, useShellLayout } from '../../app/shell/index.ts';
import { focusPageHeading } from '../../app/shell/focus.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import {
  EmptyState,
  Menu,
  Skeleton,
  SplitPane,
  Spinner,
  StateView,
  useAnnounce,
  useIntroHold,
  type AsyncState,
  type MenuItemSpec,
  type MessageDensity,
} from '@cuckcode/ui';
import { messengerKeys } from './messenger/queries.ts';
import { useConversationMessenger } from './messenger/use-conversation-messenger.tsx';
import { useInertConversationMessenger } from './messenger/inert.ts';
import { Composer } from './composer/Composer.tsx';
import { useConversationActions } from './sidebar/conversation-actions.tsx';
import { rememberListView } from './sidebar/list-view.ts';
import { useConversationExport, type ConversationExportEntry } from '../../app/export/use-export.tsx';
import { editDraftKey } from './state/ui-store.ts';
import { MarkdownImageContext, MarkdownMentionsContext, MarkdownUiStateContext } from '../../app/markdown/index.ts';
import { cx } from '../../app/markdown/props.ts';
import { createFollowStore } from './state/follow-store.ts';
import { useChatRuntime, useHistory, useMembership, useTimelineState } from './state/hooks.ts';
import { chatKeys, conversationQueryOptions } from './state/queries.ts';
import { ChatTimeline, type ChatTimelineHandle, type RowActions } from './timeline/ChatTimeline.tsx';
import { useBrandFontsReady } from './timeline/fonts.ts';
import { JumpToLatest } from './timeline/JumpToLatest.tsx';
import type { ChatFocusTarget } from './navigation.ts';
import { useCalls } from './calls/use-calls.tsx';
import { useInertMessageLink, useMessageLink } from './message-link.ts';
import { MessageLinkContext } from './timeline/message-link-context.ts';
import { RowModerationContext } from './timeline/moderation-context.ts';
import { useCopyLink } from '../../app/deep-links/use-link.ts';
import { useConversationModeration } from './moderation.tsx';
import { useMeId } from './messenger/use-messenger.ts';
import styles from './chat.module.css';
import { useConversationPluginContext } from './plugins.ts';
import { ChatNotMoved } from './sessions/ChatNotMoved.tsx';

/** Messenger mode's part of the view; the switch picks the hook, so a build with it off drops messenger mode. */
const useMessenger = CAPABILITIES.messaging.enabled ? useConversationMessenger : useInertConversationMessenger;

export interface ConversationViewProps {
  readonly conversationId: string;
  /** Where focus goes once the view is shown (navigation state), if anywhere. */
  readonly initialFocus: ChatFocusTarget | null;
  readonly compact: boolean;
  readonly touch: boolean;
  readonly sendOnEnter: boolean;
  /** The `showTimestamps` setting. */
  readonly showTimestamps: boolean;
  /** The `compactMessages` setting. */
  readonly density: MessageDensity;
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  /** The element that holds the thread and composer. */
  readonly scopeRef: RefObject<HTMLDivElement | null>;
  readonly composerShortcuts: string;
}

/** The conversation as the (already loaded) conversation list has it, if it does: its title and kind. */
function useListedSummary(conversationId: string): ConversationSummary | undefined {
  const queryClient = useQueryClient();
  const list = queryClient.getQueryData<InfiniteData<CursorPage<ConversationSummary>>>(chatKeys.conversations());
  const messenger = CAPABILITIES.messaging.enabled
    ? queryClient.getQueryData<InfiniteData<CursorPage<ConversationSummary>>>(messengerKeys.conversations())
    : undefined;
  return useMemo(() => {
    for (const page of [...(messenger?.pages ?? []), ...(list?.pages ?? [])]) {
      const found = page.data.find((summary) => summary.id === conversationId);
      if (found) return found;
    }
    return undefined;
  }, [list, messenger, conversationId]);
}

/**
 * The header's More menu: rename and pin (`chat.conversationActions`), Export… (`export.conversations`), then
 * delete after the separator. Empty when both are off (then there is no menu).
 */
function conversationMenuItems(
  record: Pick<ConversationSummary, 'id' | 'title' | 'pinned'>,
  actions: ReturnType<typeof useConversationActions>,
  exporter: ConversationExportEntry | null,
): MenuItemSpec[] {
  const items = CAPABILITIES.chat.conversationActions ? actions.itemsFor(record) : [];
  if (exporter === null) return items;
  const separator = items.findIndex((item) => 'separator' in item);
  const exportItem = exporter.itemFor(record.id);
  return separator < 0 ? [...items, exportItem] : [...items.slice(0, separator), exportItem, ...items.slice(separator)];
}

/** `?message=` handling, picked by the switch so a build without deep links drops it. */
const useLinkedMessage = CAPABILITIES.reach.deepLinks ? useMessageLink : useInertMessageLink;

/**
 * An open conversation of the chat store. Only messenger conversations are drawn here (one chat, step 17): an
 * assistant chat is a session (./sessions/SessionThread.tsx), and an old one the import has not moved yet says so
 * (./sessions/ChatNotMoved.tsx), as does any assistant chat in a build without the Code tab (D4: messages only).
 */
export function ConversationView(props: ConversationViewProps) {
  const { api } = useChatRuntime().services;
  const listed = useListedSummary(props.conversationId);
  const record = useQuery({
    ...conversationQueryOptions(api, props.conversationId),
    select: (found) => ({ kind: found.kind, title: found.title }),
  }).data;
  const kind = record?.kind ?? listed?.kind;
  if (kind === 'assistant' || (kind !== undefined && !CAPABILITIES.messaging.enabled))
    return <ChatNotMoved title={record?.title ?? listed?.title} compact={props.compact} />;
  return <ConversationThread {...props} listed={listed} />;
}

function ConversationThread({
  conversationId,
  initialFocus,
  compact,
  touch,
  sendOnEnter,
  showTimestamps,
  density,
  composerRef,
  scopeRef,
  composerShortcuts,
  listed,
}: ConversationViewProps & { readonly listed: ConversationSummary | undefined }) {
  const t = useCopy();
  const announce = useAnnounce();
  const runtime = useChatRuntime();
  const { api, markdown } = runtime.services;
  const editingSlot = useStore(runtime.ui.store, (state) => state.editing[conversationId]);
  const conversationActions = useConversationActions(conversationId);
  // "Export…" in the same More menu (capability `export.conversations`; null when off).
  const exporter = useConversationExport();
  const conversation = useQuery(conversationQueryOptions(api, conversationId));
  const history = useHistory(runtime, conversationId);
  const { controller } = history;
  const { index } = controller;
  const timelineState = useTimelineState(controller);
  const membership = useMembership(index);
  const fontsReady = useBrandFontsReady();
  const listedTitle = listed?.title;
  const { layout } = useShellLayout();
  const [follow] = useState(() => createFollowStore());
  /** Focus is in the history edge ("Load earlier", Retry): "Jump to latest" must not cover it. */
  const [edgeFocused, setEdgeFocused] = useState(false);
  const timelineRef = useRef<ChatTimelineHandle>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);

  const record = conversation.data;
  const kind = record?.kind ?? listed?.kind;
  const messengerActive = CAPABILITIES.messaging.enabled && kind !== undefined && kind !== 'assistant';
  // Back to the phone's list shows the view of the conversation left (Assistant or Messages, A2.40).
  useEffect(() => {
    if (kind !== undefined) rememberListView(messengerActive);
  }, [kind, messengerActive]);
  // Calls (messenger conversations): the header's Call buttons and a call log's Call back.
  const calls = useCalls(conversationId, messengerActive ? kind : undefined);
  // `?message=` (a message's deep link, reach.deepLinks): that message brought into view once it is loaded.
  useLinkedMessage(index, timelineRef);
  // "Copy link" in a message's More menu (reach.deepLinks): the message's deep link, once the server has it.
  const copyLink = useCopyLink();
  const copyMessageLink = useCallback(
    (slot: string) => {
      const row = index.get(slot);
      if (row !== undefined && !row.unsent) copyLink('message', [conversationId, row.message.id]);
    },
    [index, copyLink, conversationId],
  );
  // Report, block and mute (capability group `moderation`, ./moderation.tsx).
  const meId = useMeId();
  const moderation = useConversationModeration({ conversationId, record, index, meId });
  useEffect(() => {
    if (record) index.setServerCount(record.messageCount);
  }, [index, record]);

  // A failure counts only where there is nothing to show (TanStack keeps `data` when a refetch fails).
  const recordFailure = record === undefined ? conversation.error : null;
  const historyFailure = history.status === 'error' && !timelineState.ready ? history.error : null;
  const { refetch: refetchRecord } = conversation;
  const { retry: retryHistory } = history;
  // Retry only what failed: refetching a loaded history would request every loaded page again.
  const retry = useCallback(() => {
    if (recordFailure !== null) void refetchRecord();
    if (historyFailure !== null) retryHistory();
  }, [recordFailure, historyFailure, refetchRecord, retryHistory]);

  const failure = recordFailure ?? historyFailure;
  const failureBody = failure === null ? null : toApiErrorBody(failure);
  const ready = timelineState.ready && record !== undefined && fontsReady;
  const state: AsyncState<true> =
    failureBody !== null
      ? { status: 'error', error: failureBody, retry }
      : ready
        ? { status: 'success', data: true }
        : { status: 'loading' };
  // On a start that plays the app's intro, its splash holds until this first screen is drawn.
  useIntroHold(state.status === 'loading');

  // The record's title; else why there is none; else the title the conversation list showed (a placeholder
  // until the record arrives, so a compact list → thread navigation focuses a heading that names it).
  const knownTitle = record?.title ?? (failureBody === null ? listedTitle : undefined);
  const title: CopyText =
    knownTitle !== undefined
      ? t('chat.thread.title', { title: knownTitle })
      : failureBody === null
        ? t('chat.thread.loading')
        : failureBody.code === 'not_found'
          ? t('chat.thread.notFound')
          : t('chat.thread.error');
  // A plugin with `conversations.read` sees this conversation's id and title (plugins.runtime).
  useConversationPluginContext(conversationId, knownTitle);
  /** The heading says something final (a name, or why there is none): it may take focus now. */
  const titleSettled = knownTitle !== undefined || failureBody !== null;

  // Focus requested by the navigation that opened this view (compact list → thread heading; new chat →
  // field). In a layout effect: the control that navigated here is gone in this same commit, so focus moves
  // before anything is painted. The heading takes focus once it names the conversation (screen readers read
  // a focused heading once, not its later text changes).
  const initialFocusDone = useRef(false);
  useLayoutEffect(() => {
    if (initialFocusDone.current || initialFocus === null) return;
    if (initialFocus === 'composer') {
      initialFocusDone.current = true;
      composerRef.current?.focus();
    } else if (titleSettled && headerRef.current) {
      initialFocusDone.current = true;
      focusPageHeading(headerRef.current);
    }
  }, [initialFocus, composerRef, titleSettled]);

  const m = useMessenger({
    runtime,
    conversationId,
    record,
    active: messengerActive,
    index,
    membership,
    ready,
    follow,
    timelineRef,
    composerRef,
    expanded: layout === 'expanded',
    compact,
    density,
    showTimestamps,
    touch,
    sendOnEnter,
  });

  const cancelEdit = useCallback(() => {
    runtime.ui.store.getState().setEditing(conversationId, null);
    composerRef.current?.focus();
  }, [runtime, conversationId, composerRef]);
  const editing = messengerActive && editingSlot !== undefined;

  const actions = useMemo<RowActions>(
    () =>
      m.rowActions === undefined
        ? {}
        : { messenger: calls.start === undefined ? m.rowActions : { ...m.rowActions, call: calls.start } },
    [m.rowActions, calls.start],
  );

  const focusHeading = useCallback(() => {
    if (headerRef.current) focusPageHeading(headerRef.current);
  }, []);

  const onLoadedOlder = useCallback(
    (count: number) => {
      const params = { count: formatCount(count) };
      announce(
        pluralForm(count) === 'one'
          ? t('chat.timeline.loadedOlder.one', params)
          : t('chat.timeline.loadedOlder.other', params),
      );
    },
    [announce, t],
  );

  const feedLabel =
    knownTitle !== undefined ? t('chat.thread.feedLabel', { title: knownTitle }) : t('chat.thread.loading');
  const empty = membership.ids.length === 0;

  // The More menu: rename, pin, Export…, delete (chat.conversationActions, export.conversations), then mute, report
  // and block (moderation).
  const menuItems =
    record === undefined
      ? []
      : [...conversationMenuItems(record, conversationActions, exporter), ...moderation.menuItems];
  const menu =
    menuItems.length > 0 ? <Menu label={t('chat.thread.actions')} icon="more" align="end" items={menuItems} /> : null;
  const headerActions =
    m.headerActions === null && calls.buttons === null ? (
      menu
    ) : (
      <>
        {calls.buttons}
        {m.headerActions}
        {menu}
      </>
    );

  const scope = (
    <div ref={scopeRef} className={cx(styles['conversation'], messengerActive && styles['in-split'])}>
      <div className={styles['thread']}>
        <StateView
          state={state}
          label={t('chat.thread.region')}
          errorTitle={failureBody?.code === 'not_found' ? t('chat.thread.notFound') : t('chat.thread.error')}
          loading={
            // In the thread's column (the messages' and the composer's width), not edge to edge in the panel.
            <div className={styles['placeholder']}>
              <Spinner label={t('states.loadingSection', { section: t('chat.thread.region') })} />
              <Skeleton lines={3} />
            </div>
          }
        >
          {() =>
            empty ? (
              <div className={styles['messenger-empty']}>
                <EmptyState
                  icon="message"
                  title={t('chat.messenger.empty.title', { title: knownTitle ?? '' })}
                  description={t('chat.messenger.empty.description')}
                />
              </div>
            ) : (
              <MarkdownImageContext value={api}>
                <MessageLinkContext value={CAPABILITIES.reach.deepLinks ? copyMessageLink : null}>
                  <RowModerationContext value={moderation.rows}>
                    <MarkdownUiStateContext value={runtime.rowUi}>
                      <div className={styles['timeline']}>
                        <ChatTimeline
                          ref={timelineRef}
                          timeline={controller}
                          label={feedLabel}
                          markdown={markdown}
                          follow={follow}
                          actions={actions}
                          composerRef={composerRef}
                          focusBeforeFeed={focusHeading}
                          onLoadedOlder={onLoadedOlder}
                          onHistoryEdgeFocus={setEdgeFocused}
                          density={density}
                          showTimestamps={showTimestamps}
                          messenger={messengerActive ? m.view : null}
                        />
                        <JumpToLatest
                          follow={follow}
                          suppressed={edgeFocused}
                          onJump={() => {
                            timelineRef.current?.jumpToLatest();
                          }}
                        />
                      </div>
                    </MarkdownUiStateContext>
                  </RowModerationContext>
                </MessageLinkContext>
              </MarkdownImageContext>
            )
          }
        </StateView>
      </div>
      {m.typing}
      <Composer
        draftKey={editing ? editDraftKey(conversationId) : conversationId}
        conversationId={conversationId}
        editing={editing}
        onCancelEdit={cancelEdit}
        store={runtime.ui.store}
        canSend={ready && messengerActive}
        touch={touch}
        sendOnEnter={sendOnEnter}
        onSend={m.send}
        {...(m.composer === undefined ? {} : { messenger: m.composer })}
        fieldShortcuts={composerShortcuts}
        textAreaRef={composerRef}
        actionRef={actionRef}
      />
    </div>
  );

  return (
    <>
      <div ref={headerRef}>
        <ShellHeader
          title={m.title ?? title}
          {...(compact ? { back: { to: paths.route('chat'), label: t('chat.thread.back') } } : {})}
          {...(headerActions === null ? {} : { actions: headerActions })}
        />
      </div>
      {CAPABILITIES.chat.conversationActions ? conversationActions.dialog : null}
      {moderation.dialog}
      {exporter?.dialog}
      {m.banner}
      {/* Mentions are highlighted in the timeline, the thread beside it and the thread sheet alike. */}
      <MarkdownMentionsContext value={m.mentionHandles}>
        {messengerActive && layout === 'expanded' ? (
          <div className={styles['split-host']}>
            <SplitPane
              label={t('chat.messenger.thread.resize')}
              primary={scope}
              secondary={m.sidePanel}
              defaultSize={62}
              min="40%"
              max="80%"
            />
          </div>
        ) : (
          scope
        )}
        {m.overlays}
      </MarkdownMentionsContext>
    </>
  );
}
