/**
 * A call on a machine never hangs (apphost, 2026-11-25: a `run_on_machine` waited five minutes on a session whose
 * hello never came; neither Stop nor ending the lease freed it, only a restart did). `untilAnswered` waits for a
 * machine's answer unless, first:
 *
 *  - the person stops it (the turn's signal): `cancelled_by_person`;
 *  - its lease ends under it (the lease's own signal, aborted with its `LeaseEnd`): `lease_ended`;
 *  - the machine does not answer in time (a deadline, or no connection for `graceMs`): `machine_not_answering`;
 *  - a command prints nothing and has not ended by its quiet deadline (`quiet`): `still_running_no_output`.
 *
 * Each rejects with `MachineCallEnded` (./refusal.ts) carrying a sentence the model reads, and runs `onGiveUp` once,
 * so the caller ends what it opened (the session it waited on, the lease). What it gave up on is never awaited again.
 */
import type { LeaseEnd } from './leases.ts';
import { MachineCallEnded, type MachineCallEndReason } from './refusal.ts';

/** The bounds a proof shortens (production never changes them). */
export interface MachineCallSeams {
  /** How long a machine has to give its first answer: its session's hello. */
  answerTimeoutMs(): number;
  /** How long past a command's own timeout its result may take, and how long a call may go without a connection. */
  graceMs(): number;
  /** Calls are bounded (always; false, a proof's negative control: a call waits on its machine for as long as it takes). */
  bounded(): boolean;
}

const realSeams = (): MachineCallSeams => ({
  answerTimeoutMs: () => 30_000,
  graceMs: () => 30_000,
  bounded: () => true,
});

export const machineCallSeams: MachineCallSeams = realSeams();

export function resetMachineCallSeams(): void {
  Object.assign(machineCallSeams, realSeams());
}

const WHY_ENDED: Readonly<Record<LeaseEnd, string>> = {
  done: 'it was ended',
  killed: 'the kill switch ended it',
  revoked: 'it was revoked, or AutoHUB closed it',
  disconnected: 'the machine disconnected',
  error: 'it failed',
};

/** The sentence the model reads for each reason (`name`: the machine as people know it). */
export function callEndedMessage(
  reason: MachineCallEndReason,
  name: string,
  facts: { readonly leaseEnd?: LeaseEnd | null; readonly shellRoad?: boolean; readonly quietMs?: number } = {},
): string {
  switch (reason) {
    case 'cancelled_by_person':
      return `The person stopped this before ${name} answered: the command did not finish. Do not run it again unless they ask.`;
    case 'lease_ended':
      return `The lease on ${name} ended before the command finished (${WHY_ENDED[facts.leaseEnd ?? 'done']}): it may have run in part. Check before running it again.`;
    case 'machine_not_answering':
      return facts.shellRoad === true
        ? `${name}’s worker didn’t answer; retry, or send it as a shell command.`
        : `${name}’s worker didn’t answer; retry, or check that the machine is online.`;
    case 'still_running_no_output':
      return `The command on ${name} printed nothing and had not ended after ${String(Math.round((facts.quietMs ?? 0) / 1000))} s, so it was stopped. A job started in the background here ends with this command’s lease, so run a server or anything long through start_test_run (it keeps the job alive and reports its exit and output), or give each step a timeout of its own (timeout 10 …) and set timeoutMs.`;
  }
}

const LEASE_ENDS: readonly string[] = Object.keys(WHY_ENDED);
const leaseEndOf = (value: unknown): LeaseEnd | null =>
  typeof value === 'string' && LEASE_ENDS.includes(value) ? (value as LeaseEnd) : null;

export interface UntilAnswered {
  /** The machine as people know it (its name), for the sentence. */
  readonly machineName: string;
  /** The person's: the turn's Stop, a cancel. */
  readonly signal?: AbortSignal | undefined;
  /** The lease's own: aborted with its `LeaseEnd` when it ends (MachinesService `leaseSignal`). */
  readonly lease?: AbortSignal | undefined;
  /** The longest wait for the answer (null: none beyond the others). */
  readonly deadlineMs: number | null;
  /** Whether the machine is connected now; a call without a connection for `graceMs` is not answered. */
  readonly connected?: () => boolean;
  /**
   * A command's quiet deadline: when nothing has come for `ms` (`lastOutputAt`, the start when none has) and it has
   * not ended, it is not waited for (`still_running_no_output`). Absent: none.
   */
  readonly quiet?: { readonly ms: number; readonly lastOutputAt: () => number };
  /** Whether a shell road reaches the machine (said in `machine_not_answering`). */
  readonly shellRoad?: boolean;
  /** Runs once when the wait gives up (end the session or the lease it waited on). */
  readonly onGiveUp?: (reason: MachineCallEndReason) => void;
}

/** `work`'s answer, unless the person, the lease or the clock ends the wait first (see the file's comment). */
export function untilAnswered<T>(work: Promise<T>, options: UntilAnswered): Promise<T> {
  if (!machineCallSeams.bounded()) return work;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let watch: ReturnType<typeof setInterval> | undefined;
    const cleanup = (): void => {
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      if (watch !== undefined) clearInterval(watch);
      options.signal?.removeEventListener('abort', onCancel);
      options.lease?.removeEventListener('abort', onLeaseEnd);
    };
    const giveUp = (reason: MachineCallEndReason, leaseEnd?: LeaseEnd | null): void => {
      if (settled) return;
      cleanup();
      // What it gave up on may still settle: nobody waits for it now.
      work.catch(() => undefined);
      try {
        options.onGiveUp?.(reason);
      } finally {
        reject(
          new MachineCallEnded(
            reason,
            callEndedMessage(reason, options.machineName, {
              leaseEnd: leaseEnd ?? null,
              ...(options.shellRoad === undefined ? {} : { shellRoad: options.shellRoad }),
              ...(options.quiet === undefined ? {} : { quietMs: options.quiet.ms }),
            }),
          ),
        );
      }
    };
    const onCancel = (): void => {
      giveUp('cancelled_by_person');
    };
    const onLeaseEnd = (): void => {
      giveUp('lease_ended', leaseEndOf(options.lease?.reason));
    };
    if (options.signal?.aborted === true) {
      onCancel();
      return;
    }
    if (options.lease?.aborted === true) {
      onLeaseEnd();
      return;
    }
    options.signal?.addEventListener('abort', onCancel, { once: true });
    options.lease?.addEventListener('abort', onLeaseEnd, { once: true });
    if (options.deadlineMs !== null)
      timers.push(
        setTimeout(() => {
          giveUp('machine_not_answering');
        }, options.deadlineMs),
      );
    const quiet = options.quiet;
    if (quiet !== undefined) {
      const check = (): void => {
        const idle = Date.now() - quiet.lastOutputAt();
        if (idle >= quiet.ms) giveUp('still_running_no_output');
        else timers.push(setTimeout(check, quiet.ms - idle));
      };
      timers.push(setTimeout(check, quiet.ms));
    }
    const connected = options.connected;
    if (connected !== undefined) {
      const grace = machineCallSeams.graceMs();
      let downSince: number | null = null;
      watch = setInterval(
        () => {
          if (connected()) downSince = null;
          else if (downSince === null) downSince = Date.now();
          else if (Date.now() - downSince >= grace) giveUp('machine_not_answering');
        },
        Math.max(10, Math.min(500, Math.floor(grace / 4))),
      );
    }
    work.then(
      (value) => {
        if (settled) return;
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        cleanup();
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
