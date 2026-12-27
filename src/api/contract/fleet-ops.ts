/**
 * The fleet board's operations view (ledger A3.25–A3.28; DESIGN.md § Resource reservations and the live fleet board):
 * notes on a machine, work waiting while a machine sits idle, priority inversion, orphaned work after a crash, and the
 * slots a machine holds back. Additive on `FleetData` and `FleetMachine` (src/api/contract/fleet.ts): a server that
 * predates them sends none, and the board shows nothing for them.
 */
import type { Id, IsoTimestamp } from './common.ts';
import type { FleetPriority, FleetWaitReason } from './fleet.ts';

/** Who wrote or edited a note; `ai` marks an agent's. */
export interface FleetNoteAuthor {
  readonly id: Id;
  readonly name: string;
  readonly ai: boolean;
}

/** One note on a machine: a quirk, a rule, what it can and cannot run, how to reach it. */
export interface FleetMachineNote {
  readonly id: Id;
  readonly machineId: Id;
  readonly body: string;
  readonly author: FleetNoteAuthor;
  readonly createdAt: IsoTimestamp;
  /** 1 until it is edited; each edit adds one and keeps the text before it. */
  readonly revision: number;
  readonly updatedAt: IsoTimestamp;
  readonly updatedBy: FleetNoteAuthor;
}

export interface FleetNoteRevision {
  readonly revision: number;
  readonly body: string;
  readonly editedBy: FleetNoteAuthor;
  readonly editedAt: IsoTimestamp;
}

/** GET /v1/fleet/machines/:machineId/notes/:noteId/history: every text the note has had, newest first. */
export interface FleetNoteHistory {
  readonly note: FleetMachineNote;
  readonly revisions: readonly FleetNoteRevision[];
}

/** POST /v1/fleet/machines/:machineId/notes. */
export interface AddFleetNoteRequest {
  readonly body: string;
}

/** PUT /v1/fleet/machines/:machineId/notes/:noteId: `revision` is the one the editor read (a later edit refuses). */
export interface EditFleetNoteRequest {
  readonly body: string;
  readonly revision: number;
}

/** The slots a machine holds back (A3.28): `kept` for unblocking work only, `interactive` from unattended and background work. */
export interface FleetSlots {
  readonly kept: number;
  readonly interactive: number;
  /** Set by hand (false: the defaults, which follow the reservation's job count). */
  readonly set: boolean;
}

/** PUT /v1/fleet/machines/:machineId/slots. Null goes back to the defaults. */
export interface SetFleetSlotsRequest {
  readonly slots: { readonly kept: number; readonly interactive: number } | null;
}

/** Why a waiting job cannot go to an idle machine (A3.26). */
export type FleetIdleBlocker =
  | { readonly kind: 'pinned'; readonly to: Id; readonly stated: string | null }
  | { readonly kind: 'not-opted-in' }
  | { readonly kind: 'gate'; readonly reason: FleetWaitReason }
  | { readonly kind: 'too-big' }
  | { readonly kind: 'none' };

/** Work waiting while machines that could run it sit idle, with the reasons per machine. */
export interface FleetIdleAlarm {
  readonly jobId: Id;
  readonly label: string;
  readonly priority: FleetPriority;
  readonly sessionId: Id | null;
  readonly since: IsoTimestamp;
  readonly waitingOn: Id | null;
  readonly reason: FleetWaitReason;
  readonly idle: readonly {
    readonly machineId: Id;
    readonly label: string;
    readonly blockers: readonly FleetIdleBlocker[];
  }[];
  /** When a pin with no stated reason may move to a fit machine; null when it never moves. */
  readonly spillsAt: IsoTimestamp | null;
}

/** An urgent job waiting behind a lower-priority job that holds the room it needs (A3.28). */
export interface FleetInversion {
  readonly machineId: Id;
  readonly waiting: { readonly id: Id; readonly label: string; readonly priority: FleetPriority };
  readonly holder: { readonly id: Id; readonly label: string; readonly priority: FleetPriority };
  readonly since: IsoTimestamp;
}

export type FleetOrphanOutcome = 'finishing' | 'finished' | 'stopping' | 'stopped' | 'stop-failed' | 'reattached';

/** A job whose owner died (A3.27), and what happened to it. */
export interface FleetOrphan {
  readonly jobId: Id;
  readonly machineId: Id;
  readonly label: string;
  /** `result`: it keeps running and keeps its output; `owner`: it served only its owner and is stopped. */
  readonly serves: 'result' | 'owner';
  readonly orphanedAt: IsoTimestamp;
  readonly outcome: FleetOrphanOutcome;
  readonly outcomeAt: IsoTimestamp;
  readonly graceEndsAt: IsoTimestamp | null;
  /** Where its output is stored, for whoever re-attaches. */
  readonly logRef: string | null;
}
