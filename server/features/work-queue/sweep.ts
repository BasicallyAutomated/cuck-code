/**
 * The resume sweep (A2b.1), at boot and every `sweepMs`: every running run whose lease expired (its worker died, a
 * SIGKILL or a crash) goes back to `queued` from its last finished step, and every parked run whose reason clears by
 * itself (budget, an account's limit, a used-up pool) is checked again and resumed once it is clear. A run parked
 * on a person or a machine waits for that answer (./routes.ts `resumeQueuedRun`, or the work that parked it) — unless
 * the person's inbox item it names is gone or no longer open: nothing will answer it then, so (when nothing else holds
 * it) it ends, saying why, and its session takes the person's next message. Nothing stale restarts on its own.
 * System scope, on purpose: it settles every person's runs.
 */
import { SELF_CLEARING } from './park.ts';
import { json } from './repo.ts';
import type { WorkQueueState } from './state.ts';

const PARKED_BATCH = 500;

/** Why a run parked on a person who can no longer answer ended (shown on the run). */
export const ORPHANED_PARK =
  'Ended: it waited on an inbox item that is gone or closed, so nothing would ever answer it. Send the chat a message to go on.';

export interface SweepResult {
  readonly recovered: number;
  readonly resumed: number;
}

export async function sweepQueue(state: WorkQueueState, now: Date): Promise<SweepResult> {
  const recovered = await state.queue.recover(now);
  let resumed = 0;
  const parked = await state.queue.list({ states: ['parked'], limit: PARKED_BATCH });
  for (const row of parked) {
    const reason = row.parked === null ? null : json(row.parked);
    if (reason === null) continue;
    if (reason.kind === 'waiting_on_person' && !(await state.personWaitOpen(reason.attentionId))) {
      if ((await state.parkCheck(row)) === null) await state.queue.endParked(row.id, ORPHANED_PARK);
      continue;
    }
    if (!SELF_CLEARING.has(reason.kind)) continue;
    if ((await state.parkCheck(row)) === null && (await state.queue.resume(row.id)) !== null) resumed += 1;
  }
  if (recovered > 0 || resumed > 0) void state.runner?.tick();
  return { recovered, resumed };
}
