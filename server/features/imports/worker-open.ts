/**
 * The default way the import opens a worker's folder (./worker-source.ts): a short Direct lease on the machine,
 * rooted at the folder, in Plan mode (the lease can read and nothing else), through the machines service. The lease is
 * the person's own: the same level rule as any session (`startLease` refuses below Direct), audited like any lease.
 */
import type { ToolName, ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { AppServices } from '../../core/module.ts';
import { machinesOf } from '../machines/module.ts';
import { MachineRefusal } from '../machines/service.ts';
import { ImportRefusal } from './refusal.ts';
import type { OpenWorkerFolder, WorkerFolder } from './worker-source.ts';

/** What a refused or failed lease means to the person who asked for the import. */
export function leaseRefusal(error: unknown): ImportRefusal {
  if (error instanceof MachineRefusal) {
    if (error.code === 'offline') return new ImportRefusal('source_unavailable', 'That machine is not connected.');
    return new ImportRefusal('source_refused', error.message);
  }
  // The worker refused to open the folder (a root its configuration does not allow, or one that is not there).
  return new ImportRefusal('source_refused', 'That machine would not open that folder.');
}

/** The opener over the machines service of `services` (the machines module must be loaded). */
export function machinesOpener(services: AppServices): OpenWorkerFolder {
  return async (userId, machineId, root): Promise<WorkerFolder> => {
    const machines = machinesOf(services);
    if (machines === undefined) throw new ImportRefusal('source_refused', 'Importing from a machine is off here.');
    // The person's own lease (accounts phase 5: at their level there, from their rows).
    const actor = await machines.personOf(userId);
    let host: Awaited<ReturnType<typeof machines.startLease>>;
    try {
      host = await machines.startLease(actor, {
        machineId,
        level: 'direct',
        purpose: 'import',
        root,
        mode: 'plan',
        onPermission: () => Promise.resolve('deny'),
      });
    } catch (error) {
      throw leaseRefusal(error);
    }
    let counter = 0;
    return {
      maxReadBytes: host.hello.limits.maxReadBytes,
      call: async <T extends ToolName>(tool: T, input: unknown, signal: AbortSignal): Promise<ToolResult<T>> => {
        counter += 1;
        return await host.call({ id: `import-${String(counter)}`, tool, input }, { signal });
      },
      close: () => machines.endLease(host.lease.id, actor).catch(() => undefined),
    };
  };
}
