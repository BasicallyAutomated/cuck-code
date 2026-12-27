/**
 * The mock's chat strip paging (the server's: server/features/sessions/chat-strip.ts): the workspace's open sessions in
 * the strip's order (running, then waiting, then the newest activity). The first page holds every running and waiting
 * chat, then the rest up to `limit` (default 20, at most 100); `before` is the last chat of the page before (its
 * session id), and the next page of the rest starts after it.
 */
import {
  orderChatStrip,
  type CodeChatStripEntry,
  type CodeChatStripStatus,
  type ListCodeChatStripQuery,
  type ListCodeChatStripResult,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { codeErrors } from '../../../mocks/code.mock.ts';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
/**
 * The cursor's form: `strip.<session id>`, or `strip.~start` before the first chat of the rest (a first page the
 * running and waiting chats filled).
 */
const CURSOR = { prefix: 'strip.', start: '~start' } as const;
const PREFIX = CURSOR.prefix;
const START = CURSOR.start;
/** The states every first page holds whole. */
const LIVE: ReadonlySet<string> = new Set<CodeChatStripStatus>(['running', 'waiting']);

export function pageChatStrip(
  entries: readonly CodeChatStripEntry[],
  query: ListCodeChatStripQuery,
): ListCodeChatStripResult {
  const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const ordered = orderChatStrip(entries);
  // Every running and waiting chat is on the first page, even past `limit`; the rest page by cursor.
  const live = ordered.filter((entry) => LIVE.has(entry.status));
  const rest = ordered.filter((entry) => !live.includes(entry));
  let start = 0;
  if (query.before !== undefined) {
    const after = query.before.startsWith(PREFIX) ? query.before.slice(PREFIX.length) : null;
    const at = after === START ? -1 : rest.findIndex((entry) => entry.sessionId === after);
    if (after === null || (after !== START && at === -1)) throw new ApiFailure(codeErrors.chatStripCursor.error);
    start = at + 1;
  }
  const first = query.before === undefined;
  const room = first ? Math.max(limit - live.length, 0) : limit;
  const shown = rest.slice(start, start + room);
  const last = shown.at(-1);
  const more = start + room < rest.length;
  return {
    chats: first ? [...live, ...shown] : shown,
    total: ordered.length,
    nextCursor: more ? `${PREFIX}${last === undefined ? START : last.sessionId}` : null,
  };
}
