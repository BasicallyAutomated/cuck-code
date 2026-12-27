/**
 * The durable recovery job (2026-12-13): a harness turn stopped on a usage limit; this job wakes at the reset
 * time and drives the chat's recovery through the store (recovery-store.ts, migration 0041), the settings
 * (recovery-settings.ts) and the account decision (recovery-pick.ts). Nothing schedules it yet — the failure-handling
 * wiring is the NEXT slice — but the machinery is real and tested: the atomic claim stops a second timer, a restart or
 * a Cancel from double-running, and a reschedule carries the SAME generation so the claim succeeds again at that time.
 */
import type { CodeSessionRecovery } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { pickRecoveryAccount } from './recovery-pick.ts';
import { recoverySettingsOf } from './recovery-settings.ts';
import { accountHolds, claimRecovery, finishRecovery, retryRecovery } from './recovery-store.ts';
import { asOwner, type SessionOwner } from './store.ts';

/** The job type the queue runs (server/features/index.ts registers the handler; nothing schedules it yet). */
export const RECOVERY_JOB = 'sessions.recovery';

/** What the job wakes for: which chat, and which run of its recovery (a new failure or a Cancel bumps the generation). */
export interface RecoveryJobPayload {
  readonly sessionId: string;
  readonly generation: number;
  /** The chat's owner, captured when the recovery was scheduled (the queue's handlers run system-scoped, so the owner travels with the job). */
  readonly owner: SessionOwner;
}

/**
 * What a recovery run decided:
 *  - `continued`: an account was available now and the continuation ran;
 *  - `rescheduled`: the earliest known future reset says try again then (same generation, re-claimable);
 *  - `finished`: the recovery row is cleared (a continuation completed; reserved for the full continuation path —
 *    the next slice — where the run ends here instead of at `continued`);
 *  - `stale`: claimRecovery returned null — the schedule was cancelled or replaced (a Cancel, a newer failure, or
 *    another timer already claimed it): this run does nothing;
 *  - `gave-up`: the pick said retryAt null with nothing to continue — the chat needs manual attention.
 */
export type RecoveryOutcome = 'continued' | 'rescheduled' | 'finished' | 'stale' | 'gave-up';

/**
 * One recovery run. The atomic claim is the whole guard against double-running, so it comes first and a null claim
 * ends the run. The only catch is the continuation's requeue-and-rethrow in branch (g); everything else lets the job
 * queue's own backoff retry (its visibility timeout already guards against a dead worker holding the row in 'running').
 */
export async function runRecovery(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  generation: number,
  now: Date,
): Promise<RecoveryOutcome> {
  // (a) The atomic claim: null means the row was cancelled, replaced by a newer failure, or already claimed.
  const claimed = await claimRecovery(services, owner, sessionId, generation);
  if (claimed === null) return 'stale';

  // (b) Settings and holds: the settings through the owner's db (RLS on), like recovery-store.ts does; the holds are
  // per-account, not per-person, so they read the bare db (recovery-store.ts, accountHolds).
  const settings = await asOwner(services, owner, (db) => recoverySettingsOf(db, sessionId));
  const holds = await accountHolds(services);

  // (c)+(d) The current account is the claimed recovery's; the decision is the pure one (recovery-pick.ts).
  const pick = pickRecoveryAccount(settings, holds, claimed.accountId, now);

  // (e) Nothing to continue and no retry: clear the row; the chat needs manual attention.
  if (pick.retryAt === null && pick.account === null) {
    await finishRecovery(services, owner, sessionId, generation);
    return 'gave-up';
  }

  // (f) A retry time: put the row back in the queue — 'waiting' again at the new time, so the rescheduled job's
  // claim succeeds. The SAME generation goes in the payload (a reschedule never bumps it, or the claim would see
  // a replaced schedule).
  if (pick.retryAt !== null) {
    await retryRecovery(services, owner, sessionId, generation, pick.retryAt);
    await enqueue(services.db, RECOVERY_JOB, { sessionId, generation, owner } satisfies RecoveryJobPayload, {
      runAt: pick.retryAt,
      dedupeKey: `recovery:${sessionId}`,
    });
    return 'rescheduled';
  }

  // (g) An account is available now (null: the chat's own account is free — Auto Resume without a hold). Continue,
  // then clear the row. A throw from the continuation is the one catch: the row goes back to 'waiting' (the queue's
  // backoff redelivers this job, whose claim then succeeds again) and the error is rethrown so the attempt counts.
  try {
    await continueOnAccount(services, owner, sessionId, pick.account, claimed);
  } catch (error) {
    await retryRecovery(services, owner, sessionId, generation, now);
    throw error;
  }
  await finishRecovery(services, owner, sessionId, generation);
  return 'continued';
}

/**
 * Continues the chat's saved conversation on the picked account with a continuation instruction — never a re-send of
 * the failed turn. NEXT SLICE (2026-12-13): the failure-handling wiring schedules this job and supplies the real
 * continuation (per-account harness conversation ids, the saved turns); until then this is a stub, called only from
 * the 'continue' branch, so the machinery is real and tested without pretending to continue anything.
 */
function continueOnAccount(
  _services: AppServices,
  _owner: SessionOwner,
  _sessionId: string,
  _accountId: string | null,
  _claimed: CodeSessionRecovery,
): Promise<void> {
  return Promise.reject(new Error('recovery continuation: next slice (2026-12-13)'));
}
