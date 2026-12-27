/**
 * Where a chat of the strip opens: a projectless chat at `?chat=`, a project's session in its project with
 * `?session=` (./use-session-param.ts switches the workspace to it; `rememberSession` makes a project that opens now
 * start on it).
 */
import type { CodeChatStripEntry } from '../../../../api/contract/index.ts';
import { paths } from '../../../../app/route-paths.ts';
import { CODE_PROJECT_PARAM, CODE_SESSION_PARAM } from '../../params.ts';
import { chatPath } from '../chats/paths.ts';

export function chatStripPath(chat: Pick<CodeChatStripEntry, 'sessionId' | 'projectId' | 'projectless'>): string {
  if (chat.projectless) return chatPath(chat.sessionId);
  const search = new URLSearchParams({ [CODE_PROJECT_PARAM]: chat.projectId, [CODE_SESSION_PARAM]: chat.sessionId });
  return `${paths.route('code')}?${search.toString()}`;
}
