/**
 * The link connector's schedule (moved from server/features/hub-link/connector.ts, L.19; re-exported there): how a
 * link that dials out to a hub keeps trying while the hub is away. A hub restarting (an AutoHUB deploy) is the normal
 * case, so failures back off instead of hammering it:
 *
 *  - Healthy: failures reset, the next attempt is now.
 *  - A failure: failures + 1, and the next attempt waits `backoffMs(failures)`: doubling from 2 s to a 5-minute cap,
 *    with jitter (50–100 % of it) so many installs do not return to one hub at the same instant.
 *
 * Used by the archived server-mode hub link (its per-hub tick) and by the app link (server/features/app-link: the
 * stream's reconnects and the outbox's drains). Dialect-free and table-free: callers keep their own state.
 */

export const LINK_TICK_MS = 5_000;
const BASE_MS = 2_000;
const CAP_MS = 5 * 60_000;

/** How long to wait after `failures` failures in a row (1 or more): 2 s doubling to 5 min, 50–100 % of it. */
export function backoffMs(failures: number, random: () => number = Math.random): number {
  const exponent = Math.min(Math.max(failures, 1) - 1, 20);
  const ceiling = Math.min(BASE_MS * 2 ** exponent, CAP_MS);
  return Math.round(ceiling * (0.5 + random() * 0.5));
}

export interface LinkAttempt {
  readonly failures: number;
  readonly nextAttemptAt: Date;
}

/** The schedule after one attempt that went `ok` (or not), made at `at`. */
export function afterAttempt(ok: boolean, failures: number, at: Date, random: () => number = Math.random): LinkAttempt {
  const next = ok ? 0 : failures + 1;
  return { failures: next, nextAttemptAt: ok ? at : new Date(at.getTime() + backoffMs(next, random)) };
}
