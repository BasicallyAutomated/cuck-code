/**
 * The checks a turn ran (HW.14): what `finish_task` may count as "checked from a second machine". A check is a
 * successful tool step (its answer reports no failure: exit 0, not stopped) whose command looks like a reachability
 * or service check, run on this host (`run_command`, machine null) or on a machine (the tool's `machineOf`).
 */
import { isFailureValue } from '../compaction/mask.ts';
import type { Step } from '../types.ts';
import type { MachineProbe } from './index.ts';

/** A command that checks something over the network (not an `ls` that happened to run on the other machine). */
export const PROBE_COMMAND =
  /(^|[\s;&|(])(curl|wget|nc|ncat|ping|telnet|ssh|http|httpie|Invoke-WebRequest|iwr|Test-NetConnection)\b|\/dev\/(tcp|udp)\//i;

/** The local shell tool: its commands run on this host. */
const LOCAL_SHELL = 'run_command';

const commandOf = (input: unknown): string | null => {
  if (typeof input !== 'object' || input === null) return null;
  const command = (input as Readonly<Record<string, unknown>>)['command'];
  return typeof command === 'string' ? command : null;
};

/** The turn's successful checks, oldest first. `machineOf`: the machine a tool's call acts on, or undefined. */
export function probesOf(
  steps: readonly Step[],
  machineOf: (tool: string, input: unknown) => string | null | undefined,
): readonly MachineProbe[] {
  const probes: MachineProbe[] = [];
  for (const step of steps) {
    if (step.kind !== 'tool' || !step.outcome.ok || isFailureValue(step.outcome.value)) continue;
    const command = commandOf(step.call.input);
    if (command === null || !PROBE_COMMAND.test(command)) continue;
    if (step.call.name === LOCAL_SHELL) {
      probes.push({ machine: null, command });
      continue;
    }
    const machine = machineOf(step.call.name, step.call.input);
    if (typeof machine === 'string' && machine !== '') probes.push({ machine, command });
  }
  return probes;
}
