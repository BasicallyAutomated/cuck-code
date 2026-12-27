/**
 * A server-hosted session's approval cards, asked in the terminal (terminal mode: the app opens its CLI on one of its
 * own sessions, server/features/sessions/terminal/cuck.ts). Such a session's tools run on the server, which asks the
 * person with a `permission_request` part in the reply, never through the local tool host: the terminal asks it like
 * the local host's own question (./PermissionPrompt.tsx) and answers it through the server (`respondCodePermission`).
 */
import type { MessagePart, PermissionRequestPart } from '../../../sdk/src/index.ts';
import type { PermissionRequest } from '../../../tool-host/src/protocol/permissions.ts';
import { isToolName } from '../../../tool-host/src/protocol/tools.ts';

/** The first card of the reply that waits for the person and was not asked yet, or null. */
export function waitingCard(
  parts: readonly (MessagePart | undefined)[],
  asked: ReadonlySet<string>,
): PermissionRequestPart | null {
  for (const part of parts)
    if (part?.type === 'permission_request' && part.status === 'pending' && !asked.has(part.id)) return part;
  return null;
}

/** Whether the card `id` still waits (another screen may have answered it, or the turn ended). */
export const stillWaiting = (parts: readonly (MessagePart | undefined)[], id: string): boolean =>
  parts.some((part) => part?.type === 'permission_request' && part.id === id && part.status === 'pending');

/** The card as the terminal's question: what it is about, and the answers it offers. */
export function requestOfCard(card: PermissionRequestPart): PermissionRequest {
  return {
    requestId: card.id,
    callId: card.id,
    // A server tool the terminal does not know by name is asked about by its kind (a command, an edit, git).
    tool: isToolName(card.tool)
      ? card.tool
      : card.action === 'edit'
        ? 'fs.write'
        : card.action === 'vcs'
          ? 'git.commit'
          : 'cmd.run',
    category: card.action,
    target: card.target,
    ...(card.cwd === null ? {} : { cwd: card.cwd }),
    sessionRule: card.sessionRule,
    options: card.options,
  };
}
