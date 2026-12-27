/**
 * What a running turn is doing between its parts (2026-11-25). The parts say
 * most of it: reasoning grows, a tool call's card runs, a permission card waits. What no part says is told as an
 * `activity` event (`TurnActivity`, ../types.ts):
 *  - `model`: a model call has started and nothing has come back yet (./request.ts `streamRound`; `note` when a local
 *    model server says it is starting its model or finishing another answer);
 *  - `writing_tool`: the model is writing a tool call's arguments (a long file write), with its target once readable;
 *  - `reviewing`: the reviewer is deciding an action (`auto` mode's gate, the rolling check, the stop gates), here.
 * `null` clears it once a part says it again. Hosts turn it into the stream's `message.activity`.
 */
import type { Clock, ReviewerPort } from '../ports.ts';
import type { TurnActivity } from '../types.ts';
import type { TurnIo } from './io.ts';

/**
 * `io` that also tells what the turn is doing: `activity` emits with the turn's id, known once its `turn.started` has
 * gone out (before that there is no reply to say it on, and nothing is emitted).
 */
export function activityIo(io: TurnIo): TurnIo & { activity(activity: TurnActivity | null): void } {
  let turnId: string | null = null;
  return {
    emit(event) {
      if (event.type === 'turn.started') turnId = event.turnId;
      io.emit(event);
    },
    askPerson: (request, escalation, signal) => io.askPerson(request, escalation, signal),
    activity(activity) {
      if (turnId !== null) io.emit({ type: 'activity', turnId, activity });
    },
  };
}

/**
 * The `reviewing` activity's target while the stop gates check a finished answer (the diff reviewer, the hygiene
 * checks): pages say "the answer is done, the reviewer is checking the change", never an action's name.
 */
export const TURN_END_REVIEW_TARGET = 'turn-end';

/** The reviewer, telling `tell` while it decides (and clearing it once it has, whatever it answered). */
export function reviewerWithActivity(
  reviewer: ReviewerPort,
  clock: Pick<Clock, 'now'>,
  tell: (activity: TurnActivity | null) => void,
): ReviewerPort {
  return {
    async review(request, signal) {
      tell({ kind: 'reviewing', at: clock.now(), target: request.action.target });
      try {
        return await reviewer.review(request, signal);
      } finally {
        tell(null);
      }
    },
  };
}
