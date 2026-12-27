/**
 * The cross-machine check (hub-linked workers, W3: a second machine acting on what a first machine said). Every
 * machine is untrusted input to the session: what `run_on_machine` answers is the WORKER's words. When a session has
 * already taken output from machine A and is about to act on machine B, the action may be following instructions A
 * planted, so the automatic reviewer (auto mode's, ./reviewer.ts) is asked about it even where the session's mode
 * alone would run it unasked (Bypass, an allow rule), and anything but its `allow` refuses: a timeout, a failure, an
 * escalation or no reviewer at all (default deny; the person is not asked, so no prompt is added). Where a person or
 * the reviewer decides anyway (Ask, Auto-edit's prompt, Auto), it only tells them: the line is added to the session's
 * recent actions they see.
 *
 * In memory, per root session (a subagent's calls count as its parent session's), bounded: a restart forgets which
 * machines a session read, and the check then starts over (the session's own gate still applies).
 */
import type { Refusal } from '../gate.ts';

/** The most sessions remembered (the oldest is forgotten first). */
export const CROSS_MACHINE_MAX_SESSIONS = 2_000;
/** The most machines remembered per session. */
export const CROSS_MACHINE_MAX_PER_SESSION = 64;

const seen = new Map<string, Set<string>>();

/** What the proof's mutant switches off (./cross-machine.test.ts via tests/unit/machines/cross-machine.test.ts). */
export const crossMachineSeams = { enabled: (): boolean => true };

/** Remembers that output from `machineId` reached session `sessionKey`. */
export function noteMachineOutput(sessionKey: string, machineId: string): void {
  let machines = seen.get(sessionKey);
  if (machines === undefined) {
    if (seen.size >= CROSS_MACHINE_MAX_SESSIONS) {
      const oldest = seen.keys().next();
      if (oldest.done !== true) seen.delete(oldest.value);
    }
    machines = new Set();
    seen.set(sessionKey, machines);
  }
  if (machines.size < CROSS_MACHINE_MAX_PER_SESSION) machines.add(machineId);
}

/** The machines OTHER than `machineId` whose output session `sessionKey` has taken (empty: no check needed). */
export function otherMachinesSeen(sessionKey: string, machineId: string): readonly string[] {
  if (!crossMachineSeams.enabled()) return [];
  return [...(seen.get(sessionKey) ?? [])].filter((other) => other !== machineId);
}

/** Forgets every session (tests). */
export function forgetMachineOutputs(): void {
  seen.clear();
}

/** The line the reviewer (and a person deciding) sees about it, in the session's recent actions. */
export function crossMachineLine(others: readonly string[], machineId: string): string {
  return `output from machine ${others.slice(0, 5).join(', ')} came into this session before this action on machine ${machineId}`;
}

/** The refusal when the reviewer did not allow a cross-machine action. */
export const crossMachineRefusal = (reason: string): Refusal => ({
  ruleId: 'machines.crossMachine',
  rule: `An action on a second machine after another machine's output needs the automatic check's allow (${reason.slice(0, 200)}).`,
  needs: 'approval',
});
