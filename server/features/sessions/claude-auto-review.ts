/**
 * Auto mode on Claude Code (the owner's): Claude Code asks `mcp__gate__approve` before
 * every action its own mode would ask about, and the relay turns each ask into a person's card. In Auto that card is
 * wrong: the SAME gate the in-process agent uses (`decide` of @cuckcode/agent-runtime: reads allowed, the SCREENS, then
 * the reviewer with its decision model, failing closed) answers first, and only an escalation (or any failure) reaches
 * the person, with the reviewer's reason on the card. Every other mode asks as before.
 *
 * Since 2026-11-28 a Claude Code session runs Auto as Claude Code's own `auto` (its classifier), and the owner chose
 *: the session passes no reviewer (`reviewer: null`), so what Claude Code still asks
 * about reaches the person after the reads, the remembered allows and the screens, and the card names no missing
 * reviewer. A host that passes a reviewer still gets it.
 */
import {
  decide,
  SESSION_APPROVALS,
  shapeKey,
  type AgentSession,
  type Clock,
  type ReviewerPort,
  type ApprovalMemory,
  type ReviewRequest,
  type ToolEffect,
} from '@cuckcode/agent-runtime';
import type { PermissionRequestPart } from '../../../src/api/contract/index.ts';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import { relative, isAbsolute } from 'node:path';
import { NO_REVIEWER } from '../../../packages/agent-runtime/src/gate.ts';

const READ_TOOLS = new Set(['read', 'grep', 'glob', 'ls', 'notebookread', 'todowrite', 'exitplanmode', 'bashoutput']);
const EDIT_TOOLS = new Set(['edit', 'write', 'multiedit', 'notebookedit']);
const NETWORK_TOOLS = new Set(['webfetch', 'websearch']);

/** The gate's view of one Claude Code tool: its effect (`read` for plain reads) and the target the screens read. */
export function effectOfClaudeTool(tool: string): ToolEffect | 'read' {
  const name = tool.toLowerCase();
  if (READ_TOOLS.has(name)) return 'read';
  if (name === 'bash') return 'execute';
  if (EDIT_TOOLS.has(name)) return 'edit';
  if (NETWORK_TOOLS.has(name)) return 'network';
  return 'execute'; // an MCP or unknown tool: never a free read, the reviewer judges it by its name
}

/** A path inside the project is shown relative to it (the screens read an absolute path as "outside the project"). */
export function projectRelative(root: string, target: string): string {
  if (!isAbsolute(target)) return target;
  const rel = relative(root, target);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? target : rel;
}

export interface AutoReviewDeps {
  readonly mode: () => Promise<string>;
  readonly reviewer: ReviewerPort | null;
  readonly clock: Clock;
  readonly session: AgentSession;
  readonly root: string;
  readonly task: string;
  readonly recent: () => readonly string[];
  /** The card as today: the person's answer. */
  readonly askPerson: (card: PermissionRequestPart) => Promise<PermissionDecision>;
  /** The reviewer allowed this card (for the log). */
  readonly allowed?: (card: PermissionRequestPart) => void;
  readonly timeoutMs?: number;
  /** What the session already allowed (default: the process's SESSION_APPROVALS). */
  readonly memory?: ApprovalMemory;
}

/** Wraps the relay's `decide`: Auto goes through the runtime's gate first; any throw becomes the person's card. */
export function autoReviewedDecide(deps: AutoReviewDeps): (card: PermissionRequestPart) => Promise<PermissionDecision> {
  return async (card) => {
    let escalation: string | null = null;
    try {
      const mode = await deps.mode();
      // A worker (a session with a parent) in ask or acceptEdits does not ask again for what a person allowed "for the
      // session" for it or an ancestor: the same shape the gate reads (`decide`), never the reviewer's allows, and
      // never for a top-level session (its own remembered allows stay Auto-only here).
      if ((mode === 'ask' || mode === 'acceptEdits') && deps.session.parentId !== null) {
        const memory = deps.memory ?? SESSION_APPROVALS;
        const effect = effectOfClaudeTool(card.tool);
        if (effect !== 'read') {
          const target = effect === 'edit' ? projectRelative(deps.root, card.target) : card.target;
          memory.inherit(deps.session.id, deps.session.parentId);
          if (memory.allowed(deps.session.id, shapeKey({ tool: card.tool, target })) === 'person') {
            deps.allowed?.(card);
            return 'allow_once';
          }
        }
      }
      if (mode === 'auto') {
        const effect = effectOfClaudeTool(card.tool);
        const target = effect === 'edit' ? projectRelative(deps.root, card.target) : card.target;
        const review: ReviewRequest = {
          session: deps.session,
          task: deps.task,
          recent: deps.recent(),
          action: {
            sessionId: deps.session.id,
            tool: card.tool,
            effect: effect === 'read' ? 'execute' : effect,
            target,
            sessionRule: card.sessionRule,
          },
          ledger: deps.session.ledger,
        };
        // `decide` with a person that must never be reached here: its outcome says allowed-by-reviewer or escalation.
        let asked: string | null | undefined;
        const outcome = await decide(
          'auto',
          effect,
          review,
          {
            reviewer: deps.reviewer,
            clock: deps.clock,
            ...(deps.timeoutMs === undefined ? {} : { reviewerTimeoutMs: deps.timeoutMs }),
            askPerson: (why) => {
              asked = why;
              return Promise.resolve('deny');
            },
            // The reviewer's earlier allows of the same shape (a person's choice is remembered below).
            memory: deps.memory ?? SESSION_APPROVALS,
          },
          new AbortController().signal,
        );
        if (outcome.allowed) {
          deps.allowed?.(card);
          return 'allow_once';
        }
        escalation = asked ?? outcome.escalation;
        // With no reviewer model (a Claude Code session: Auto is its classifier), the card names no missing reviewer.
        if (escalation === NO_REVIEWER) escalation = null;
      }
    } catch (error) {
      escalation = `the reviewer could not run: ${error instanceof Error ? error.message.slice(0, 200) : 'failed'}`;
    }
    const person = await deps.askPerson(
      escalation === null ? card : { ...card, target: `${card.target} (why: ${escalation})` },
    );
    // "Allow this kind for the rest of the session": the same shape runs without asking again in Auto.
    if (person === 'allow_session') {
      const effect = effectOfClaudeTool(card.tool);
      const target = effect === 'edit' ? projectRelative(deps.root, card.target) : card.target;
      (deps.memory ?? SESSION_APPROVALS).remember(deps.session.id, shapeKey({ tool: card.tool, target }), 'person');
    }
    return person;
  };
}
