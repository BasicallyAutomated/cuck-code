/**
 * A transcript's rows with the "cleared, view earlier" divider (./ClearedDivider.tsx) in place: the rows of the
 * messages from before the session's `/clear` (`clearedSplit`) fold behind it, the rest follow. The desk (AgentPanel)
 * and a projectless chat (../chats/ChatPage.tsx) draw their rows through it.
 */
import type { ReactNode } from 'react';
import type { CodeSession, Message } from '../../../../api/contract/index.ts';
import { ClearedDivider } from './ClearedDivider.tsx';
import { clearedSplit } from './use-session-lifecycle.ts';

export function withClearedDivider(
  session: Pick<CodeSession, 'clearedAt'> | null,
  messages: readonly Message[],
  rowsOf: (message: Message, at: number) => readonly ReactNode[],
): ReactNode[] {
  const rows = (from: number, to: number): ReactNode[] =>
    messages.slice(from, to).flatMap((message, index) => rowsOf(message, from + index));
  const split = clearedSplit(session, messages);
  if (split === null) return rows(0, messages.length);
  return [
    <ClearedDivider key="cleared" count={split}>
      {rows(0, split)}
    </ClearedDivider>,
    ...rows(split, messages.length),
  ];
}
