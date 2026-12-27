/**
 * Editing a message of yours (2026-12-09): its Edit puts its words in the composer, which says so above the
 * field ("Editing your message", Cancel) and keeps your unsent draft aside. Send takes the conversation back to before
 * that message and sends the edited words in its place (./resend-flow.tsx: asked first when files changed or a turn
 * runs). Cancel leaves everything as it was. One editing at a time, per chat; every chat surface alike.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { Message } from '../../../api/contract/index.ts';
import { hasMessage, type MessageControls, type MessageSourceControls } from './controls.ts';
import { useResendFlow } from './resend-flow.tsx';

/** The message being edited: its key and its words as they were. */
export interface EditingMessage {
  readonly messageId: string;
  readonly content: string;
}

export interface MessageEditing {
  /** The message actions' controls (their Edit opens the editing here). */
  readonly controls: MessageControls;
  /** The message being edited (null: none). */
  readonly editing: EditingMessage | null;
  readonly cancel: () => void;
  /** Sends the edited words from where the message was. */
  readonly save: (content: string) => void;
  /** The questions Send may ask (render once). */
  readonly dialogs: ReactNode;
}

/**
 * The chat's message controls with editing. `source` is the adapter's (memoized); `chatId` and `messages` are the open
 * chat's: another chat opened, or the message gone from it, ends the editing.
 */
export function useMessageEditing(
  source: MessageSourceControls,
  chatId: string | null,
  messages: readonly Message[],
  running: boolean,
): MessageEditing {
  const [editing, setEditing] = useState<(EditingMessage & { readonly chatId: string | null }) | null>(null);
  const onEdit = useCallback(
    (messageId: string, content: string) => {
      setEditing({ messageId, content, chatId });
    },
    [chatId],
  );
  const cancel = useCallback(() => {
    setEditing(null);
  }, []);
  const controls = useMemo<MessageControls>(() => ({ ...source, edit: onEdit }), [source, onEdit]);
  const flow = useResendFlow(controls, running, cancel);
  const current =
    editing !== null && editing.chatId === chatId && hasMessage(messages, editing.messageId) ? editing : null;
  return {
    controls,
    editing: current,
    cancel,
    save: (content) => {
      if (current !== null) flow.request(current.messageId, content);
    },
    dialogs: flow.dialogs,
  };
}
