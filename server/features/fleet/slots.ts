/**
 * Unblocking work goes first (ledger A3.28; DESIGN.md § Resource reservations › Admission). Two holds on every
 * machine's reservation, read by BOTH gates (the scheduler's commit and the machine's own admission queue, which share
 * `roomIn`):
 *   - the KEPT slot: one slot's share (jobs, memory, cores) that only `unblocking` work may use, so a fix to the build's
 *     own tooling or a gate starts at once even when every other slot is full;
 *   - the INTERACTIVE reserve: the last slot's share, which unattended and background work (a long gate run) may never
 *     take, so a person's interactive check always has room.
 * A slot's share is the reservation divided by its job count. Off (zero) unless a machine has enough slots to spare
 * them: `defaultSlots` keeps one for unblocking work from 3 jobs, and an interactive reserve from 4.
 */
import type { Priority, Reservation } from './admission-types.ts';

export interface SlotPolicy {
  /** Slots only unblocking work may use. */
  readonly kept: number;
  /** Slots unattended and background work may not use (on top of the kept ones). */
  readonly interactive: number;
}

export const NO_SLOTS: SlotPolicy = { kept: 0, interactive: 0 };

/** The holds a machine gets when nobody set them: none below 3 jobs, so a small machine loses nothing. */
export function defaultSlots(maxJobs: number): SlotPolicy {
  return { kept: maxJobs >= 3 ? 1 : 0, interactive: maxJobs >= 4 ? 1 : 0 };
}

/** Why `slots` cannot apply to a reservation of `maxJobs`, or null. At least one slot stays for everyone. */
export function slotProblem(slots: SlotPolicy, maxJobs: number): string | null {
  if (!Number.isInteger(slots.kept) || !Number.isInteger(slots.interactive) || slots.kept < 0 || slots.interactive < 0)
    return 'Kept and interactive slots are whole numbers, zero or more.';
  if (slots.kept + slots.interactive >= maxJobs)
    return `At least one of the ${String(maxJobs)} slots must stay open to every job.`;
  return null;
}

/** How many slots a priority may NOT use. */
export function heldFrom(slots: SlotPolicy, priority: Priority): { readonly held: number; readonly by: HeldBy } {
  switch (priority) {
    case 'unblocking':
      return { held: 0, by: 'kept' };
    case 'interactive':
      return { held: slots.kept, by: 'kept' };
    case 'unattended':
    case 'background':
      return { held: slots.kept + slots.interactive, by: slots.interactive > 0 ? 'interactive' : 'kept' };
  }
}

export type HeldBy = 'kept' | 'interactive';

/** The part of `reservation` a job of `priority` may use: the whole of it, less the slots held from it. */
export function usableFor(reservation: Reservation, slots: SlotPolicy, priority: Priority): Reservation {
  const { held } = heldFrom(slots, priority);
  if (held === 0 || reservation.maxJobs <= 0) return reservation;
  const share = held / reservation.maxJobs;
  return {
    maxJobs: Math.max(0, reservation.maxJobs - held),
    memoryBytes: Math.floor(reservation.memoryBytes * (1 - share)),
    cores: reservation.cores * (1 - share),
  };
}

/** The holds clamped to a reservation (a schedule window with fewer jobs than the holds keeps one open slot). */
export function clampSlots(slots: SlotPolicy, maxJobs: number): SlotPolicy {
  const open = Math.max(0, maxJobs - 1);
  const kept = Math.min(slots.kept, open);
  return { kept, interactive: Math.min(slots.interactive, open - kept) };
}
