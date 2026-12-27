/**
 * Shell commands on an AutoHUB agent share ONE SSH lease per machine (2026-12-02; ./hub-agents.ts `ssh`).
 * Before, every command took a lease of its own at the hub, the hub a relay of the agent's 16 for it and a tunnel
 * through the agent: with several chats on buildbox at once the agent ran out of relays and the chats read
 * "lease-closed". Now, like the app's own SSH machines (./ssh/service.ts), a machine has one pooled lease while
 * anything uses it:
 *
 *  - taken at the first command (an app lease row of its own, so the kill switch and a revoke end it, and the hub's
 *    grant, asked as an SSH-only lease: the hub opens no relay for it), every later command a `lease.ssh` on it (the
 *    hub runs each as a channel on one SSH connection of its own), each still audited on its own command lease;
 *  - closed after IDLE_MS with nothing running, and taken afresh by the next command;
 *  - a lease that ENDED (the hub closed it: a revoke, its kill switch, the agent gone; or ended here) is dropped at
 *    once: what ran on it fails with the reason, and it is never asked again. Only a later command asks the hub for
 *    a new one, which the hub decides like any lease.
 *
 * Only on a hub that knows SSH-only leases and stopping one command (its offer carries `relaySlots`); an older hub
 * keeps a lease per command, where a Stop may close the lease its command runs on.
 */
import type { HubSshLease, SshInput, SshOutcome } from './hub-agents.ts';
import { MachineRefusal } from './refusal.ts';

/** A pooled lease with nothing running is closed after this long. */
export const SSH_POOL_IDLE_MS = 60_000;
/** How often a pooled lease beats while it is held (three missed beats and it reads as orphaned). */
export const SSH_POOL_BEAT_MS = 10_000;

/** One pooled lease as the pool holds it. */
export interface PooledSshLease {
  readonly leaseId: string;
  readonly lease: HubSshLease;
  /** Aborts when the lease ended (here or at the hub). */
  readonly signal: AbortSignal;
  /** Records the lease's end here (once). */
  finish(): Promise<void>;
  beat(): Promise<void>;
}

export interface HubSshPoolDeps {
  /** Takes one pooled lease on the machine (its app lease row and the hub's grant); `onWaiting` hears a queue. */
  open(machineId: string, onWaiting: (note: string) => void): Promise<PooledSshLease>;
  idleMs(): number;
}

interface Entry {
  readonly opened: Promise<PooledSshLease>;
  leaseId: string | null;
  users: number;
  dead: boolean;
  idle: ReturnType<typeof setTimeout> | undefined;
  beat: ReturnType<typeof setInterval> | undefined;
  readonly waiting: Set<(note: string) => void>;
}

export class HubSshPool {
  readonly #deps: HubSshPoolDeps;
  readonly #entries = new Map<string, Entry>();

  constructor(deps: HubSshPoolDeps) {
    this.#deps = deps;
  }

  /** The pooled lease of a machine now (null: none open). */
  leaseOf(machineId: string): string | null {
    const entry = this.#entries.get(machineId);
    return entry === undefined || entry.dead ? null : entry.leaseId;
  }

  /** One command on the machine's pooled lease (taken when there is none). */
  async run(machineId: string, input: SshInput & { readonly onWaiting?: (note: string) => void }): Promise<SshOutcome> {
    const entry = this.#entryFor(machineId);
    entry.users += 1;
    clearTimeout(entry.idle);
    entry.idle = undefined;
    const onWaiting = input.onWaiting;
    if (onWaiting !== undefined) entry.waiting.add(onWaiting);
    try {
      const pooled = await untilAborted(entry.opened, input.signal);
      if (onWaiting !== undefined) entry.waiting.delete(onWaiting);
      return await pooled.lease.run(input);
    } finally {
      if (onWaiting !== undefined) entry.waiting.delete(onWaiting);
      entry.users -= 1;
      if (entry.users === 0 && !entry.dead) {
        entry.idle = setTimeout(() => void this.#retire(machineId, entry), this.#deps.idleMs());
        entry.idle.unref();
      }
    }
  }

  /** The lease ended (the hub closed it, or it was closed here): dropped, never used again. */
  ended(leaseId: string): void {
    for (const [machineId, entry] of this.#entries) if (entry.leaseId === leaseId) void this.#retire(machineId, entry);
  }

  /** Every pooled lease closes (the link dropped, unlinking). */
  closeAll(): void {
    for (const [machineId, entry] of [...this.#entries]) void this.#retire(machineId, entry);
  }

  #entryFor(machineId: string): Entry {
    const known = this.#entries.get(machineId);
    if (known !== undefined && !known.dead) return known;
    const waiting = new Set<(note: string) => void>();
    const opened = this.#deps.open(machineId, (note) => {
      for (const listener of waiting) listener(note);
    });
    const entry: Entry = { opened, leaseId: null, users: 0, dead: false, idle: undefined, beat: undefined, waiting };
    this.#entries.set(machineId, entry);
    opened.then(
      (pooled) => {
        entry.leaseId = pooled.leaseId;
        if (entry.dead || pooled.signal.aborted) {
          void this.#retire(machineId, entry);
          return;
        }
        pooled.signal.addEventListener('abort', () => void this.#retire(machineId, entry), { once: true });
        entry.beat = setInterval(() => void pooled.beat().catch(() => undefined), SSH_POOL_BEAT_MS);
        entry.beat.unref();
      },
      () => {
        entry.dead = true;
        if (this.#entries.get(machineId) === entry) this.#entries.delete(machineId);
      },
    );
    return entry;
  }

  async #retire(machineId: string, entry: Entry): Promise<void> {
    if (this.#entries.get(machineId) === entry) this.#entries.delete(machineId);
    if (entry.dead) return;
    entry.dead = true;
    clearTimeout(entry.idle);
    clearInterval(entry.beat);
    const pooled = await entry.opened.catch(() => null);
    if (pooled === null) return;
    pooled.lease.close();
    await pooled.finish().catch(() => undefined);
  }
}

/** `promise`, or a rejection as soon as `signal` aborts (the opening goes on for the others waiting on it). */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.reject(new MachineRefusal('offline', 'The command was stopped.'));
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => {
      reject(new MachineRefusal('offline', 'The command was stopped.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
