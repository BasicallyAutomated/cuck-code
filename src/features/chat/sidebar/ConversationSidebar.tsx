/**
 * Sidebar content for the chat page (registered through ShellSidebar: the column on expanded layouts, the
 * drawer on medium): "New chat" (the one primary action) and the conversation list, whose Messages view starts with
 * "New message" (messenger mode). A build without the Code tab has messages only (one chat, step 17, D4): no New chat.
 *
 * Choosing a conversation keeps focus in the list and announces it (the thread updates beside it); the
 * compact layout uses the list as its main pane instead (see ChatPage).
 */
import { memo, useState } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { ConversationSummary } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, TourAnchor } from '@cuckcode/ui';
import { NewMessageDialog } from '../messenger/NewMessageDialog.tsx';
import { CHATS_ON_SESSIONS } from '../sessions/chats.ts';
import { ConversationList } from './ConversationList.tsx';
import styles from './sidebar.module.css';

export interface ConversationSidebarProps {
  readonly activeId: string | null;
  readonly onChoose: (conversation: ConversationSummary) => void;
  readonly onNewChat: () => void;
  /** aria-keyshortcuts of the New chat control. */
  readonly newChatShortcuts?: string;
}

/** Memoized: the chat page re-rendering (navigation state, layout) must not re-render the list. */
export const ConversationSidebar = memo(function ConversationSidebar({
  activeId,
  onChoose,
  onNewChat,
  newChatShortcuts,
}: ConversationSidebarProps) {
  const t = useCopy();
  const [composing, setComposing] = useState(false);
  return (
    <div className={styles['sidebar']}>
      {CHATS_ON_SESSIONS ? (
        <div className={styles['actions']}>
          <TourAnchor id="chat.newChat">
            <Button
              icon="plus"
              variant="secondary"
              fullWidth
              align="start"
              onClick={onNewChat}
              {...(newChatShortcuts === undefined || newChatShortcuts === ''
                ? {}
                : { 'aria-keyshortcuts': newChatShortcuts })}
            >
              {t('chat.sidebar.newChat')}
            </Button>
          </TourAnchor>
        </div>
      ) : null}
      {CAPABILITIES.messaging.enabled ? <NewMessageDialog open={composing} onOpenChange={setComposing} /> : null}
      <ConversationList
        activeId={activeId}
        onChoose={onChoose}
        {...(CAPABILITIES.messaging.enabled
          ? {
              onNewMessage: () => {
                setComposing(true);
              },
            }
          : {})}
      />
    </div>
  );
});
