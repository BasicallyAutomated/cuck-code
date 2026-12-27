/**
 * The agent runtime's `PlacementPort` over the fleet (packages/agent-runtime/src/ports.ts; ledger A3.10), and the
 * `get_fleet_resources` source on the same object (packages/agent-runtime/src/tools/fleet). One per caller: the
 * session host builds it for the person the session runs as, so what the tool reports is what THEY may see.
 *
 * `place` answers as soon as the scheduler has tried (placed, or queued with its position); `status` reads the
 * ticket again; `release` frees a placed job or withdraws a queued one. An abort withdraws it too.
 */
import type {
  PlacementPort,
  PlacementRequest,
  PlacementState,
  PlacementTicket,
} from '../../../packages/agent-runtime/src/ports.ts';
import type {
  FleetResourcesAnswer,
  FleetResourcesSource,
} from '../../../packages/agent-runtime/src/tools/fleet/types.ts';
import type { AgentSession, Mode } from '../../../packages/agent-runtime/src/types.ts';
import type { JobOwner, Priority, WaitReason } from './admission.ts';
import { notesBriefing, type FleetNotes } from './notes.ts';
import type { FleetService } from './service.ts';
import type {
  FleetNoteAnswer,
  FleetNotesSink,
  FleetNoteWrite,
} from '../../../packages/agent-runtime/src/tools/fleet/types.ts';
import type { PlacementNeeds } from './capability.ts';
import type { FleetCore } from './core.ts';
import { fleetResources, maySee, type FleetCaller } from './resources.ts';

const PRIORITY: Readonly<Record<PlacementRequest['kind'], Priority>> = {
  job: 'interactive',
  subagent: 'unattended',
  test: 'background',
};

/**
 * A placement request plus what the task needs of the machine (A3.17), why it names its machine (A3.26), whether it
 * unblocks the build (A3.28) and who owns it (A3.27). Structurally a `PlacementRequest`, so the port takes it
 * unchanged; the contract lane may fold these into the request itself.
 */
export type CapabilityPlacementRequest = PlacementRequest & {
  readonly needs?: PlacementNeeds;
  /**
   * Why it must run on `machineId`: a stated pin never moves; `null` is a preference that spills after a wait;
   * absent (a caller that predates soft pins) keeps the machine (`LEGACY_PIN`).
   */
  readonly pinReason?: string | null;
  /** It fixes the build's own tooling or a gate: it goes ahead of everything, in the machine's kept slot. */
  readonly unblocking?: boolean;
  readonly owner?: JobOwner;
};

/** The reason a pin from a caller that states none is kept hard (it predates soft pins). */
export const LEGACY_PIN = 'named by a caller that gives no reason (kept on that machine)';

/** A ticket, plus the machine's notes once it is placed (A3.25: handed to the agent placing work there). */
export interface BriefedTicket extends PlacementTicket {
  /** The notes on the machine the job was placed on, as one block to read; absent when there are none. */
  readonly briefing?: string;
}

/** What the adapter needs of the fleet (the core, or a test's stand-in over a scheduler). */
export type PlacementTarget = Pick<
  FleetCore,
  'place' | 'release' | 'cancelPlacement' | 'settled' | 'placementQueue' | 'machines'
> & {
  /** A3.25: the machines' notes (a stand-in without them hands none to the placer). */
  readonly notes?: Pick<FleetNotes, 'list'>;
} & Partial<Pick<FleetService, 'addNote' | 'editNote'>>;

interface Ticket {
  readonly id: string;
  state: PlacementState;
  machineId: string | null;
  /** Mode ceiling the machine's tags force (`ask` on a production machine); null when none. */
  modeCeiling: Mode | null;
}

export class FleetPlacement implements PlacementPort, FleetResourcesSource, FleetNotesSink {
  readonly #fleet: PlacementTarget;
  readonly #caller: FleetCaller;
  readonly #newId: () => string;
  readonly #now: () => number;
  readonly #tickets = new Map<string, Ticket>();

  constructor(fleet: PlacementTarget, caller: FleetCaller, newId: () => string, now: () => number = Date.now) {
    this.#fleet = fleet;
    this.#caller = caller;
    this.#newId = newId;
    this.#now = now;
  }

  async place(request: CapabilityPlacementRequest, signal: AbortSignal): Promise<BriefedTicket> {
    const ticket: Ticket = {
      id: this.#newId(),
      state: { state: 'queued', position: 0 },
      machineId: null,
      modeCeiling: null,
    };
    this.#tickets.set(ticket.id, ticket);
    const placed = this.#fleet.place({
      id: ticket.id,
      label: request.label,
      request: { memoryBytes: request.resources.memoryBytes, cores: request.resources.cpus },
      priority: request.unblocking === true ? 'unblocking' : PRIORITY[request.kind],
      projectId: request.ledger.projectId,
      sessionId: 'sessionId' in request.ledger ? request.ledger.sessionId : null,
      containment: 'sandbox',
      machineId: request.machineId,
      // A caller that predates soft pins (the port's own `PlacementRequest` has no reason) named its machine because
      // the work runs there (a run's role): it stays a hard pin. A caller that knows says why, or `null` for a
      // preference that may spill (A3.26).
      pinReason: request.pinReason === undefined ? (request.machineId === null ? null : LEGACY_PIN) : request.pinReason,
      ...(request.owner === undefined ? {} : { owner: request.owner }),
      // A GPU is a need like any other (checked against what machines REPORTED); a task that needs one waits for one
      // with the reason, where the legacy `gpu` flag refused it at once.
      gpu: false,
      ...needsIn(request),
    });
    placed.then(
      (result) => {
        ticket.state = { state: 'placed', machineId: result.machineId };
        ticket.machineId = result.machineId;
        ticket.modeCeiling = result.modeCeiling;
      },
      (error: unknown) => {
        if (ticket.state.state === 'released') return;
        ticket.state = { state: 'refused', reason: error instanceof Error ? error.message : String(error) };
      },
    );
    signal.addEventListener('abort', () => void this.release(ticket.id), { once: true });
    await this.#fleet.settled();
    // Let the scheduler's resolution run before answering.
    await Promise.resolve();
    return this.read(ticket);
  }

  status(ticketId: string): Promise<BriefedTicket> {
    const ticket = this.#tickets.get(ticketId);
    if (ticket === undefined) return Promise.reject(new Error(`No placement ${ticketId}.`));
    return Promise.resolve(this.read(ticket));
  }

  release(ticketId: string): Promise<void> {
    const ticket = this.#tickets.get(ticketId);
    if (ticket === undefined) return Promise.resolve();
    if (ticket.machineId !== null) this.#fleet.release(ticket.machineId, ticket.id);
    else this.#fleet.cancelPlacement(ticket.id);
    ticket.state = { state: 'released' };
    return Promise.resolve();
  }

  /** The mode ceiling the machine's tags force on a placed job (A3.15), or null: the session host applies it. */
  modeCeiling(ticketId: string): Mode | null {
    return this.#tickets.get(ticketId)?.modeCeiling ?? null;
  }

  /** Why a queued ticket waits (the same structured reason the board words), or null when it is not waiting. */
  waitReason(ticketId: string): WaitReason | null {
    const entry = this.#fleet.placementQueue().find((queued) => queued.job.id === ticketId);
    return entry?.reason ?? null;
  }

  fleetResources(
    request: { readonly session: AgentSession; readonly machineId: string | null },
    _signal: AbortSignal,
  ): Promise<FleetResourcesAnswer> {
    return Promise.resolve(fleetResources(this.#fleet, this.#caller, request.machineId, this.#now()));
  }

  /** The notes on the machine a placed ticket runs on, as one block (A3.25), or null. */
  machineNotes(ticketId: string): string | null {
    const machineId = this.#tickets.get(ticketId)?.machineId ?? null;
    if (machineId === null) return null;
    const machine = this.#fleet.machines().find((candidate) => candidate.id === machineId);
    return notesBriefing(machine?.label ?? machineId, this.#fleet.notes?.list(machineId) ?? []);
  }

  /**
   * A3.25: an agent leaves (or edits) a note on a machine it may see. Always marked AI-written; a machine out of the
   * caller's reach answers `withheld`, as `get_fleet_resources` does.
   */
  async noteFleetMachine(write: FleetNoteWrite, _signal: AbortSignal): Promise<FleetNoteAnswer> {
    const machine = this.#fleet.machines().find((candidate) => candidate.id === write.machineId);
    if (machine === undefined || !maySee(machine, this.#caller))
      return { kind: 'withheld', message: 'You may not see that machine.' };
    if (this.#fleet.addNote === undefined || this.#fleet.editNote === undefined)
      return { kind: 'gap', message: 'This fleet keeps no notes.' };
    const author = {
      id: this.#caller.userId,
      name: `agent · ${write.session.title === '' ? write.session.id : write.session.title}`,
      ai: true,
    };
    try {
      const note =
        write.noteId === null
          ? await this.#fleet.addNote(write.machineId, write.body, author)
          : await this.#fleet.editNote(write.machineId, write.noteId, write.body, author, write.revision);
      return { kind: 'ok', note: { id: note.id, revision: note.revision, body: note.body } };
    } catch (error) {
      return { kind: 'refused', message: error instanceof Error ? error.message : String(error) };
    }
  }

  private read(ticket: Ticket): BriefedTicket {
    if (ticket.state.state === 'queued') {
      const position = this.#fleet.placementQueue().find((entry) => entry.job.id === ticket.id)?.position ?? 0;
      ticket.state = { state: 'queued', position };
    }
    const briefing = ticket.state.state === 'placed' ? this.machineNotes(ticket.id) : null;
    return { ticketId: ticket.id, status: ticket.state, ...(briefing === null ? {} : { briefing }) };
  }
}

/** The request's own needs, with its GPU flag folded in (nothing at all when it needs nothing). */
function needsIn(request: CapabilityPlacementRequest): { readonly needs?: PlacementNeeds } {
  if (!request.resources.gpu) return request.needs === undefined ? {} : { needs: request.needs };
  return { needs: { ...request.needs, gpu: request.needs?.gpu ?? {} } };
}
