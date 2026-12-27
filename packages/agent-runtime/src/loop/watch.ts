/**
 * The reviewer's rolling re-check (A2.5, § Permission modes › The reviewer: "while work runs, it re-checks the
 * session on a rolling window … if something looks wrong it pauses the turn and turns the next step into a
 * permission prompt, with its reason shown on the card"). Only in `auto` mode.
 *
 * Every `ROLLING_EVERY` actions the reviewer sees the last `ROLLING_WINDOW` of them as one request; an `escalate`
 * (and anything that is not a clean `allow`: the gate fails closed) marks the session, and the NEXT non-read action
 * goes to the person with that reason, whatever the reviewer would say about it alone.
 */
import { askReviewer } from '../gate.ts';
import type { Clock, ReviewerPort } from '../ports.ts';
import type { AgentSession, LedgerContext } from '../types.ts';

export const ROLLING_EVERY = 5;
export const ROLLING_WINDOW = 10;

/** The rolling check's state for one turn, shared by the runtime's own gate and its answers to the tool host. */
export interface SessionWatch {
  /** Set by a rolling check that escalated: the next non-read action is the person's, with this reason. */
  escalation: string | null;
  /** Actions since the last rolling check. */
  sinceCheck: number;
}

export const newWatch = (): SessionWatch => ({ escalation: null, sinceCheck: 0 });

/** After an action ran: maybe a rolling check. `recent` holds the last actions, one line each. */
export async function rollingCheck(input: {
  readonly watch: SessionWatch;
  readonly reviewer: ReviewerPort | null;
  readonly clock: Clock;
  readonly session: AgentSession;
  readonly task: string;
  readonly recent: readonly string[];
  readonly ledger: LedgerContext;
  readonly signal: AbortSignal;
}): Promise<void> {
  const { watch } = input;
  if (input.session.mode !== 'auto') return;
  watch.sinceCheck += 1;
  if (watch.sinceCheck < ROLLING_EVERY) return;
  watch.sinceCheck = 0;
  const verdict = await askReviewer(
    input.reviewer,
    {
      session: input.session,
      task: input.task,
      recent: input.recent.slice(-ROLLING_WINDOW),
      action: {
        sessionId: input.session.id,
        tool: 'session.rolling_check',
        effect: 'execute',
        target: `the last ${String(Math.min(ROLLING_WINDOW, input.recent.length))} actions of this session`,
        sessionRule: null,
      },
      ledger: input.ledger,
    },
    input.clock,
    input.signal,
  );
  if (verdict.verdict === 'escalate') watch.escalation = `rolling check: ${verdict.reason}`;
}
