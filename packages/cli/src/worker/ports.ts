/**
 * Port forwards into a sandbox session (protocol 1.3 `port.open`, A2c.4): the hub's way to a game server a page runs
 * in a worker's sandbox. Only a session placed in a SANDBOX gets one (a Direct session's port would be the person's
 * own machine: refused), and only to its own container, which the runner reaches through its bridge exec, so the
 * sandbox keeps network `none` (runner/src/preview/forward.ts). The worker announces the port frames only when it
 * drives a runner that opens forwards (./command.ts).
 */
import { realpath } from 'node:fs/promises';
import { sessionLimits, type SessionOpenMessage } from '../../../tool-host/src/protocol/worker.ts';
import type { PortOpenMessage } from '../../../tool-host/src/protocol/worker-frames.ts';
import type { PortConnection, PortEvents } from '../../../tool-host/src/wire/worker-ports.ts';
import type { WorkerSandboxes } from '../../../../runner/src/worker-mode/index.ts';

export function portHandler(
  sandboxes: WorkerSandboxes,
): (order: PortOpenMessage, open: SessionOpenMessage, events: PortEvents) => Promise<PortConnection> {
  return async (order, open, events) => {
    const openPort = sandboxes.openPort?.bind(sandboxes);
    if (openPort === undefined) throw new Error('this worker’s runner opens no port forwards');
    if (open.placement !== 'sandbox') throw new Error('a port forward reaches only a sandbox session');
    // The session's own container: the folder its host was made for, in the profile its limits chose.
    const limits = sessionLimits(open);
    const profile =
      limits === null || limits === 'invalid' ? undefined : (sandboxes.profileWithin(limits) ?? undefined);
    const sandboxId = await sandboxes.ensure(await realpath(open.root), open.s, profile);
    return openPort(sandboxId, order.port, events);
  };
}
