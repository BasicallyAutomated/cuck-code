/**
 * The runtime's `PlacementPort` over the hub's admission queue (A1.10; CC4's `server/features/fleet/admission.ts`).
 * A test job asks for its share of a machine and waits in that machine's queue like a sandbox does; the board shows
 * it. A3.10's multi-machine scheduler replaces this with its own implementation of the same port.
 */
import { randomUUID } from 'node:crypto';
import type {
  PlacementPort,
  PlacementRequest,
  PlacementState,
  PlacementTicket,
} from '../../../packages/agent-runtime/src/ports.ts';
import type { JobSpec, QueuedJob, RunningJob } from '../fleet/admission.ts';

/** The slice of the fleet this needs (`FleetService` has it, and so does a test's single `Admission`). */
export interface AdmissionLike {
  admit(machineId: string, job: JobSpec): Promise<RunningJob>;
  release(machineId: string, jobId: string): void;
  cancel(machineId: string, jobId: string): void;
  queued(machineId: string): readonly QueuedJob[];
}

export interface AdmissionPlacement extends PlacementPort {
  /** Resolves once the ticket is placed (or refused); the test-run service waits on it. */
  placed(ticketId: string): Promise<PlacementTicket>;
}

export function admissionPlacement(fleet: AdmissionLike, hubMachineId: string): AdmissionPlacement {
  const tickets = new Map<string, { machineId: string; state: PlacementState; settled: Promise<PlacementTicket> }>();
  const ticket = (ticketId: string): PlacementTicket => {
    const found = tickets.get(ticketId);
    if (found === undefined) return { ticketId, status: { state: 'refused', reason: 'no such ticket' } };
    if (found.state.state !== 'queued') return { ticketId, status: found.state };
    const position = fleet.queued(found.machineId).find((job) => job.id === ticketId)?.position ?? 1;
    return { ticketId, status: { state: 'queued', position } };
  };
  return {
    place(request: PlacementRequest): Promise<PlacementTicket> {
      const ticketId = `place-${randomUUID()}`;
      const machineId = request.machineId ?? hubMachineId;
      const entry = {
        machineId,
        state: { state: 'queued', position: 1 } as PlacementState,
        settled: Promise.resolve(ticket(ticketId)),
      };
      tickets.set(ticketId, entry);
      entry.settled = fleet
        .admit(machineId, {
          id: ticketId,
          label: request.label,
          request: { memoryBytes: request.resources.memoryBytes, cores: request.resources.cpus },
          priority: request.kind === 'test' ? 'background' : 'unattended',
          projectId: request.ledger.projectId,
        })
        .then(
          () => {
            entry.state = { state: 'placed', machineId };
            return ticket(ticketId);
          },
          (error: unknown) => {
            entry.state = { state: 'refused', reason: error instanceof Error ? error.message : 'refused' };
            return ticket(ticketId);
          },
        );
      return Promise.resolve(ticket(ticketId));
    },
    status: (ticketId) => Promise.resolve(ticket(ticketId)),
    placed: (ticketId) => tickets.get(ticketId)?.settled ?? Promise.resolve(ticket(ticketId)),
    release(ticketId) {
      const found = tickets.get(ticketId);
      if (found === undefined) return Promise.resolve();
      if (found.state.state === 'placed') fleet.release(found.machineId, ticketId);
      else if (found.state.state === 'queued') fleet.cancel(found.machineId, ticketId);
      found.state = { state: 'released' };
      return Promise.resolve();
    },
  };
}
