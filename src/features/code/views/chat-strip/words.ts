/** How the chat strip and "All chats" say a chat: its name, where it lives, its state, and its news in words. */
import type { CodeChatStripEntry } from '../../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';

export function useChatWords() {
  const t = useCopy();
  return (chat: CodeChatStripEntry, unseen: boolean) => {
    // A session's title and a project's name are the person's own text.
    const label = (chat.title === '' ? t('code.agent.sessions.untitled') : chat.title) as CopyText;
    const place = chat.projectName === null ? t('code.chatStrip.chat') : (chat.projectName as CopyText);
    const state: 'running' | 'waiting' | null =
      chat.status === 'running' ? 'running' : chat.status === 'waiting' ? 'waiting' : null;
    const where =
      state === 'running'
        ? t('code.chatStrip.placeRunning', { place })
        : state === 'waiting'
          ? t('code.chatStrip.placeWaiting', { place })
          : t('code.chatStrip.place', { place });
    const description = unseen ? t('code.chatStrip.withNews', { text: where }) : where;
    return { label, place, state, description };
  };
}
