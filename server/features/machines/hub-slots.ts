/**
 * An AutoHUB agent's relay slots, as this app holds them (./hub-agents.ts). Each relayed lease is a tool-host session
 * of its own on the agent, which holds only so many at once (its `relaySlots`, the per-machine setting the hub offers;
 * 16 when the hub does not say). Before 2026-12-02 a lease past that was granted and then closed by the agent
 * (`too-many`), and the chat read "lease-closed" (buildbox, 12-02 03:00: 105 of them).
 *
 *  - A lease that will be relayed takes a slot here first; with none free it WAITS (bounded) and says so once
 *    ("waiting for a free slot on buildbox"), so the call queues instead of failing.
 *  - The hub's own `busy` refusal (other holders on the agent) and the agent's `too-many` close are waited on the
 *    same way, the lease asked again once a slot frees or a moment passes.
 *  - Past the wait it fails naming the real reason: "buildbox is busy: 16 commands open".
 *
 * A lease the hub closed for any other reason (a revoke, its kill switch) is never asked again here.
 */
import { APP_LINK_DEFAULT_RELAY_SLOTS } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { callEndedMessage } from './call-deadline.ts';
import { MachineCallEnded, MachineRefusal } from './refusal.ts';

/** The machine's relay slots are all taken (here, at the hub, or on the agent). */
export class HubBusy extends MachineRefusal {
  override readonly name = 'HubBusy';
  readonly open: number;
  readonly max: number;
  constructor(machineName: string, open: number, max: number, waitedMs = 0) {
    super('unavailable', busyMessage(machineName, open, max, waitedMs));
    this.open = open;
    this.max = max;
  }
}

/** The sentence a busy machine fails with: the real reason, not "lease-closed". */
export function busyMessage(machineName: string, open: number, max: number, waitedMs = 0): string {
  const waited = waitedMs >= 1_000 ? ` Waited ${String(Math.round(waitedMs / 1_000))} s for a free slot.` : '';
  return (
    `${machineName} is busy: ${String(open)} commands open (it takes ${String(max)} at once through AutoHUB).${waited} ` +
    'Try again shortly, or raise its relay slots in its machine settings.'
  );
}

/** The note a call shows while it waits for a slot. */
export const waitingNote = (machineName: string, open: number, max: number): string =>
  `waiting for a free slot on ${machineName} (${String(open)} of ${String(max)} in use)…`;

/** The relayed leases this app holds per machine. */
export class RelaySlots {
  readonly #held = new Map<string, Set<string>>();
  readonly #machineOf = new Map<string, string>();
  readonly #waiters = new Set<() => void>();

  open(machineId: string): number {
    return this.#held.get(machineId)?.size ?? 0;
  }

  /** Takes a slot for `leaseId` when one of `max` is free. */
  tryTake(machineId: string, leaseId: string, max: number): boolean {
    const held = this.#held.get(machineId) ?? new Set<string>();
    if (held.has(leaseId)) return true;
    if (held.size >= max) return false;
    held.add(leaseId);
    this.#held.set(machineId, held);
    this.#machineOf.set(leaseId, machineId);
    return true;
  }

  /** The lease ended (or was never granted): its slot is free again. */
  release(leaseId: string): void {
    const machineId = this.#machineOf.get(leaseId);
    if (machineId === undefined) return;
    this.#machineOf.delete(leaseId);
    this.#held.get(machineId)?.delete(leaseId);
    for (const wake of [...this.#waiters]) wake();
  }

  releaseAll(): void {
    for (const leaseId of [...this.#machineOf.keys()]) this.release(leaseId);
  }

  /** Resolves when a slot is released, after `ms`, or when `signal` aborts, whichever is first. */
  changed(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.#waiters.delete(done);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, ms));
      this.#waiters.add(done);
      signal?.addEventListener('abort', done, { once: true });
    });
  }
}

/** How long a call waits for a slot, and how often it asks the hub again while the hub or the agent says busy. */
export interface SlotWait {
  readonly waitMs: number;
  readonly retryMs: number;
}

/**
 * Runs `attempt` (one lease asked of the hub) holding a slot of `machineId` when `relayed` says it needs one: waits
 * for a free slot first, and again whenever `attempt` throws HubBusy, until `wait.waitMs` has passed. The slot stays
 * held after a success (released when the lease ends: `RelaySlots.release`); a failure releases it.
 */
export async function withRelaySlot<T>(input: {
  readonly slots: RelaySlots;
  readonly machineId: string;
  readonly machineName: string;
  readonly leaseId: string;
  readonly relayed: boolean;
  readonly max: number;
  readonly wait: SlotWait;
  readonly signal?: AbortSignal;
  readonly onWaiting?: (note: string) => void;
  readonly attempt: () => Promise<T>;
}): Promise<T> {
  const started = Date.now();
  const max = Math.max(1, input.max || APP_LINK_DEFAULT_RELAY_SLOTS);
  let noted = false;
  const note = (open: number, most: number): void => {
    if (noted) return;
    noted = true;
    input.onWaiting?.(waitingNote(input.machineName, open, most));
  };
  const pause = async (ms: number): Promise<void> => {
    await input.slots.changed(Math.min(ms, input.wait.waitMs - (Date.now() - started)), input.signal);
    if (input.signal?.aborted === true)
      throw new MachineCallEnded('cancelled_by_person', callEndedMessage('cancelled_by_person', input.machineName));
  };
  for (;;) {
    if (input.relayed && !input.slots.tryTake(input.machineId, input.leaseId, max)) {
      const open = input.slots.open(input.machineId);
      if (Date.now() - started >= input.wait.waitMs)
        throw new HubBusy(input.machineName, open, max, Date.now() - started);
      note(open, max);
      await pause(input.wait.waitMs);
      continue;
    }
    try {
      return await input.attempt();
    } catch (error) {
      input.slots.release(input.leaseId);
      if (!(error instanceof HubBusy)) throw error;
      if (Date.now() - started >= input.wait.waitMs)
        throw new HubBusy(input.machineName, error.open, error.max, Date.now() - started);
      note(error.open, error.max);
      await pause(input.wait.retryMs);
    }
  }
}
