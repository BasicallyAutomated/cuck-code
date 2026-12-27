/**
 * The recovery account decision (2026-12-13): when a durable job wakes a chat's recovery after a harness usage
 * limit, it asks this pure function which account to continue on — the first available account in the cycle (Account
 * Cycling), the chat's own account once its reset passes (Auto Resume), or a retry time. Accounts with an unknown
 * reset stay unavailable to automation (manual use is never blocked); manual account selection is untouched.
 */
import { accountsToCycle, type RecoverySettings } from './recovery-settings.ts';
import { automationAvailable } from './recovery-store.ts';

/**
 * Automation never fires at the exact second a hold lapses (the person's wording: 5 minutes AFTER the stated reset):
 * every automated wake-up — the first attempt after a limit and every rescheduled retry — waits this long past the
 * reset it points at (or past `now`, when the reset is unknown).
 */
export const RECOVERY_BUFFER_MS = 5 * 60_000;

/** The latest instant a JS Date can hold (ECMA-262: 8.64e15 ms past the epoch, +275760-09-13T00:00:00.000Z). */
const LATEST_INSTANT_MS = 8.64e15;

/**
 * The buffer past `base`, or null when that lies past the latest instant a Date can hold. A reset comes from text a
 * harness printed (stored in account_automation_holds), so an absurd or corrupt one must never become an Invalid Date
 * (a NaN runAt the job queue cannot schedule): it is treated like an unknown reset instead.
 */
function bufferPast(base: Date): Date | null {
  const at = base.getTime() + RECOVERY_BUFFER_MS;
  return at <= LATEST_INSTANT_MS ? new Date(at) : null;
}

/**
 * The first wake-up after a limit: 5 minutes after the stated reset when it is known, 5 minutes from `now` when it
 * is not (an unknown reset must not delay recovery less than a known one). A reset too late to add the buffer to
 * counts as unknown; `now` is the clock, and only a clock within 5 minutes of the year 275760 is held at that last
 * instant rather than answering an Invalid Date.
 */
export function recoveryFirstRunAt(resetAt: Date | null, now: Date): Date {
  return (resetAt !== null ? bufferPast(resetAt) : null) ?? bufferPast(now) ?? new Date(LATEST_INSTANT_MS);
}

/**
 * What the recovery does: `account` is the account id to continue on (null: the chat's own pick, no cycling),
 * `retryAt` a time to try again (null: do not retry; the chat needs manual attention).
 */
export interface RecoveryPick {
  readonly account: string | null;
  readonly retryAt: Date | null;
}

/**
 * The whole decision, pure (no db, no services):
 *
 *  - Both settings off: `{ account: null, retryAt: null }` — the caller cancels the recovery.
 *  - Account Cycling on: walk the cycle order (current last) and take the FIRST account automation may use; when
 *    none is available, retry at the EARLIEST known future reset among the candidates — an unknown reset never
 *    produces a retry, and no candidate with a known future reset means give up (`retryAt: null`).
 *  - Cycling off, Auto Resume on: the chat stays on its own account — not held (or no account at all) it can go
 *    now; held with a known future reset, retry at that reset; held with an unknown reset, give up (both null)
 *    until a successful use or a manual reset releases it.
 */
export function pickRecoveryAccount(
  settings: RecoverySettings,
  holds: ReadonlyMap<string, Date | null>,
  currentAccountId: string | null,
  now: Date,
): RecoveryPick {
  if (!settings.autoResume && !settings.accountCycling) return { account: null, retryAt: null };

  if (settings.accountCycling) {
    const candidates = accountsToCycle(settings, currentAccountId);
    for (const accountId of candidates) {
      // An account automation may use right now (no hold, or a reset already past): continue on it.
      if (automationAvailable(holds, accountId, now)) return { account: accountId, retryAt: null };
    }
    // None available: the earliest known future reset among the candidates, or give up — an unknown reset
    // (null) never produces a retry. The retry waits the buffer past that reset (never AT it: the hold must
    // have lapsed with room to spare before automation fires); a reset too late to add the buffer to (bufferPast)
    // is the latest one, so when it is the earliest every candidate's is, and the recovery gives up.
    let earliest: Date | null = null;
    for (const accountId of candidates) {
      const resetsAt = holds.get(accountId);
      if (resetsAt !== null && resetsAt !== undefined && resetsAt.getTime() > now.getTime()) {
        if (earliest === null || resetsAt.getTime() < earliest.getTime()) earliest = resetsAt;
      }
    }
    return { account: null, retryAt: earliest === null ? null : bufferPast(earliest) };
  }

  // Auto Resume only: the chat stays on its own account.
  if (currentAccountId === null || automationAvailable(holds, currentAccountId, now)) {
    return { account: currentAccountId, retryAt: null };
  }
  const resetsAt = holds.get(currentAccountId);
  // Held with a known future reset: retry 5 minutes past it (never AT it — the hold must have lapsed with room
  // to spare before automation fires). Held with an unknown (null) reset: give up until a successful use or a
  // manual reset releases the hold. A reset too late to add the buffer to (bufferPast) counts as unknown.
  const retryAt = resetsAt === null || resetsAt === undefined ? null : bufferPast(resetsAt);
  if (retryAt !== null) return { account: currentAccountId, retryAt };
  return { account: null, retryAt: null };
}
