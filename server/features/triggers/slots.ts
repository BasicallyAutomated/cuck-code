/**
 * Schedule slots (A2b.5), pure: a schedule's SLOTS are instants (every N minutes counted from the epoch, or a time of
 * day in UTC), and a schedule fires for a slot at most once. After downtime it fires only for the LATEST slot that
 * has passed, never for the ones it slept through, and never for a slot from before the schedule existed.
 */
import type { ScheduleCadence } from '../../../src/api/contract/index.ts';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** The latest slot at or before `now` (ms since the epoch). */
export function latestSlot(cadence: ScheduleCadence, now: number): number {
  if (cadence.kind === 'every') {
    const period = cadence.minutes * MINUTE_MS;
    return Math.floor(now / period) * period;
  }
  const [hours, minutes] = cadence.atUtc.split(':').map(Number);
  const offset = ((hours ?? 0) * 60 + (minutes ?? 0)) * MINUTE_MS;
  const today = Math.floor(now / DAY_MS) * DAY_MS + offset;
  return today <= now ? today : today - DAY_MS;
}

/**
 * The slot to fire now, or null: the latest passed slot, when it is later than the last one fired and not before the
 * schedule was created. Every slot in between is skipped on purpose.
 */
export function slotToFire(
  cadence: ScheduleCadence,
  now: number,
  lastFired: number | null,
  createdAt: number,
): number | null {
  const slot = latestSlot(cadence, now);
  if (slot < createdAt) return null;
  if (lastFired !== null && slot <= lastFired) return null;
  return slot;
}

export const slotKey = (slot: number): string => `slot:${String(slot)}`;
