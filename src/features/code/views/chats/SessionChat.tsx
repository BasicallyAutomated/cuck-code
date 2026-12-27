/**
 * The one chat's surface (src/app/session-chat, one-chat step 15a): this tab's projectless chat page, placed in another
 * tab's page (the Chat tab) by that page's host. Its transcript, composer, versions, steering, Archive, Delete and
 * Clear are the ones this tab draws.
 */
import type { SessionChatProps } from '../../../../app/session-chat/types.ts';
import { ChatPage } from './ChatPage.tsx';

export function SessionChat({ sessionId, ...placing }: SessionChatProps) {
  return <ChatPage key={sessionId} sessionId={sessionId} {...placing} />;
}
