/**
 * Chat navigation state (react-router location state). Paths always come from src/app/route-paths.ts; the
 * state only says what the next view should do on arrival.
 */
import { paths } from '../../app/route-paths.ts';
import type { SessionChatOpening } from '../../app/session-chat/types.ts';

/** Where focus goes when a chat view appears after a navigation. */
export type ChatFocusTarget = 'composer' | 'heading';

export interface ChatLocationState {
  /** Compact layout: /chat shows the new-chat composer instead of the conversation list. */
  readonly compose?: boolean;
  readonly focus?: ChatFocusTarget;
  /** A new chat on sessions (./sessions/chats.ts): its first message, sent once the chat opens (then dropped). */
  readonly opening?: SessionChatOpening;
}

export function readChatLocationState(state: unknown): ChatLocationState {
  if (typeof state !== 'object' || state === null) return {};
  const { compose, focus, opening } = state as {
    readonly compose?: unknown;
    readonly focus?: unknown;
    readonly opening?: unknown;
  };
  return {
    ...(compose === true ? { compose: true } : {}),
    ...(focus === 'composer' || focus === 'heading' ? { focus } : {}),
    ...(isOpening(opening) ? { opening } : {}),
  };
}

function isOpening(value: unknown): value is SessionChatOpening {
  if (typeof value !== 'object' || value === null) return false;
  const { text, attachments } = value as { readonly text?: unknown; readonly attachments?: unknown };
  return typeof text === 'string' && Array.isArray(attachments);
}

/**
 * Search param of an open conversation naming a message to bring into view (`/chat/c-1?message=m-7`): where a
 * `message` deep link lands (capability `reach.deepLinks`). Only this feature reads it.
 */
export const MESSAGE_PARAM = 'message';

/** A conversation with one of its messages brought into view. */
export const messagePath = (conversationId: string, messageId: string): string =>
  `${paths.conversation(conversationId)}?${new URLSearchParams({ [MESSAGE_PARAM]: messageId }).toString()}`;
