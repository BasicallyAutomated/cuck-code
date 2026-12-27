/**
 * The Chat tab's own views where it has no assistant chat to draw (one chat, step 17):
 *  - `ChatNotMoved`: a conversation of the old chat store (`/chat/<conversation id>`) that is not a session. After the
 *    import (server/scripts/chat-import.ts) every assistant chat is one, and its old link opens it
 *    (./SessionThread.tsx); one the import has not brought in yet (or a build without the Code tab, decision D4) says
 *    so here, and nothing in it is lost: the engine keeps the old tables until the import has run live.
 *  - `MessagesHome`: `/chat` in a build without the Code tab (D4): the Chat tab is messages only, so there is no new
 *    assistant chat to start; it points at the list and at New message.
 */
import { useState } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { paths } from '../../../app/route-paths.ts';
import { ShellHeader } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, EmptyState } from '@cuckcode/ui';
import { NewMessageDialog } from '../messenger/NewMessageDialog.tsx';
import { CHATS_ON_SESSIONS } from './chats.ts';
import styles from '../chat.module.css';

export interface ChatNotMovedProps {
  /** Its title, once known (the heading names it, so a person knows which chat this is). */
  readonly title: string | undefined;
  /** The compact layout: the header's back control returns to the list. */
  readonly compact: boolean;
}

export function ChatNotMoved({ title, compact }: ChatNotMovedProps) {
  const t = useCopy();
  return (
    <>
      <ShellHeader
        title={title === undefined ? t('chat.notMoved.heading') : t('chat.thread.title', { title })}
        {...(compact ? { back: { to: paths.route('chat'), label: t('chat.thread.back') } } : {})}
      />
      <div className={styles['not-moved']}>
        <EmptyState
          icon="routeChat"
          title={t('chat.notMoved.title')}
          description={CHATS_ON_SESSIONS ? t('chat.notMoved.description') : t('chat.notMoved.messagesOnly')}
        />
      </div>
    </>
  );
}

export function MessagesHome() {
  const t = useCopy();
  const [composing, setComposing] = useState(false);
  return (
    <>
      <ShellHeader title={t('shell.routes.chat')} />
      <div className={styles['not-moved']}>
        <EmptyState
          icon="message"
          title={t('chat.messagesHome.title')}
          description={t('chat.messagesHome.description')}
          {...(CAPABILITIES.messaging.enabled
            ? {
                action: (
                  <Button
                    icon="message"
                    variant="secondary"
                    onClick={() => {
                      setComposing(true);
                    }}
                  >
                    {t('chat.messenger.sidebar.newMessage')}
                  </Button>
                ),
              }
            : {})}
        />
      </div>
      {CAPABILITIES.messaging.enabled ? <NewMessageDialog open={composing} onOpenChange={setComposing} /> : null}
    </>
  );
}
