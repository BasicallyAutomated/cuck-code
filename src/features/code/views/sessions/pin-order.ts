/**
 * Pinned sessions first (2026-11-25; CodeSession.pinnedAt): the newest pin first, then the list's own order
 * (the server already sends them so; a server older than the field sends no pins, and the order stays as it came).
 */
import type { CodeSession } from '../../../../api/contract/index.ts';

export const isPinned = (session: CodeSession): boolean => (session.pinnedAt ?? null) !== null;

/** A stable sort: pinned (newest pin first), then the rest in the order given. */
export function pinnedFirst<T extends CodeSession>(sessions: readonly T[]): readonly T[] {
  return sessions
    .map((session, index) => ({ session, index }))
    .sort((a, b) => {
      const at = a.session.pinnedAt ?? null;
      const bt = b.session.pinnedAt ?? null;
      if (at !== null && bt !== null && at !== bt) return at < bt ? 1 : -1;
      if ((at === null) !== (bt === null)) return at === null ? 1 : -1;
      return a.index - b.index;
    })
    .map(({ session }) => session);
}
