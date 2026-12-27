/**
 * The chat page (route `chat/:conversationId?`).
 *
 * Layouts (from the shell):
 *  - expanded / medium: the conversation list lives in the shell's sidebar slot (column / drawer); main shows
 *    the open conversation, or the welcome (with the composer under it) on /chat.
 *  - compact: single pane. /chat IS the conversation list (with New chat); /chat/:id is the thread with a back
 *    control to the list; New chat opens the composer on /chat (navigation state), with a back control too.
 *
 * Focus (focus table): choosing a conversation keeps focus in the list and announces it (expanded/medium) or
 * lands on the thread's heading (compact); New chat puts focus in the composer (closing the drawer first on
 * medium, so the field is never behind the modal). Back to the compact list (from a thread or the new-chat
 * composer) returns focus to where the user left: the conversation they came from, or New chat.
 *
 * On sessions (./sessions/chats.ts, one chat step 15) a chat opens as the one chat (the Code tab's projectless chat:
 * its transcript and composer, steering, versions, Archive, Delete and Clear); New chat's first message starts one.
 * Messenger conversations keep their own view; an old chat the import has not brought in yet says so. A build without
 * the Code tab has messages only (one chat, step 17, D4): no New chat, and /chat points at the messages.
 *
 * Short pages (a small window or zoomed text) give the thread a guaranteed share of the height (see
 * chat.module.css) and drop the composer's keyboard hint.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type { ConversationSummary } from '../../api/contract/index.ts';
import { CONVERSATION_PARAM, paths } from '../../app/routes.ts';
import {
  ShellHeader,
  ShellSidebar,
  useHideBottomTabs,
  useShellLayout,
  useShortcutRegistry,
} from '../../app/shell/index.ts';
import { focusPageHeading, isFocusLost } from '../../app/shell/focus.ts';
import { useServices } from '../../app/services.ts';
import { useCopy } from '../../copy/index.ts';
import { useRenderProbe } from '../../dev/probes.ts';
import { IconButton, Spinner, useAnnounce, type MessageDensity } from '@cuckcode/ui';
import { useSettingsQuery } from '../../app/server-settings.ts';
import styles from './chat.module.css';
import { ConversationView } from './ConversationView.tsx';
import { readChatLocationState, type ChatLocationState } from './navigation.ts';
import { NewChatView } from './NewChatView.tsx';
import { CHAT_SHORTCUT_IDS, useChatShortcuts } from './shortcuts.ts';
import { ConversationList, type ConversationListHandle } from './sidebar/ConversationList.tsx';
import { ConversationSidebar } from './sidebar/ConversationSidebar.tsx';
import { useChatRuntime } from './state/hooks.ts';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { NewMessageDialog } from './messenger/NewMessageDialog.tsx';
import { useOpenDirect } from './messenger/use-open-direct.ts';
import { useMessengerLive } from './messenger/use-messenger.ts';
import { useInertLive, useInertOpenDirect } from './messenger/inert.ts';
import { useInertSharedDraft, useSharedDraft } from './share.ts';
import { CHATS_ON_SESSIONS } from './sessions/chats.ts';
import { SessionThread } from './sessions/SessionThread.tsx';
import { MessagesHome } from './sessions/ChatNotMoved.tsx';

/** Messenger mode's live updates and `?to=`; picked by the switch so a build with it off drops them. */
const useLive = CAPABILITIES.messaging.enabled ? useMessengerLive : useInertLive;
const useOpenDirectConversation = CAPABILITIES.messaging.enabled ? useOpenDirect : useInertOpenDirect;
/** `?shared=` from the share target (reach.shareTarget; dev/e2e builds can turn it on per page with `?shareTarget`). */
const useShared = CAPABILITIES.reach.shareTarget || __DEV_SURFACES__ ? useSharedDraft : useInertSharedDraft;

export function ChatPage() {
  useRenderProbe('chat.page');
  const t = useCopy();
  const announce = useAnnounce();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();
  const conversationId = params[CONVERSATION_PARAM] ?? null;
  const { layout, sidebarOpen, closeSidebar } = useShellLayout();
  const compact = layout === 'compact';
  const { platform } = useServices();
  const runtime = useChatRuntime();
  const registry = useShortcutRegistry();
  const settings = useSettingsQuery();
  const navigationState = readChatLocationState(location.state);
  const pageRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const scopeRef = useRef<HTMLDivElement>(null);

  const touch = platform.formFactor === 'mobile' || !platform.finePointer;
  const sendOnEnter = settings.data?.general.sendOnEnter ?? true;
  const showTimestamps = settings.data?.general.showTimestamps ?? true;
  const density: MessageDensity = settings.data?.general.compactMessages === true ? 'compact' : 'comfortable';

  const short = useShortPage(pageRef);
  // Messenger mode: live updates while chat is on screen, and `?to=<person>` opens their direct conversation.
  useLive(runtime);
  const openingDirect = useOpenDirectConversation(runtime);
  useShared(runtime, conversationId);

  const newChat = useCallback(() => {
    // From the drawer (medium): close it first, or the composer that takes focus would be behind the modal.
    if (layout !== 'expanded' && sidebarOpen) closeSidebar();
    const state: ChatLocationState = { focus: 'composer', ...(compact ? { compose: true } : {}) };
    void navigate(paths.route('chat'), { state });
  }, [navigate, compact, layout, sidebarOpen, closeSidebar]);

  const choose = useCallback(
    (conversation: ConversationSummary) => {
      if (compact) {
        const state: ChatLocationState = { focus: 'heading' };
        void navigate(paths.conversation(conversation.id), { state });
        return;
      }
      if (conversation.id !== conversationId) void navigate(paths.conversation(conversation.id));
      announce(t('chat.sidebar.opened', { title: conversation.title }));
    },
    [compact, conversationId, navigate, announce, t],
  );

  useChatShortcuts(registry, {
    newChat,
    focusComposer: () => {
      composerRef.current?.focus();
    },
  });

  const composerShortcuts = registry.ariaKeyShortcuts(CHAT_SHORTCUT_IDS.focusComposer);
  const newChatShortcuts = registry.ariaKeyShortcuts(CHAT_SHORTCUT_IDS.newChat);
  const shared = {
    initialFocus: navigationState.focus ?? null,
    compact,
    touch,
    sendOnEnter,
    showTimestamps,
    density,
    composerRef,
    scopeRef,
    composerShortcuts,
    short,
  };

  // Which view main shows, and the one it showed before (compact back → list focus).
  const view: ChatView =
    conversationId !== null
      ? { kind: 'thread', conversationId }
      : compact && navigationState.compose !== true
        ? { kind: 'list' }
        : { kind: 'compose' };
  const [views, setViews] = useState<{ readonly current: ChatView; readonly previous: ChatView | null }>({
    current: view,
    previous: null,
  });
  if (!sameView(views.current, view)) setViews({ current: view, previous: views.current });
  // A phone in a conversation: the bottom tabs step aside, the header's back returns (A2.40, UI-SPEC § 2.2).
  useHideBottomTabs(compact && view.kind === 'thread');

  let main;
  if (openingDirect) {
    main = (
      <div className={styles['opening']}>
        <Spinner label={t('chat.messenger.opening')} />
      </div>
    );
  } else if (view.kind === 'thread') {
    const conversation = (
      <ConversationView key={view.conversationId} conversationId={view.conversationId} {...shared} />
    );
    // On sessions (./sessions/chats.ts) a chat is the one chat's surface; the chat store's conversations not brought
    // into a session yet, and messenger conversations, keep their view.
    main = CHATS_ON_SESSIONS ? (
      <SessionThread
        key={view.conversationId}
        id={view.conversationId}
        compact={compact}
        fallback={() => conversation}
        composerRef={composerRef}
      />
    ) : (
      conversation
    );
  } else if (view.kind === 'list') {
    main = <CompactList cameFrom={views.previous} onChoose={choose} onNewChat={newChat} shortcuts={newChatShortcuts} />;
  } else {
    // A build without the Code tab has no assistant chat to start (D4): /chat is the messages.
    main = CHATS_ON_SESSIONS ? <NewChatView key={location.key} {...shared} /> : <MessagesHome />;
  }

  return (
    <div ref={pageRef} className={styles['page']}>
      {main}
      {compact ? null : (
        <ShellSidebar label={t('chat.sidebar.label')}>
          <ConversationSidebar
            activeId={conversationId}
            onChoose={choose}
            onNewChat={newChat}
            newChatShortcuts={newChatShortcuts}
          />
        </ShellSidebar>
      )}
    </div>
  );
}

type ChatView =
  | { readonly kind: 'thread'; readonly conversationId: string }
  | { readonly kind: 'list' }
  | { readonly kind: 'compose' };

const sameView = (a: ChatView, b: ChatView): boolean =>
  a.kind === b.kind && (a.kind !== 'thread' || b.kind !== 'thread' || a.conversationId === b.conversationId);

interface CompactListProps {
  /** The view the user came back from (Back from a thread or the new-chat composer), if any. */
  readonly cameFrom: ChatView | null;
  readonly onChoose: (conversation: ConversationSummary) => void;
  readonly onNewChat: () => void;
  readonly shortcuts: string;
}

/**
 * The compact layout's conversation list (main pane). Coming back to it, focus returns to where the user
 * left — the control that took them away (the conversation's row, or New chat) — when nothing else has it:
 * the Back control that brought them here is gone, and the page did not change, so RouteFocus does not run.
 */
function CompactList({ cameFrom, onChoose, onNewChat, shortcuts }: CompactListProps) {
  const t = useCopy();
  const headerRef = useRef<HTMLDivElement>(null);
  const newChatRef = useRef<HTMLButtonElement>(null);
  const [composing, setComposing] = useState(false);
  const listRef = useRef<ConversationListHandle>(null);
  const paneRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (cameFrom === null || cameFrom.kind === 'list' || !isFocusLost()) return;
    if (cameFrom.kind === 'compose') {
      newChatRef.current?.focus();
      return;
    }
    // The page heading holds focus (never <body>) until the conversation's row is mounted and takes it; it
    // stays there when the list has no rows (still loading, failed, empty). A list that just mounted scrolls
    // only once it has measured itself: the request is repeated for a few frames, until the row has focus
    // (or the user has moved it elsewhere).
    if (headerRef.current) focusPageHeading(headerRef.current);
    // A user who scrolls the list meanwhile (wheel, touch, pointer, a key) has taken over: the requests stop, or
    // the next one would scroll the list back under them.
    const holder = document.activeElement;
    const pane = paneRef.current;
    const { conversationId } = cameFrom;
    let frame = 0;
    let request = 0;
    let stopped = false;
    const stop = (): void => {
      stopped = true;
      cancelAnimationFrame(request);
    };
    const gestures = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const type of gestures) pane?.addEventListener(type, stop, { capture: true, passive: true });
    const attempt = (): void => {
      if (stopped || document.activeElement !== holder) return;
      listRef.current?.focusConversation(conversationId);
      frame += 1;
      if (frame < FOCUS_RETURN_FRAMES) request = requestAnimationFrame(attempt);
    };
    attempt();
    return () => {
      cancelAnimationFrame(request);
      for (const type of gestures) pane?.removeEventListener(type, stop, { capture: true });
    };
  }, [cameFrom]);

  return (
    <>
      <div ref={headerRef}>
        <ShellHeader
          title={t('shell.routes.chat')}
          actions={
            <>
              {CAPABILITIES.messaging.enabled ? (
                <IconButton
                  icon="message"
                  label={t('chat.messenger.sidebar.newMessage')}
                  onClick={() => {
                    setComposing(true);
                  }}
                />
              ) : null}
              {CHATS_ON_SESSIONS ? (
                <IconButton
                  ref={newChatRef}
                  icon="newChat"
                  label={t('chat.sidebar.newChat')}
                  onClick={onNewChat}
                  {...(shortcuts === '' ? {} : { 'aria-keyshortcuts': shortcuts })}
                />
              ) : null}
            </>
          }
        />
      </div>
      {CAPABILITIES.messaging.enabled ? <NewMessageDialog open={composing} onOpenChange={setComposing} /> : null}
      <div ref={paneRef} className={styles['list-pane']}>
        <ConversationList ref={listRef} activeId={null} onChoose={onChoose} placement="page" />
      </div>
    </>
  );
}

/** Frames the compact list keeps asking for the row focus returns to (it scrolls once it has measured). */
const FOCUS_RETURN_FRAMES = 10;

/** A page this many root font sizes tall or less is "short" (WCAG 1.4.10 reflow sizes, zoomed text). */
const SHORT_PAGE_REM = 30;

/**
 * True while the page is short: under SHORT_PAGE_REM root font sizes tall, so it follows both the window
 * size and the text size (200% text doubles the threshold in pixels).
 */
function useShortPage(ref: RefObject<HTMLDivElement | null>): boolean {
  const [short, setShort] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const update = (): void => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setShort(element.getBoundingClientRect().height < SHORT_PAGE_REM * rem);
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return short;
}
