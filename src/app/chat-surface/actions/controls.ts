/**
 * The port a chat's message actions call (one-chat step 1): what they can do to a message, with no session controller
 * in its types. A tab's adapter binds it to its own store (the Code tab: src/features/code/views/message-actions), and
 * says which actions its chat offers (`MessageActionCaps`; off means no button, no request).
 */
import type { CodeRewindRestore, Message } from '../../../api/contract/index.ts';

/** What going back to before the person's words would take with it. */
export interface FilesAt {
  /** The turns that would leave changed files (so the person is asked whether the files go back too). */
  readonly changed: boolean;
  /** Their turn saved a copy of the files to go back to (else only the conversation can). */
  readonly checkpointed: boolean;
}

/** Which of the message actions a chat offers (Copy is always there). */
export interface MessageActionCaps {
  /** Edit your words, then send them from where they were. */
  readonly edit: boolean;
  /** Send your words again from where they were (More › Resend). */
  readonly resend: boolean;
  /** The latest reply again, while nothing runs. */
  readonly regenerate: boolean;
  /** A new chat from that turn (More › Fork). */
  readonly fork: boolean;
  /** A reply's "rewind to before this turn". */
  readonly rewind: boolean;
}

/** Every action: a session chat (the Code tab's desk, phone and projectless chats). */
export const ALL_MESSAGE_ACTIONS: MessageActionCaps = {
  edit: true,
  resend: true,
  regenerate: true,
  fork: true,
  rewind: true,
};

/** What a chat's adapter binds, once (`edit` is added by `useMessageEditing`, ./editing-state.ts). */
export interface MessageSourceControls {
  /**
   * Back to just before the person's words `messageId` (the conversation; the files too with `conversation_and_files`),
   * then `content` is sent. False, and nothing sent, when it could not go back (the chat's turn error says why).
   */
  readonly resend: (messageId: string, content: string, restore?: CodeRewindRestore) => Promise<boolean>;
  /** What going back to before `messageId` would take with it, read from the transcript now. */
  readonly filesAt: (messageId: string) => FilesAt;
  readonly regenerate: (messageId: string) => void;
  readonly fork: (messageId: string) => void;
  /** Back to before the reply `messageId`'s turn: the conversation, the files, or both. */
  readonly rewind: (messageId: string, restore: CodeRewindRestore) => Promise<void>;
  /** The reply's turn took a copy of the files (its rewind can put them back). */
  readonly checkpointed: (message: Message) => boolean;
  /**
   * Shows the version `versionId` of the person's words (one of `Message.versions.ids`: an Edit or a Resend keeps the
   * one it replaced, decision D1) with the conversation that followed it. Absent: the chat shows no versions.
   */
  readonly switchVersion?: (versionId: string) => void;
}

/** What a message's chat actions call. */
export interface MessageControls extends MessageSourceControls {
  /** Starts editing the person's words `messageId` (they are sent from where they were: `resend`). */
  readonly edit: (messageId: string, content: string) => void;
}

/** The same controls without versions: the chat shows no version navigator (`chat.branching` off). */
export function withoutVersions(controls: MessageControls): MessageControls {
  const { switchVersion: _shown, ...rest } = controls;
  return rest;
}

/** The key a message's actions name it by (its client id while it is new, else its id). */
export const actionKey = (message: Message): string => message.clientMessageId ?? message.id;

/** Whether `messageId` (an id or a client id) is still in the conversation. */
export const hasMessage = (messages: readonly Message[], messageId: string): boolean =>
  messages.some((message) => message.id === messageId || actionKey(message) === messageId);

/** There is a turn to fork at: the message is a reply, or words that follow one. */
export function canForkAt(messages: readonly Message[], at: number): boolean {
  const message = messages[at];
  return message?.role === 'assistant' || messages.slice(0, at).some((m) => m.role === 'assistant');
}
