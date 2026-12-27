/**
 * The Code tab's adapter of a chat's message actions (src/app/chat-surface/actions, one-chat step 1): the port bound to
 * the session's controller, once, and what going back would take with it, read from the session's parts.
 */
import { useMemo } from 'react';
import type { Message } from '../../../../api/contract/index.ts';
import type { FilesAt, MessageSourceControls } from '../../../../app/chat-surface/actions/index.ts';
import { agentParts, messageKey, type AgentController } from '../../state/agent.ts';
import { hasPartOfType } from '../../state/part-index.ts';

/**
 * The port, bound to the session's controller once. `files` false (a projectless chat: no project, no files): its
 * Edit and Resend never ask about files, and its rewind offers the conversation only.
 */
export function useCodeMessageControls(agent: AgentController, files = true): MessageSourceControls {
  return useMemo<MessageSourceControls>(
    () => ({
      resend: (messageId, content, restore) => agent.resendFrom(messageId, content, restore),
      filesAt: (messageId) => (files ? filesAt(agent.state().messages, messageId) : NO_FILES),
      regenerate: (messageId) => {
        void agent.regenerate(messageId);
      },
      fork: (messageId) => {
        void agent.fork(messageId);
      },
      rewind: (messageId, restore) => agent.rewind(messageId, restore),
      checkpointed: (message) => files && hasPartOfType(message, 'checkpoint'),
      switchVersion: (versionId) => {
        void agent.switchVersion(versionId);
      },
    }),
    [agent, files],
  );
}

const NO_FILES: FilesAt = { changed: false, checkpointed: false };

/** A tool step that changes files (bare names: a Claude Code run calls an app tool `mcp__<server>__<name>`). */
const EDIT_TOOLS =
  /^(write_file|edit_file|edit_notebook|apply_patch|delete_file|move_file|Write|Edit|MultiEdit|NotebookEdit)$/;

const changesFiles = (message: Message): boolean =>
  agentParts(message).some(
    (part) => part.type === 'checkpoint' || (part.type === 'file_edit' && part.status === 'applied'),
  ) ||
  (message.parts ?? []).some(
    (part) => part.type === 'tool_call' && EDIT_TOOLS.test(part.name.replace(/^mcp__.+?__/, '')),
  );

/** What going back to before the person's words `messageId` would take with it (nothing: not found). */
export function filesAt(messages: readonly Message[], messageId: string): FilesAt {
  const at = messages.findIndex((message) => message.id === messageId || messageKey(message) === messageId);
  if (at < 0) return NO_FILES;
  const reply = messages[at + 1];
  return {
    changed: messages.slice(at).some(changesFiles),
    // The rewind puts back the checkpoint of the turn it goes back to: the one these words started.
    checkpointed: reply?.role === 'assistant' && hasPartOfType(reply, 'checkpoint'),
  };
}
