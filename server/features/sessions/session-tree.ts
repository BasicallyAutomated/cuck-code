/**
 * Whose subagent a session is (2026-12-05): a parent fully controls its own subagents (any depth below it), and
 * an agent NEVER reaches into ANOTHER agent's subagents: such a request is refused here, on the server, naming that
 * subagent's parent so the request can go there instead. Every control verb of this app's agent (./session-messages.ts:
 * send, wake, read, stop) and the MCP `read_session` of a session's Claude Code run (../mcp/tools/sessions.ts) ask it.
 * A subagent is a session row with a `parent_id`; the chain of parents ends at the top-level session of its tree.
 */
import type { SessionStatus } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { sessionsDb } from './store.ts';

/** The deepest a tree is followed up (crews nest a few levels; a loop in the rows cannot hang a call). */
const MAX_DEPTH = 16;

export interface TreeSession {
  readonly id: string;
  readonly title: string;
  readonly parentId: string | null;
  readonly projectId: string;
  readonly status: SessionStatus;
}

/** A subagent session of the person, with its parents from the nearest up to its tree's top (null: none of theirs, or not a subagent). */
export interface SubagentPlace {
  readonly session: TreeSession;
  readonly parents: readonly TreeSession[];
}

/** `sessionId` when it is one of the person's subagents, with its chain of parents; null for anything else. */
export async function subagentPlace(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<SubagentPlace | null> {
  return withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, async (db) => {
    const one = async (id: string): Promise<TreeSession | null> => {
      const row = await sessionsDb(db)
        .selectFrom('agent_sessions')
        .select(['id', 'title', 'parent_id', 'project_id', 'status', 'user_id'])
        .where('id', '=', id)
        .executeTakeFirst();
      if (row?.user_id !== principal.userId) return null;
      return { id: row.id, title: row.title, parentId: row.parent_id, projectId: row.project_id, status: row.status };
    };
    const session = await one(sessionId);
    if (session?.parentId == null) return null;
    const parents: TreeSession[] = [];
    let next: string | null = session.parentId;
    while (next !== null && parents.length < MAX_DEPTH) {
      const parent = await one(next);
      if (parent === null) break;
      parents.push(parent);
      next = parent.parentId;
    }
    return { session, parents };
  });
}

const named = (session: TreeSession): string =>
  `“${session.title.replace(/\s+/g, ' ').trim().slice(0, 80)}” (session ${session.id})`;

/**
 * Why `callerSessionId` may not reach the subagent at `place`, or null when it is the caller's own (the caller is one
 * of its parents). The refusal names the subagent's parent to ask instead, and the chat at the top of its tree when
 * that parent is itself a subagent.
 */
export function crossTreeRefusal(callerSessionId: string, place: SubagentPlace): string | null {
  if (place.parents.some((parent) => parent.id === callerSessionId)) return null;
  const [parent] = place.parents;
  const top = place.parents.at(-1);
  if (parent === undefined) return `${named(place.session)} is another agent’s subagent: you may not reach into it.`;
  // A parent that is itself a subagent is out of reach too: the request goes to the chat at the top of its tree.
  const ask = parent.parentId !== null && top?.parentId === null ? top : parent;
  const via = ask === parent ? '' : ` (that parent is itself a subagent of the chat ${named(ask)}: ask that chat)`;
  return `${named(place.session)} is a subagent of ${named(parent)}, not one of yours: an agent never reaches into another agent’s subagents (no messages, reads, wakes or stops). Ask its parent instead${via}: send_message to ${ask.id} with what you want of it.`;
}
