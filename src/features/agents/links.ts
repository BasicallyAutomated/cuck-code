/**
 * Cross-tab links of the Agents tab, by the derived routes (never by importing another feature): a run's result, a
 * space's chats and "Start chat" open the chat only while the chat tab ships (10-patterns › cross-tab actions).
 */
import { APP_FEATURES } from '../../app/features/registry.ts';
import { paths } from '../../app/route-paths.ts';

export const CHAT_SHIPS: boolean = APP_FEATURES.routes.some((route) => route.id === 'chat');

/** The conversation's page, or null while the chat tab does not ship. */
export const conversationPath = (conversationId: string): string | null =>
  CHAT_SHIPS ? paths.conversation(conversationId) : null;
