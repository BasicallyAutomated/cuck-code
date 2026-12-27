/**
 * The Code tab's chat strip (2026-11-29): a thin row ABOVE every Code page (the projects page, a project, a
 * chat), of the person's chats across projects and their projectless chats: running ones first, then those waiting
 * on the person, then the newest activity (`orderChatStrip`). A chat with news wears a blue dot until it is opened
 * (any way: here, the session picker, a reload; on any device). The open chat is underlined and never dotted. The
 * row holds `CHAT_STRIP_LIMIT` chats; "All chats" opens the rest (./AllChatsDialog.tsx).
 *
 * Not a StateView: a strip is not a section. Loading keeps the row's height, an error is ErrorState's one-line form
 * with Retry, and with no chats there is no row (nothing to hop between).
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { useSearchParams } from 'react-router';
import { orderChatStrip } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { ChatStrip, ErrorState, Skeleton, type ChatStripItem } from '@cuckcode/ui';
import { CODE_CHAT_PARAM } from '../../params.ts';
import { rememberSession } from '../../state/agent.ts';
import { useOpenWorkspaceChat } from './open-chat.ts';
import { chatStripPath } from './paths.ts';
import { chatStripQuery, useChatStripLive, useMarkSeen, useSeenWhileOpen } from './use-chat-strip.ts';
import { useChatWords } from './words.ts';
import styles from './chat-strip.module.css';

const AllChatsDialog = lazy(() => import('./AllChatsDialog.tsx'));

export function CodeChatStrip() {
  const t = useCopy();
  const { api } = useServices();
  const [params] = useSearchParams();
  const workspaceChat = useOpenWorkspaceChat();
  const openId = workspaceChat ?? params.get(CODE_CHAT_PARAM);
  const strip = useQuery(chatStripQuery(api));
  useChatStripLive();
  const markSeen = useMarkSeen();
  useSeenWhileOpen(openId, strip.data, markSeen);
  const words = useChatWords();
  const [allOpen, setAllOpen] = useState(false);
  const state = toAsyncState(strip, () => void strip.refetch());

  if (state.status === 'loading') {
    return (
      <div className={styles['strip']} aria-busy="true" aria-label={t('code.chatStrip.label')} role="region">
        <Skeleton lines={1} />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className={styles['strip']}>
        <ErrorState
          compact
          title={t('code.chatStrip.errorTitle')}
          error={state.error}
          {...(state.retry === undefined ? {} : { onRetry: state.retry })}
        />
      </div>
    );
  }
  const chats = orderChatStrip(state.data.chats);
  if (chats.length === 0) return null;
  const byId = new Map(chats.map((chat) => [chat.sessionId, chat]));
  const items: ChatStripItem[] = chats.map((chat) => {
    // The chat open now is being looked at: no dot on it.
    const unseen = chat.unseen && chat.sessionId !== openId;
    const said = words(chat, unseen);
    return {
      id: chat.sessionId,
      label: said.label,
      to: chatStripPath(chat),
      context: said.place,
      description: said.description,
      ...(said.state === null ? {} : { state: said.state }),
      ...(unseen ? { unseen: true } : {}),
    };
  });
  const open = (sessionId: string): void => {
    const chat = byId.get(sessionId);
    if (chat === undefined) return;
    if (!chat.projectless) rememberSession(chat.projectId, chat.sessionId);
    if (chat.unseen) markSeen(chat.sessionId);
  };
  const more =
    state.data.total > chats.length
      ? {
          label: t('code.chatStrip.all', { count: state.data.total }),
          onPress: () => {
            setAllOpen(true);
          },
        }
      : undefined;

  return (
    <div className={styles['strip']}>
      <ChatStrip
        label={t('code.chatStrip.label')}
        items={items}
        currentId={openId}
        onOpen={open}
        {...(more === undefined ? {} : { more })}
      />
      {allOpen ? (
        <Suspense fallback={null}>
          <AllChatsDialog
            openId={openId}
            onClose={() => {
              setAllOpen(false);
            }}
            onOpen={(chat) => {
              open(chat.sessionId);
              setAllOpen(false);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
