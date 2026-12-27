/**
 * An open chat on sessions (`/chat/<id>`, ./chats.ts): the one chat's surface (src/app/session-chat) draws it, with its
 * transcript, composer (a message sent while it answers is a steer, never a client queue: D2), versions, Archive,
 * Delete and Clear. What `<id>` names decides:
 *  - a conversation of the chat store: one the import brought into its session opens that session (a link from
 *    before keeps its search); a messenger conversation keeps the chat store's view (`fallback`), where one the import
 *    has not brought in yet says it has not moved (./ChatNotMoved.tsx; its rows are kept until the import ran live);
 *  - a projectless chat: drawn here;
 *  - a project's session (a link named one): it opens in its project;
 *  - nothing (or a session that could not be read): `fallback`, whose view says it was not found.
 * While the chat store answers, its view shows (its loading, its errors). An open chat's header has the Chat tab's Share
 * and, with `export.conversations`, its More menu's "Export…" (the dialog reads the chat from its session).
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { paths } from '../../../app/route-paths.ts';
import { useServices } from '../../../app/services.ts';
import { SessionChat, type SessionChatHost, type SessionChatLink } from '../../../app/session-chat/index.tsx';
import { SESSION_CHAT } from '../../../app/session-chat/offer.ts';
import { ShellHeader, toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Menu, Skeleton } from '@cuckcode/ui';
import { useConversationExport } from '../../../app/export/use-export.tsx';
import { MESSAGE_PARAM, readChatLocationState, type ChatLocationState } from '../navigation.ts';
import { conversationQueryOptions } from '../state/queries.ts';
import { ShareAction } from '../sharing/ShareAction.tsx';
import { SESSION_CANVAS } from '../canvas/session-canvas.ts';
import styles from '../chat.module.css';

export interface SessionThreadProps {
  readonly id: string;
  /** The compact layout: the header's back control returns to the list. */
  readonly compact: boolean;
  /** The chat store's view of `id`. */
  readonly fallback: () => ReactNode;
  /** The page's handle on the open chat's composer field (its "focus the composer" shortcut). */
  readonly composerRef?: RefObject<HTMLTextAreaElement | null>;
}

const notFound = (error: unknown): boolean => toApiErrorBody(error).code === 'not_found';

export function SessionThread({ id, compact, fallback, composerRef }: SessionThreadProps) {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const location = useLocation();
  // Only what decides the view (a title or usage change must not draw it again).
  const conversation = useQuery({
    ...conversationQueryOptions(api, id),
    select: (found) => found.session ?? null,
  });
  const notConversation = conversation.isError && notFound(conversation.error);
  const session = useQuery({
    queryKey: ['chat', 'session-chat', id] as const,
    queryFn: ({ signal }) => api.getCodeSession(id, { signal }),
    enabled: notConversation,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  // Export… in the header's More menu (export.conversations); its dialog renders beside the chat.
  const exporter = useConversationExport();
  const exportItem = exporter?.itemFor;
  const importedTo = conversation.data?.imported === true ? conversation.data.id : null;
  const loaded = session.data;
  useEffect(() => {
    if (importedTo !== null)
      void navigate(`${paths.conversation(importedTo)}${location.search}`, {
        replace: true,
        state: location.state as unknown,
      });
  }, [importedTo, navigate, location.search, location.state]);
  useEffect(() => {
    if (loaded !== undefined && loaded.projectless !== true && SESSION_CHAT !== null)
      void navigate(SESSION_CHAT.projectSessionPath(loaded.projectId, loaded.id), { replace: true });
  }, [loaded, navigate]);
  const host = useMemo<SessionChatHost>(
    () => ({
      pathOf: paths.conversation,
      back: compact ? { to: paths.route('chat'), label: t('chat.thread.back') } : null,
      leftTo: paths.route('chat'),
      // The canvas beside it (chat.canvas, apps.inChat): a reply's documents and apps, as in a Chat-tab conversation.
      ...(SESSION_CANVAS === null ? {} : { canvas: SESSION_CANVAS }),
      // Share by link (sharing.conversations), as a chat-store conversation: by its session id, view links only;
      // then the More menu with Export… (export.conversations).
      ...(CAPABILITIES.sharing.conversations || exportItem !== undefined
        ? {
            actions: (chat: { readonly id: string; readonly title: string }) => (
              <>
                {CAPABILITIES.sharing.conversations ? <ShareAction conversation={chat} viewOnly /> : null}
                {exportItem === undefined ? null : (
                  <Menu label={t('chat.thread.actions')} icon="more" align="end" items={[exportItem(chat.id)]} />
                )}
              </>
            ),
          }
        : {}),
    }),
    [compact, t, exportItem],
  );
  // A new chat's first message rides in the location state (../NewChatView.tsx): sent once, then dropped from it. So
  // does where focus goes as the chat appears (the compact list: its heading; a new chat's first message: its composer).
  const { opening, focus: initialFocus } = readChatLocationState(location.state);
  const onOpened = useCallback(() => {
    const state: ChatLocationState = { focus: 'composer' };
    void navigate(`${location.pathname}${location.search}`, { replace: true, state });
  }, [navigate, location.pathname, location.search]);

  // `?message=` (a message's deep link, reach.deepLinks): the surface shows that message, then the param leaves the URL.
  const linkedId = CAPABILITIES.reach.deepLinks ? new URLSearchParams(location.search).get(MESSAGE_PARAM) : null;
  const onLinkShown = useCallback(() => {
    const search = new URLSearchParams(location.search);
    search.delete(MESSAGE_PARAM);
    const rest = search.toString();
    void navigate(`${location.pathname}${rest === '' ? '' : `?${rest}`}`, {
      replace: true,
      state: location.state as unknown,
    });
  }, [navigate, location.pathname, location.search, location.state]);
  const link = useMemo<SessionChatLink | undefined>(
    () => (linkedId === null ? undefined : { messageId: linkedId, onShown: onLinkShown }),
    [linkedId, onLinkShown],
  );

  const pending = (
    <>
      <ShellHeader title={t('chat.thread.loading')} />
      <div className={styles['session-pending']}>
        <Skeleton lines={6} />
      </div>
    </>
  );
  // Once the chat store's view is the answer it stays so: its view reads the conversation again as it mounts, and
  // deciding again meanwhile would mount it again and again.
  const storeAnswers =
    (conversation.isSuccess && importedTo === null) ||
    (conversation.isError && !notConversation) ||
    (notConversation && session.isError);
  const [store, setStore] = useState(false);
  if (storeAnswers && !store) setStore(true);
  if (store || storeAnswers) return fallback();
  // While the chat store answers, its view shows (its loading).
  if (conversation.isPending) return fallback();
  if (conversation.isSuccess) return pending;
  if (loaded?.projectless === true)
    return (
      <>
        <SessionChat
          sessionId={loaded.id}
          host={host}
          pending={pending}
          {...(opening === undefined ? {} : { opening, onOpened })}
          {...(link === undefined ? {} : { link })}
          {...(initialFocus === undefined ? {} : { initialFocus })}
          {...(composerRef === undefined ? {} : { composerRef })}
        />
        {exporter?.dialog}
      </>
    );
  return pending;
}
