/**
 * Where a run's roles count (DESIGN.md § Resource reservations): each role holds its request on its machine through
 * the fleet's own placement (../fleet/placement.ts, the agent runtime's `PlacementPort`), so a run waits in the same
 * visible queue as any job and never pushes a machine past its reservation. A role on a machine the fleet does not
 * know (a worker not on the board) is counted by its lease only, and the run's events say so.
 *
 * Roles are placed as `job`s (interactive): the pressure ladder never freezes one halfway through a run.
 */
import type { PlacementPort } from '../../../packages/agent-runtime/src/ports.ts';
import { addEvent, type RoleRecord, type RunRecord } from './record.ts';
import type { RunPlacementPort } from './orchestrator.ts';
import { DEFAULT_ROLE_RESOURCES, RoleRefusal, type RoleResources } from './types.ts';

const WAIT_POLL_MS = 500;

export function fleetRunPlacement(options: {
  readonly placement: PlacementPort;
  /** Whether the fleet board has this machine. */
  readonly knows: (machineId: string) => boolean;
  /** The server host's id on the board. */
  readonly hubMachineId: string;
  readonly now: () => number;
  readonly resources?: RoleResources;
}): RunPlacementPort {
  const resources = options.resources ?? DEFAULT_ROLE_RESOURCES;
  return {
    async hold(run: RunRecord, role: RoleRecord, signal: AbortSignal): Promise<string | null> {
      const machineId = role.spec.machineId ?? options.hubMachineId;
      if (!options.knows(machineId)) {
        addEvent(run, options.now(), 'placed', role.spec.name, 'Not on the fleet board: counted by its lease only.');
        return null;
      }
      let ticket = await options.placement.place(
        {
          kind: 'job',
          ledger:
            run.sessionId === null
              ? { kind: 'project', projectId: run.projectId }
              : { kind: 'session', projectId: run.projectId, sessionId: run.sessionId },
          resources: { memoryBytes: resources.memoryBytes, cpus: resources.cpus, gpu: false },
          machineId,
          label: `run · ${run.request.name} · ${role.spec.name}`,
        },
        signal,
      );
      while (ticket.status.state === 'queued' && !signal.aborted) {
        role.reason = `Waiting for room (position ${String(ticket.status.position)}).`;
        await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
        ticket = await options.placement.status(ticket.ticketId);
      }
      role.reason = null;
      if (ticket.status.state === 'placed') return ticket.ticketId;
      await options.placement.release(ticket.ticketId);
      if (signal.aborted) return null;
      throw new RoleRefusal(
        'unavailable',
        ticket.status.state === 'refused' ? ticket.status.reason : 'The fleet could not place it.',
      );
    },
    release: (ticketId) => options.placement.release(ticketId),
  };
}
