/**
 * What Cuck Code itself says in a session, never in the person's name (2026-12-01: after an update he came back
 * to a chat holding a long resume message he never sent):
 *
 *  - a reply a restart cut off (an update, or any stop) ends STOPPED with `RESTART_REASON`: the transcript shows it as
 *    a short note under the reply, and the person carries on by sending a message (./sweep.ts ends it, ./view.ts
 *    reads it back). Nothing is sent for them.
 *  - the supervisor's turns (../supervisor/effects.ts) open with its own words: the transcript shows them as its notes,
 *    and the goal it restates is the person's, never an earlier check of its own (`goalUnder`).
 */
import type { Turn } from '@cuckcode/agent-runtime';

export const RESTART_REASON =
  'Interrupted by a Cuck Code restart (an update or a stop): this reply stopped here and nothing more ran. Send a message to carry on.';

/** The words the sweep wrote before 2026-12-01: those turns read back as interrupted by a restart too. */
const EARLIER_RESTART_REASON =
  'Cuck Code restarted while this reply ran, and it stopped here: nothing more ran. Send a message to carry on.';

/** Whether a restart ended the turn (the sweep's end, not a stop, a failure or a peer that went away). */
export function endedByRestart(turn: Pick<Turn, 'status' | 'error'>): boolean {
  return turn.status === 'interrupted' && (turn.error === RESTART_REASON || turn.error === EARLIER_RESTART_REASON);
}

/** How the supervisor's status check opens, the goal it restates, and the ask it ends with. */
export const SUPERVISOR_CHECK = 'Status check from the supervisor: ';
export const SUPERVISOR_CONTINUE = 'Continue from where you stopped. ';
/**
 * A restart's turn (2026-12-20): the status check with its reason, then this, the person's goal under it, and
 * `SUPERVISOR_RESTART_ASK` last. Before, it opened "Continue from where you stopped. Your goal is: <the person's
 * message>", which read as the person's message sent again; that shape is still read back (`isSupervisorInput`).
 */
export const SUPERVISOR_RESTARTED = 'It stopped this reply and started it again.';
export const SUPERVISOR_RESTART_ASK = 'Continue from where you stopped.';
export const SUPERVISOR_GOAL = 'Your goal is: ';
export const SUPERVISOR_ASK =
  'Say in one line what you have done so far and what your next concrete step is, then take that step.';
/**
 * In Plan mode writing files is off (packages/agent-runtime/src/planning/policy.ts), so the check never asks for code:
 * it names the way out, the plan (2026-12-01, "SlingShot Example": a Plan-mode chat was told "no actual code has been
 * implemented" and went on writing its to-do list).
 */
export const SUPERVISOR_PLAN_MODE = "You're in Plan mode: writing files is off. Put the change in submit_plan.";
export const SUPERVISOR_PLAN_ASK =
  'Say in one line what you have found so far, then put the change in submit_plan for the person to approve.';

/** Whether a turn's input is the supervisor's (a status check, or its restart's "continue"). */
export function isSupervisorInput(input: string): boolean {
  return input.startsWith(SUPERVISOR_CHECK) || input.startsWith(`${SUPERVISOR_CONTINUE}${SUPERVISOR_GOAL}`);
}

const DEPLOY_NOTE = '[deploy] ';

/**
 * The person's own goal in a turn's input: the supervisor's checks unwrapped (a check of a check named the last check
 * as the goal, 2026-12-01: "Your goal is: Status check from the supervisor: … Your goal is: Status check …" for three
 * hours), and a deploy's note before the person's words dropped. Empty when nothing of the person's is left.
 */
export function goalUnder(input: string): string {
  let goal = input;
  for (let depth = 0; depth < 20 && isSupervisorInput(goal); depth += 1) {
    const at = goal.indexOf(SUPERVISOR_GOAL);
    if (at < 0) return '';
    goal = goal.slice(at + SUPERVISOR_GOAL.length);
    const ask = Math.max(
      goal.lastIndexOf(`\n${SUPERVISOR_ASK}`),
      goal.lastIndexOf(`\n${SUPERVISOR_PLAN_ASK}`),
      goal.lastIndexOf(`\n${SUPERVISOR_RESTART_ASK}`),
    );
    if (ask >= 0) goal = goal.slice(0, ask);
  }
  while (goal.startsWith(DEPLOY_NOTE)) {
    const end = goal.indexOf('\n\n');
    goal = end < 0 ? '' : goal.slice(end + 2);
  }
  return goal.trim();
}
