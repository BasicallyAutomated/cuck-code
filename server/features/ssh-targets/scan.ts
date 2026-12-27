/**
 * Reading a device's host keys before it is added (A6.1): `ssh-keyscan` through a worker the person holds Direct on,
 * on a short lease of its own, so the person confirms a fingerprint and the target pins exactly that key. Nothing is
 * trusted on first use: an unconfirmed key is never pinned.
 */
import { randomUUID } from 'node:crypto';
import { keyscanCommand, parseKeyscan, type PinnedHostKey } from '../../../packages/cli/src/worker/ssh.ts';
import type { CmdRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { LeasedHost } from '../machines/leases.ts';
import { MachineRefusal, type Actor, type MachinesService } from '../machines/service.ts';
import { SshRefusal } from './targets.ts';

/** Reads a device's host keys through a worker the person holds Direct on, for them to confirm and pin. */
export async function scanHostKeys(
  machines: MachinesService,
  actor: Actor,
  request: { readonly machineId: string; readonly root: string; readonly host: string; readonly port: number },
): Promise<readonly PinnedHostKey[]> {
  let command: string;
  try {
    command = keyscanCommand(request.host, request.port);
  } catch {
    throw new SshRefusal('invalid', 'That is not a host and port.');
  }
  let host: LeasedHost;
  try {
    host = await machines.startLease(actor, {
      machineId: request.machineId,
      level: 'direct',
      purpose: `ssh host-key scan ${request.host}`.slice(0, 200),
      root: request.root,
      mode: 'ask',
      onPermission: (asked) => Promise.resolve(asked.tool === 'cmd.run' ? 'allow_once' : 'deny'),
    });
  } catch (error) {
    if (error instanceof MachineRefusal) throw new SshRefusal('level', `The worker: ${error.message}`);
    throw error;
  }
  try {
    const result = await host.call({ id: randomUUID(), tool: 'cmd.run', input: { command, timeoutMs: 20_000 } });
    return result.ok ? parseKeyscan((result.output as CmdRunOutput).stdout) : [];
  } finally {
    await machines.endLease(host.lease.id, actor, 'done');
  }
}
