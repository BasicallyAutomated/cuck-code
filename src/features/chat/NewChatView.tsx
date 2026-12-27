/**
 * /chat with no chat open: the welcome ("What are we working on today?") with the composer right under it, one group
 * centred in the page. Only beside the Code tab (./sessions/chats.ts): a build without it has messages only (D4).
 *
 * Sending starts a projectless chat (`startProjectlessChat`, one chat step 15) with the choices made here, then
 * replace-navigates to it with the message in the location state: the one chat's surface sends it once it has the chat
 * open (./sessions/SessionThread.tsx), so Back never returns to an empty draft page.
 *
 * The field stays editable while the chat is started: text typed meanwhile moves with the user to the new chat's
 * draft. If the user has gone elsewhere by the time it has started (another chat, another page, another New chat), it
 * still starts, but nobody is pulled into it and no history entry is replaced.
 *
 * Agent controls (./agent/use-new-chat-agent.tsx; chat.temporary, chat.assistantPicker): a "Temporary chat" toggle
 * and the custom-assistant picker in the header; their choices go with the start, as do the options menu's (the one
 * chat's, ./composer/NewChatOptions.tsx: the model, the effort, the mode, memory and knowledge bases).
 *
 * The Harness menu (./agent/use-chat-harness.tsx, 2026-11-30): a pick of another harness (Claude Code on the
 * person's subscription, …) is held too, and the started chat is put on it before its first message is sent; if that
 * fails a toast says why.
 *
 * Voice mode (`media.voiceMode`, the options menu's last row) starts the same chat on sessions as it opens, and the
 * voice conversation talks in it; once it holds turns the chat opens.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type {
  ConversationContextPatch,
  CreateConversationRequest,
  StartProjectlessChatRequest,
  VoiceSessionSummary,
} from '../../api/contract/index.ts';
import { useLocation, useNavigate } from 'react-router';
import { appPath, paths } from '../../app/route-paths.ts';
import { ShellHeader, toApiErrorBody } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { useAnnounce, useToast } from '@cuckcode/ui';
import type { ComposerExtras } from './composer/Composer.tsx';
import { NewChatComposer } from './composer/NewChatComposer.tsx';
import { chosenModelId } from './composer/use-model.ts';
import { NewChatOptions } from './composer/NewChatOptions.tsx';
import { NO_HELD, type NewChatHeld } from './composer/new-chat-held.ts';
import { useComposerPlan } from './composer/use-plan.ts';
import { track } from '../../app/analytics/track.ts';
import { cx } from '../../app/markdown/props.ts';
import type { ChatFocusTarget, ChatLocationState } from './navigation.ts';
import { setDraft as setSessionDraft } from '../../app/chat-surface/composer/drafts.ts';
import { PROJECTLESS_CHATS_QUERY_KEY } from '../../app/code/projects.ts';
import { useChatRuntime } from './state/hooks.ts';
import { NEW_CHAT_DRAFT } from './state/ui-store.ts';
import { Welcome } from './Welcome.tsx';
import { useVoiceMode } from './voice/use-voice-mode.tsx';
import { useNewChatAgent } from './agent/use-new-chat-agent.tsx';
import { useNewChatHarness } from './agent/use-chat-harness.tsx';
import styles from './chat.module.css';

export interface NewChatViewProps {
  readonly initialFocus: ChatFocusTarget | null;
  /** Compact layout: a back control to the conversation list. */
  readonly compact: boolean;
  readonly touch: boolean;
  readonly sendOnEnter: boolean;
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  readonly scopeRef: RefObject<HTMLDivElement | null>;
  readonly composerShortcuts: string;
  /** A short page (small window, zoomed text): the welcome is compact. */
  readonly short: boolean;
}

/**
 * The browser's own history entry, read when asked. React Router renders a navigation in a transition: the URL
 * and the entry change at once, and the page that shows them commits later (a heavy thread, a chunk still
 * loading). Until then this view is still mounted under its old key, so the committed location alone would call a
 * user who already chose another conversation "still here" and replace their entry with the new conversation.
 */
const browserEntry = (): string => {
  const state: unknown = window.history.state;
  const key = typeof state === 'object' && state !== null && 'key' in state ? String(state.key) : '';
  return JSON.stringify([appPath(), key]);
};

export function NewChatView({
  initialFocus,
  compact,
  touch,
  sendOnEnter,
  composerRef,
  scopeRef,
  composerShortcuts,
  short,
}: NewChatViewProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const runtime = useChatRuntime();
  const { api } = runtime.services;
  const [creating, setCreating] = useState(false);
  const actionRef = useRef<HTMLButtonElement>(null);
  const plan = useComposerPlan(true);
  const agent = useNewChatAgent();
  const harness = useNewChatHarness(compact);
  const createRequest = agent.request;
  // The one chat's options before the chat exists (./composer/NewChatOptions.tsx): held, then sent with its start.
  const [held, setHeld] = useState<NewChatHeld>(NO_HELD);
  const temporary = createRequest.temporary === true;

  // In a layout effect: the control that opened this view (compact New chat) is gone in this same commit, so
  // focus moves before anything is painted.
  useLayoutEffect(() => {
    if (initialFocus === 'composer') composerRef.current?.focus();
  }, [initialFocus, composerRef]);

  /** Where the user is now (this view stays mounted for its own location only; see ChatPage's key). */
  const here = useRef<{ mounted: boolean; key: string }>({ mounted: true, key: location.key });
  useLayoutEffect(() => {
    here.current = { mounted: true, key: location.key };
    return () => {
      here.current = { ...here.current, mounted: false };
    };
  }, [location.key]);

  /**
   * A new chat is a projectless chat with the choices made here (./sessions/chats.ts). The model picked here is the
   * chat's from its start (another harness runs its own: none named); a harness picked here is put on it (a toast says
   * why if that fails).
   */
  const startChat = useCallback(async () => {
    const chat = await api.startProjectlessChat({
      ...sessionChatRequest(createRequest, CAPABILITIES.chat.contextTools ? held.patch : undefined),
      ...(harness.ownsModel ? {} : chosenModelId(runtime)),
    });
    setHeld(NO_HELD);
    // The effort picked here is the chat's from its first message (the start takes none of its own).
    if (held.effort !== null) await api.updateCodeSession(chat.id, { effort: held.effort });
    try {
      await harness.applyToSession(chat.id);
    } catch (error) {
      toast.show({
        title: t('chat.newChat.harnessFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    }
    return chat;
  }, [api, createRequest, held, harness, runtime, toast, t]);

  const send = useCallback(
    async (text: string, extras: ComposerExtras): Promise<boolean> => {
      setCreating(true);
      const startedAt = here.current.key;
      const startedEntry = browserEntry();
      try {
        // Its first message goes once the one chat's surface has it open (./sessions/SessionThread.tsx).
        const chat = await startChat();
        // Text typed while the chat was being started goes with the user to it (its draft is under its id), unless they
        // went elsewhere, where it may be what they are typing now (another New chat shares this draft).
        const { drafts, setDraft } = runtime.ui.store.getState();
        const typed = drafts[NEW_CHAT_DRAFT] ?? '';
        // The field still showed the sent text, so newer text usually follows it.
        const newer = typed.startsWith(text) ? typed.slice(text.length).trimStart() : typed;
        setDraft(NEW_CHAT_DRAFT, '');
        const stillHere = here.current.mounted && here.current.key === startedAt && browserEntry() === startedEntry;
        if (stillHere && newer.trim() !== '') setSessionDraft(chat.id, newer);
        track('message_sent', { kind: 'assistant', attachments: extras.attachments.length });
        void queryClient.invalidateQueries({ queryKey: PROJECTLESS_CHATS_QUERY_KEY });
        // Only from where the user still is: never pull them back from where they went meanwhile.
        if (stillHere) {
          const state: ChatLocationState = {
            focus: 'composer',
            opening: { text, attachments: extras.attachments },
          };
          void navigate(paths.conversation(chat.id), { replace: true, state });
        }
        return true;
      } catch (error) {
        const reason = t(`errors.code.${toApiErrorBody(error).code}`);
        announce(t('chat.newChat.failed', { reason }), 'assertive');
        toast.show({ title: t('chat.newChat.failedTitle'), description: reason, tone: 'danger' });
        return false;
      } finally {
        setCreating(false);
      }
    },
    [startChat, queryClient, runtime, navigate, announce, toast, t],
  );

  // Voice mode from a new chat talks in a chat on sessions, started as it opens (with the choices made here); once it
  // holds turns, go there. Left without a word, the chat stays an unlisted draft.
  const [voiceChat, setVoiceChat] = useState<string | null>(null);
  const onVoiceEnded = useCallback(
    (summary: VoiceSessionSummary | null) => {
      setVoiceChat(null);
      if (summary === null || summary.turns === 0) return;
      void queryClient.invalidateQueries({ queryKey: PROJECTLESS_CHATS_QUERY_KEY });
      void navigate(paths.conversation(summary.conversationId), { replace: true });
    },
    [queryClient, navigate],
  );
  const voice = useVoiceMode(voiceChat, onVoiceEnded);
  const openVoice = voice.open;
  const onVoiceMode = useMemo(
    () =>
      openVoice === undefined
        ? undefined
        : () => {
            void startChat().then(
              (chat) => {
                setVoiceChat(chat.id);
                openVoice();
              },
              (error: unknown) => {
                const reason = t(`errors.code.${toApiErrorBody(error).code}`);
                toast.show({ title: t('chat.newChat.failedTitle'), description: reason, tone: 'danger' });
              },
            );
          },
    [openVoice, startChat, toast, t],
  );

  return (
    <>
      <ShellHeader
        title={t('chat.newChat.title')}
        {...(compact ? { back: { to: paths.route('chat'), label: t('chat.thread.back') } } : {})}
        {...(agent.actions === undefined && harness.action === null
          ? {}
          : {
              actions: (
                <>
                  {harness.action}
                  {agent.actions}
                </>
              ),
            })}
      />
      {agent.banner}
      <div ref={scopeRef} className={cx(styles['conversation'], styles['welcome'])}>
        <div className={styles['thread']}>
          <Welcome short={short} />
        </div>
        <NewChatComposer
          store={runtime.ui.store}
          canSend={!creating && !plan.blocked}
          notice={plan.notice}
          {...(plan.onAttachLocked === undefined ? {} : { onAttachLocked: plan.onAttachLocked })}
          touch={touch}
          sendOnEnter={sendOnEnter}
          onSend={send}
          fieldShortcuts={composerShortcuts}
          textAreaRef={composerRef}
          actionRef={actionRef}
          options={
            <NewChatOptions
              store={runtime.ui.store}
              held={held}
              onHeld={setHeld}
              temporary={temporary}
              harnessOwnsModel={harness.ownsModel}
              {...(onVoiceMode === undefined ? {} : { onVoiceMode })}
            />
          }
        />
        {voice.layer}
      </div>
    </>
  );
}

/**
 * A new chat on sessions: the choices made before it existed (temporary, assistant, knowledge, memory, mode; the model
 * is added by the caller).
 */
function sessionChatRequest(
  create: CreateConversationRequest,
  held: ConversationContextPatch | undefined,
): StartProjectlessChatRequest {
  return {
    ...(create.temporary === true ? { temporary: true } : {}),
    ...(create.assistantId === undefined ? {} : { assistantId: create.assistantId }),
    ...(held?.knowledgeBaseIds === undefined ? {} : { knowledgeBaseIds: held.knowledgeBaseIds }),
    ...(held?.useMemory === undefined ? {} : { useMemory: held.useMemory }),
    ...(held?.permissionMode === undefined ? {} : { permissionMode: held.permissionMode }),
  };
}
