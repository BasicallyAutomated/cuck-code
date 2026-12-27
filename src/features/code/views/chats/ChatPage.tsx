/**
 * A projectless chat in the Code tab (`/code?chat=<session id>`, 2026-11-24): the agent's conversation with no
 * project around it, so no editor, tree, terminal or git. The session picker lists the person's other chats (New
 * session starts another projectless chat: `startProjectlessChat`), Rename and Close work as in a project, and (../../../../app/code/move-into-project) moves it, with its history, into a project, where it then
 * opens. The transcript is a project chat's (the chat surface's rows, src/app/chat-surface/ChatMessage.tsx): the
 * reply's text and its cards, its notes, Stopped and Failed with Retry, supervisor notes, compaction dividers, and the
 * chat's actions (Copy, Edit, Resend, Regenerate, Fork, a reply's rewind; no files to go back here); the composer
 * (./ChatComposer.tsx) has a project session's options.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import type { CodeSession } from '../../../../api/contract/index.ts';
import { CAPABILITIES } from '../../../../../config/capabilities.ts';
import { codeWorkspaceSwitches } from '../../../../app/code/switches.ts';
import { MoveIntoProjectDialog } from '../../../../app/code/move-into-project/MoveIntoProjectDialog.tsx';
import { paths } from '../../../../app/route-paths.ts';
import { useServices } from '../../../../app/services.ts';
import { ShellHeader, toAsyncState, useShellLayout } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { Banner, Button, Callout, IconButton, Inline, Skeleton, StateView } from '@cuckcode/ui';
import { createServerWorkspace } from '../../backend/server-backend.ts';
import { CODE_PROJECT_PARAM } from '../../params.ts';
import { CHATS_QUERY_KEY, CODE_PROJECTS_QUERY_KEY } from '../../queries.ts';
import { createAgentController, type AgentController } from '../../state/agent.ts';
import { preparePage } from '../../state/prepare-page.ts';
import { focusPageHeading } from '../../../../app/shell/focus.ts';
import { useAgentState } from '../../state/workspace.ts';
import { CloseSessionAction } from '../AgentPanel.tsx';
import { SessionPicker } from '../sessions/SessionPicker.tsx';
import { OpenSessionPin } from '../sessions/OpenSessionPin.tsx';
import { OpenSessionSettings } from '../sessions/SessionSettings.tsx';
import styles from '../../code.module.css';
import { CHATS_DRAFT_SCOPE, OneChatComposer } from '../chat/OneChatComposer.tsx';
import { ChatAssistantMenu } from './ChatAssistantMenu.tsx';
import { ChatWorkingProjectMenu } from './ChatWorkingProjectMenu.tsx';
import { ChatOptions } from './chat-options.tsx';
import { useSmallChatPage } from './use-small-chat-page.ts';
import { useAgentCanvasSource } from './one-chat-canvas.tsx';
import { withoutVersions, type MessageControls } from '../../../../app/chat-surface/actions/index.ts';
import { useMessageEditing } from '../message-actions/editing-state.ts';
import { useChatCrew } from './use-chat-crew.tsx';
import { usePanelRequests } from '../../state/panel-requests.ts';
import { OneChatTranscript } from '../chat/OneChatTranscript.tsx';
import { useReplyAnnouncements } from './use-reply-announcements.ts';
import { chatPath } from './paths.ts';
import type {
  CanvasSendContext,
  SessionChatCanvas,
  SessionChatHost,
  SessionChatProps,
} from '../../../../app/session-chat/types.ts';
import { HarnessMenu } from '../../../../app/code/harness/HarnessMenu.tsx';
import { ClaudeAccountMenu } from '../../../../app/code/harness/ClaudeAccountMenu.tsx';
import { AccountPicksMenu } from '../../../../app/code/harness/AccountPicksMenu.tsx';

/** A project is never "empty": it opens, or it fails (the same holds for a chat). */
const never = (): boolean => false;

/** The Code tab's own placing: `/code?chat=<id>`, back to the Code home. */
function useCodeHost(): SessionChatHost {
  const t = useCopy();
  return useMemo(
    () => ({
      pathOf: chatPath,
      back: { to: paths.route('code'), label: t('code.chats.back') },
      leftTo: paths.route('code'),
    }),
    [t],
  );
}

/**
 * A projectless chat; `host` places it in another tab's page (the Chat tab: ./SessionChat.tsx, src/app/session-chat),
 * absent the Code tab's own.
 */
export function ChatPage({
  sessionId,
  host,
  opening,
  onOpened,
  link,
  initialFocus,
  composerRef,
}: { readonly sessionId: string; readonly host?: SessionChatHost } & Pick<
  SessionChatProps,
  'opening' | 'onOpened' | 'link' | 'initialFocus' | 'composerRef'
>) {
  const codeHost = useCodeHost();
  const placed = host ?? codeHost;
  const t = useCopy();
  const { api } = useServices();
  const session = useQuery({
    queryKey: ['code', 'chat', sessionId] as const,
    queryFn: ({ signal }) => api.getCodeSession(sessionId, { signal }),
  });
  const state = toAsyncState(session, () => void session.refetch());
  // A chat's title is the person's own text.
  const title = (
    session.data?.title === undefined || session.data.title === '' ? t('code.chats.untitled') : session.data.title
  ) as CopyText;
  // A reply runs in the chat below: the header's menus wait for its end, as in a project's (they said idle always).
  const [running, setRunning] = useState(false);
  // A reply that ended may have moved where the chat works (its agent's work_in_project): the header reads it again.
  const ranBefore = useRef(false);
  const { refetch } = session;
  useEffect(() => {
    if (ranBefore.current && !running) void refetch();
    ranBefore.current = running;
  }, [running, refetch]);
  // Ctrl+Home from the conversation, with no earlier history to load: the page's heading.
  const page = useRef<HTMLDivElement>(null);
  // A phone: the header's menus are icons, so the title and its controls keep to one line and the conversation keeps
  // its share of the screen (their names stay their labels).
  const compact = useShellLayout().layout === 'compact';
  const focusHeading = useCallback(() => {
    if (page.current !== null) focusPageHeading(page.current);
  }, []);
  // Opened from the compact list: the heading takes focus once it names the chat (a screen reader reads a focused
  // heading once, not its later text). In a layout effect: the row that opened it is gone in this same commit.
  const headingFocused = useRef(false);
  const named = session.data !== undefined;
  useLayoutEffect(() => {
    if (initialFocus !== 'heading' || headingFocused.current || !named) return;
    headingFocused.current = true;
    focusHeading();
  }, [initialFocus, named, focusHeading]);
  // A phone or a short page: the chat's own row and notice are behind "Chat options" in the header (./chat-options.tsx).
  const small = useSmallChatPage(page);
  const [optionsSlot, setOptionsSlot] = useState<HTMLElement | null>(null);
  return (
    <div ref={page} className={styles['page']}>
      <ShellHeader
        title={title}
        {...(placed.back === null ? {} : { back: placed.back })}
        // Which agent answers (2026-11-28), in view at the top; a switch mid-answer waits for the reply's end.
        actions={
          <>
            {/* The chat's custom assistant (chat.assistantPicker), changed on the open chat. */}
            {session.data?.projectless === true ? <ChatAssistantMenu session={session.data} /> : null}
            {/* Where it works (./ChatWorkingProjectMenu.tsx): a project's folder and tools, or none. */}
            {session.data?.projectless === true ? <ChatWorkingProjectMenu session={session.data} /> : null}
            <HarnessMenu sessionId={sessionId} running={running} compact={compact} />
            <ClaudeAccountMenu sessionId={sessionId} running={running} compact={compact} projectless />
            <AccountPicksMenu sessionId={sessionId} compact={compact} />
            {/* The chat's own controls, drawn by the chat below once it is open: in the header as on a project's chat
                pane, or behind "Chat options" on a small page (./chat-options.tsx). */}
            <span ref={setOptionsSlot} className={styles['chat-options']} />
            {/* The host's own (the Chat tab's Share), once the chat is read. */}
            {session.data === undefined ? null : placed.actions?.({ id: sessionId, title })}
          </>
        }
      />
      {/* A bounded box, as a project's (../../code.module.css › `.chat-body`): the conversation scrolls inside it, so it
          opens on its newest message with the composer on screen (it grew the page instead, which opened at the chat's
          first loaded message: 2026-11-29). */}
      <div className={styles[small ? 'chat-body-small' : 'chat-body']}>
        <StateView
          state={state}
          label={t('code.chats.pageLabel')}
          errorTitle={t('code.chats.pageErrorTitle')}
          isEmpty={never}
          loading={
            <div className={styles['content']}>
              <Skeleton lines={6} />
            </div>
          }
        >
          {(loaded) => (
            <ChatConversation
              key={loaded.projectId}
              session={loaded}
              host={placed}
              onRunning={setRunning}
              focusHeading={focusHeading}
              {...(opening === undefined ? {} : { opening })}
              {...(onOpened === undefined ? {} : { onOpened })}
              {...(link === undefined ? {} : { link })}
              {...(initialFocus === undefined ? {} : { initialFocus })}
              {...(composerRef === undefined ? {} : { composerRef })}
              optionsSlot={optionsSlot}
              small={small}
            />
          )}
        </StateView>
      </div>
    </div>
  );
}

/** The chat itself, on a controller over its container (no project behind it: the backend opens nothing). */
function ChatConversation({
  session,
  host,
  onRunning,
  focusHeading,
  opening,
  onOpened,
  link,
  initialFocus,
  composerRef,
  optionsSlot,
  small,
}: Pick<SessionChatProps, 'opening' | 'onOpened' | 'link' | 'initialFocus' | 'composerRef'> & {
  readonly session: CodeSession;
  /** Where the page places the chat (its URL, where it goes once archived). */
  readonly host: SessionChatHost;
  /** Whether a reply runs, for the page's header. */
  readonly onRunning: (running: boolean) => void;
  /** Focuses the page's heading (Ctrl+Home with no earlier history). */
  readonly focusHeading: () => void;
  /** The header's slot for the chat's own controls (null until the header is drawn). */
  readonly optionsSlot: HTMLElement | null;
  /** A phone or a short page: the controls are behind "Chat options" (./chat-options.tsx). */
  readonly small: boolean;
}) {
  const t = useCopy();
  const { api, markdown, platform } = useServices();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [backend] = useState(() => createServerWorkspace({ api, projectId: session.projectId, languageServer: false }));
  const [agent] = useState(() =>
    createAgentController({
      api,
      backend,
      markdown,
      switches: codeWorkspaceSwitches(platform.kind),
      permissionMode: session.permissionMode,
      startSession: () => api.startProjectlessChat({}),
      prepare: preparePage(client, api),
    }),
  );
  useEffect(() => {
    void agent.open(session.id);
    return () => {
      agent.dispose();
      void backend.dispose();
    };
  }, [agent, backend, session.id]);
  const current = useAgentState(agent);
  // A reply's end and an earlier page, said once each in the app's live region.
  useReplyAnnouncements(agent);
  const [moving, setMoving] = useState(false);
  const open = current.session;
  // The URL follows the picker (another chat opened, or a new one started, or the next one after a Delete).
  useEffect(() => {
    if (open !== null && open.id !== session.id) void navigate(host.pathOf(open.id), { replace: true });
  }, [open, session.id, navigate, host]);
  // Archived here: it has left the lists, so the page goes back to them.
  const archived = open?.id === session.id && open.status === 'closed' && session.status !== 'closed';
  useEffect(() => {
    if (archived) void navigate(host.leftTo);
  }, [archived, navigate, host]);
  useEffect(() => {
    onRunning(current.running);
  }, [current.running, onRunning]);
  // A new chat's first message (the Chat tab's New chat wrote it before the chat existed): sent once, when it is open.
  const first = useRef(opening);
  const ready = current.status === 'ready' && open?.id === session.id;
  useEffect(() => {
    const message = first.current;
    if (!ready || message === undefined) return;
    first.current = undefined;
    onOpened?.();
    void agent.send(message.text, undefined, message.attachments.length === 0 ? undefined : message.attachments);
  }, [ready, agent, onOpened]);
  // A reply ending changes the chat in the lists (its title, its count: a draft becomes a chat).
  const answered = useRef(false);
  useEffect(() => {
    if (current.running) answered.current = true;
    else if (answered.current) {
      answered.current = false;
      void client.invalidateQueries({ queryKey: CHATS_QUERY_KEY });
    }
  }, [current.running, client]);
  // Edit and Resend send your words again from where they were, as in a project (no files: none to go back).
  const editing = useMessageEditing(agent, open?.id ?? null, current.messages, current.running, false);
  // The words' versions ‹n/m› (decision D1) show where the Chat tab's switch says so (`chat.branching`).
  const controls = useMemo(
    () => (CAPABILITIES.chat.branching ? editing.controls : withoutVersions(editing.controls)),
    [editing.controls],
  );
  // The host's canvas beside the chat (the Chat tab's documents and apps), reading the chat through its source.
  const canvasSource = useAgentCanvasSource(agent);
  // Ctrl+End from the conversation comes to the composer's field.
  const ownField = useRef<HTMLTextAreaElement>(null);
  const composerField = composerRef ?? ownField;
  // Asked for by the navigation that showed the chat (a new chat's first message sent): the composer, once it is here.
  const composerFocused = useRef(false);
  useLayoutEffect(() => {
    if (initialFocus !== 'composer' || composerFocused.current || composerField.current === null) return;
    composerFocused.current = true;
    composerField.current.focus();
  });
  const [optionsOpen, setOptionsOpen] = useState(false);
  // What a send carries for the canvas (the document in front of the person: "make it shorter" edits it).
  const canvasContext = useRef<(() => CanvasSendContext) | null>(null);
  const sendContext = useCallback(() => {
    const documentId = canvasContext.current?.().documentId;
    return documentId === undefined ? undefined : { documentId };
  }, []);
  const Beside = host.canvas?.Beside;

  if (current.status === 'loading' && open === null)
    return (
      <div className={styles['content']}>
        <Skeleton lines={6} />
      </div>
    );
  const running = current.running;
  // The chat's own controls, as a project's chat has them on its pane: in the page's header, or behind "Chat options"
  // on a small page (with the note that it has no project).
  const controlsRow =
    open === null ? null : (
      <Inline gap="2" align="center" wrap>
        <SessionPicker agent={agent} session={open} running={running} />
        {/* The chat's own icons stay together: on a narrow header they wrap as one group, never one left alone. */}
        <Inline gap="2" align="center">
          {small ? (
            <Button
              variant="secondary"
              size="sm"
              icon="folder"
              disabled={running || open.status === 'closed'}
              onClick={() => {
                setOptionsOpen(false);
                setMoving(true);
              }}
            >
              {t('chat.moveToProject.action')}
            </Button>
          ) : (
            <IconButton
              icon="folder"
              variant="ghost"
              size="sm"
              label={t('chat.moveToProject.action')}
              disabled={running || open.status === 'closed'}
              onClick={() => {
                setMoving(true);
              }}
            />
          )}
          <OpenSessionPin agent={agent} />
          <OpenSessionSettings agent={agent} />
          {open.status === 'closed' ? null : (
            <CloseSessionAction disabled={running} onClose={() => agent.closeSession()} />
          )}
        </Inline>
      </Inline>
    );
  const headerControls =
    optionsSlot === null ? null : small ? (
      <ChatOptions slot={optionsSlot} open={optionsOpen} onOpenChange={setOptionsOpen}>
        {controlsRow}
        <Callout tone="neutral" icon="info">
          {t('chat.moveToProject.notice')}
        </Callout>
      </ChatOptions>
    ) : (
      createPortal(controlsRow, optionsSlot)
    );
  // The one chat's layout, as a project's chat (../../code.module.css › `.chat`): the conversation, the notes, the
  // composer, each on its own row of a box that knows its height, so the composer is always on screen.
  const body = (
    <div className={styles['chat']}>
      {headerControls}
      {/* The one chat's conversation (../chat/OneChatTranscript.tsx), with this chat's crew sheet. */}
      <ChatTranscript
        agent={agent}
        controls={controls}
        link={link}
        Part={host.canvas?.Part}
        composerField={composerField}
        focusHeading={focusHeading}
      />
      {/* The one chat's composer and notes (../chat/OneChatComposer.tsx), with no project's own pieces. */}
      <OneChatComposer
        agent={agent}
        backend={backend}
        editing={editing}
        draftScope={CHATS_DRAFT_SCOPE}
        label={t('code.chats.composerLabel')}
        placeholder={t('code.chats.placeholder')}
        fieldRef={composerField}
        sendContext={sendContext}
        notes={
          open?.temporary === true ? (
            // A temporary chat (the Chat tab's New chat could start one) says so for as long as it is open.
            <Banner
              tone="neutral"
              icon="temporary"
              title={t('chat.agent.temporary.bannerTitle')}
              description={t('chat.agent.temporary.banner')}
            />
          ) : null
        }
      />
      {moving && open !== null ? (
        <MoveIntoProjectDialog
          sessionId={open.id}
          onClose={() => {
            setMoving(false);
          }}
          onMoved={(moved) => {
            setMoving(false);
            void client.invalidateQueries({ queryKey: CHATS_QUERY_KEY });
            void client.invalidateQueries({ queryKey: CODE_PROJECTS_QUERY_KEY });
            // In its project now: it opens there (its sessions, folder and tools).
            void navigate(`${paths.route('code')}?${CODE_PROJECT_PARAM}=${encodeURIComponent(moved.projectId)}`);
          }}
        />
      ) : null}
    </div>
  );
  return Beside === undefined ? (
    body
  ) : (
    <Beside chatId={session.id} source={canvasSource} sendContext={canvasContext} composerRef={composerField}>
      {body}
    </Beside>
  );
}

/** The one chat's conversation on a chat with no project: its crew in a sheet, its host's canvas cards. */
function ChatTranscript({
  agent,
  controls,
  link,
  Part,
  composerField,
  focusHeading,
}: {
  readonly agent: AgentController;
  readonly controls: MessageControls;
  /** The message the host's URL names (./linked-message.ts). */
  readonly link: SessionChatProps['link'];
  /** The host's canvas cards for a reply's documents and apps; absent: none. */
  readonly Part: SessionChatCanvas['Part'] | undefined;
  /** Ctrl+End goes to it. */
  readonly composerField: RefObject<HTMLTextAreaElement | null>;
  /** Ctrl+Home goes to the history's "Load earlier" (or its Retry), else here. */
  readonly focusHeading: () => void;
}) {
  const t = useCopy();
  const state = useAgentState(agent);
  // A reply's subagent chip and result cards, and the crew sheet they open (the chat's own session's crew).
  const crew = useChatCrew(state.session?.id ?? null);
  // The chat's agent opens and closes its panels (`show_panel`); a chat with no project has the crew.
  usePanelRequests(agent, ({ panel, open }) => {
    if (panel === 'crew') crew.setOpen(open);
  });
  return (
    <OneChatTranscript
      agent={agent}
      controls={controls}
      level={2}
      crewRenderers={crew.renderers}
      {...(link === undefined ? {} : { link })}
      {...(Part === undefined ? {} : { Part })}
      composerField={composerField}
      focusHeading={focusHeading}
      empty={{ title: t('code.chats.title'), description: t('code.chats.intro') }}
      after={crew.layer}
    />
  );
}
