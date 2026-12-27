/**
 * The LAN road's connection (L.20, ./hub-agents.ts `lease`): which of an agent's connections a `lan-tool-host`
 * lease's session opens on.
 *
 * The app names a FRESH pairing code in every such lease, and the hub hands it to the agent (0x90, `pairing: true`).
 * The agent's built-in worker pairs afresh with every code it is given (phub-code-worker `prepare`: "a code always
 * pairs afresh"): it drops the connection it had and dials again. So a connection that was up when the lease was
 * asked for is about to go: a session opened on it sends its `session.open` and hello down a socket that closes,
 * and the hello never comes back (apphost, 2026-11-25: the turn hung for five minutes, ended only by a restart).
 *
 * So the session waits for the connection the code brings: the gateway paired the machine after the lease was asked
 * for, and a socket attached after that pairing is connected. An agent that leaves the code unused (one that skips a
 * code for the gateway it is already on) is taken on the connection it has once `graceMs` passed with no pairing.
 */
import type { MachinesService } from './service.ts';

export interface LanRoadSnapshot {
  readonly pairings: number;
}

/** What to compare against: taken BEFORE the hub is asked (its code may pair the agent before the grant arrives). */
export function lanRoadSnapshot(machines: MachinesService, machineId: string): LanRoadSnapshot {
  return { pairings: machines.pairingState(machineId).pairings };
}

/**
 * Waits until the machine is connected on the connection its lease's code brings (see the file's comment), or on the
 * one it has when the code went unused; false when neither came within `timeoutMs`, or `signal` aborted.
 */
export async function lanConnection(
  machines: MachinesService,
  machineId: string,
  before: LanRoadSnapshot,
  options: { readonly timeoutMs: number; readonly graceMs: number; readonly signal?: AbortSignal | undefined },
): Promise<boolean> {
  const started = Date.now();
  for (;;) {
    if (options.signal?.aborted === true) return false;
    const now = machines.pairingState(machineId);
    // The agent paired again (with this lease's code): only a socket attached after that pairing will answer.
    if (now.pairings > before.pairings) {
      if (now.connectedSincePairing) return true;
    } else if (Date.now() - started >= options.graceMs && machines.linkOf(machineId)?.connected === true) {
      // No pairing within the grace and it is up: an agent that kept (or made) its connection without the code.
      return true;
    }
    if (Date.now() - started > options.timeoutMs) return false;
    await new Promise((done) => setTimeout(done, 20));
  }
}
