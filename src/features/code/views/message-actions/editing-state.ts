/**
 * Editing a message of yours in a Code-tab chat: the chat surface's editing (src/app/chat-surface/actions/editing-state.ts)
 * over the session's controller (./controls.ts). The desk, the phone and projectless chats alike.
 */
import type { Message } from '../../../../api/contract/index.ts';
import {
  useMessageEditing as useChatMessageEditing,
  type MessageEditing,
} from '../../../../app/chat-surface/actions/index.ts';
import type { AgentController } from '../../state/agent.ts';
import { useCodeMessageControls } from './controls.ts';

export type { EditingMessage, MessageEditing } from '../../../../app/chat-surface/actions/index.ts';

/** The session's message controls with editing; `files` false: a projectless chat (./controls.ts). */
export function useMessageEditing(
  agent: AgentController,
  sessionId: string | null,
  messages: readonly Message[],
  running: boolean,
  files = true,
): MessageEditing {
  return useChatMessageEditing(useCodeMessageControls(agent, files), sessionId, messages, running);
}
