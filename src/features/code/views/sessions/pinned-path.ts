/** Where a pinned session opens (./PinnedSection.tsx): its chat, or its project (which then opens it: `rememberSession`). */
import type { CodeSession } from '../../../../api/contract/index.ts';
import { paths } from '../../../../app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../params.ts';
import { chatPath } from '../chats/paths.ts';

export function pinnedSessionPath(session: CodeSession): string {
  if (session.projectless === true) return chatPath(session.id);
  return `${paths.route('code')}?${CODE_PROJECT_PARAM}=${encodeURIComponent(session.projectId)}`;
}
