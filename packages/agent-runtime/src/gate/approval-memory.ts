/**
 * What a session has already allowed, so the same command is not asked about twice (2026-11-25: `mkdir … && tar
 * -xzf …` was allowed by the reviewer once and then escalated four times). Two kinds of entry, both keyed on the
 * action's SHAPE (`shapeKey`: the tool, the machine and the command with its numbers and the machine tool's "how it
 * runs" note folded away):
 *
 *  - the reviewer allowed it: the same shape is allowed again without asking (a verdict never flips in a session);
 *  - the person chose (`allow_session`): the same shape runs.
 *
 * A worker (a subagent) also reads the person's allows of its parent and their ancestors (backlog
 * test-or-typecheck-failure-cycle: a worker started for the parent's task asked again, or was refused, for an edit the
 * person had allowed for the session). Read-only: a worker's own allow stays its own, never its parent's or a
 * sibling's; the reviewer's allows stay with the session whose context it judged; nothing crosses to a session that
 * is not an ancestor. The link is `inherit` (the runtime's `createSubagent`, and the gate from the session's `parentId`).
 *
 * Kept in this process, per session, bounded (MAX_SESSIONS sessions, MAX_SHAPES shapes each, oldest dropped). A
 * forced escalation (the rolling check) and the screens still come first: memory only skips the reviewer model and
 * the person, never a screen (../gate.ts › decide).
 */
import type { ActionRequest } from '../types.ts';

const MAX_SESSIONS = 500;
const MAX_SHAPES = 300;
/** Links kept (child → parent), oldest dropped; and how far up a worker looks. */
const MAX_LINKS = 5000;
const MAX_DEPTH = 16;

export interface ApprovalMemory {
  /** How the shape was allowed before in this session (or by the person in one of its ancestors), or null. */
  allowed(sessionId: string, key: string): 'reviewer' | 'person' | null;
  /** `sessionId` is a worker of `parentId`: it reads the person's allows there (never the other way). */
  inherit(sessionId: string, parentId: string): void;
  remember(sessionId: string, key: string, by: 'reviewer' | 'person'): void;
  forget(sessionId: string): void;
}

/** The action's shape: the same command, on the same machine, however it is run and with any numbers. */
export function shapeKey(action: Pick<ActionRequest, 'tool' | 'target'>, machineId?: string | null): string {
  const target = action.target
    .replace(/\s\(on ([A-Za-z0-9._:-]{3,60})(, [^()]*(\([^()]*\)[^()]*)*)?\)\s*$/, ' (on $1)')
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ')
    .trim();
  return `${action.tool}\u0000${machineId ?? ''}\u0000${target}`;
}

export function approvalMemory(): ApprovalMemory {
  const sessions = new Map<string, Map<string, 'reviewer' | 'person'>>();
  const parents = new Map<string, string>();
  return {
    allowed(sessionId, key) {
      const own = sessions.get(sessionId)?.get(key) ?? null;
      if (own === 'person') return own;
      const seen = new Set([sessionId]);
      for (let at = parents.get(sessionId); at !== undefined && !seen.has(at) && seen.size <= MAX_DEPTH;) {
        if (sessions.get(at)?.get(key) === 'person') return 'person';
        seen.add(at);
        at = parents.get(at);
      }
      return own;
    },
    inherit(sessionId, parentId) {
      if (sessionId === parentId || parents.get(sessionId) === parentId) return;
      parents.delete(sessionId);
      parents.set(sessionId, parentId);
      if (parents.size > MAX_LINKS) parents.delete(parents.keys().next().value as string);
    },
    remember(sessionId, key, by) {
      let shapes = sessions.get(sessionId);
      if (shapes === undefined) {
        shapes = new Map();
        sessions.set(sessionId, shapes);
        if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value as string);
      } else {
        // Most recently used last.
        sessions.delete(sessionId);
        sessions.set(sessionId, shapes);
      }
      // A person's allow outranks the reviewer's for the record; either allows.
      if (shapes.get(key) !== 'person') shapes.set(key, by);
      if (shapes.size > MAX_SHAPES) shapes.delete(shapes.keys().next().value as string);
    },
    forget(sessionId) {
      sessions.delete(sessionId);
      parents.delete(sessionId);
    },
  };
}

/** The process's memory, shared by the in-process runtime, the tool host's answers and the Claude Code bridge. */
export const SESSION_APPROVALS: ApprovalMemory = approvalMemory();
