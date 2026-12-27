/**
 * The machines service (A3.1–A3.3): paired workers and their live connections, the owner's opt-in, rules, leases,
 * the kill switch and revocation. One `WorkerLink` per machine (packages/tool-host/src/wire/worker-hub.ts) outlives
 * its sockets, so a worker that reconnects keeps its sessions and their running calls.
 *
 * Who may do what: the owner (the person who paired it) or a server admin changes the opt-in and the rules and may
 * revoke it; a lease needs the level (./rules.ts) and a connected worker; anyone may end their own lease, the owner
 * and a server admin any lease on the machine. Every change lands in `machine_events`.
 *
 * Local mode (L.8: no organisations' rules): a machine belongs to the app and its own ceiling decides (`localLevel`,
 * ./rules.ts), sandbox by default. There are no rules to add, and `orgsOf` is never asked. Accounts phase 5: that level
 * is this app's admins'; anyone else holds only the machines assigned to them (./assignments.ts, `levelOf`), and the
 * machine the app runs on at Sandbox at most (docs/architecture/machine-assignments.md).
 */
import { randomUUID } from 'node:crypto';
import type {
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
} from '../../../packages/tool-host/src/protocol/permissions.ts';
import {
  FRAMES_ADDED_IN_1_3,
  FRAMES_ADDED_IN_1_5,
  type PeerProtocol,
} from '../../../packages/tool-host/src/protocol/negotiate.ts';
import { WorkerLink, type WorkerSession } from '../../../packages/tool-host/src/wire/worker-hub.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import type { SessionCloseReason, WorkerJobLimits } from '../../../packages/tool-host/src/protocol/worker.ts';
import type { WorkerSelfReport } from '../../../packages/tool-host/src/wire/worker-auth.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import {
  BUILT_IN_DENY,
  CommandPolicy,
  DEFAULT_DENY_PATTERNS,
  denyRules,
} from '../../../packages/tool-host/src/policy/commands.ts';
import {
  auditedHost,
  auditedToolHost,
  closeLease,
  insertLease,
  leaseLimits,
  type LeaseEnd,
  type LeasedHost,
} from './leases.ts';
import { SshMachineRefusal, type SshMachines } from './ssh/service.ts';
import { PERSON_LEVEL_EVENT } from './hub-levels.ts';
import {
  getMachine,
  listMachineRows,
  logEvent,
  reportColumns,
  toMachine,
  openLeases,
  type LeaseRecord,
  type MachineCommandRules,
  type MachineRecord,
  type MachinesDb,
} from './repo.ts';
import { atLeast, localLevel, rank, type EffectiveLevel, type MachineLevel, type Resolution } from './rules.ts';
import type { Kysely } from 'kysely';
import { isServerAdmin, LOCAL_USER_ID, type Principal } from '../../core/auth/principal.ts';
import { isServerAdminId } from '../../core/auth/person.ts';
import type { CoreTables } from '../../core/db/database.ts';
import {
  assignByHand,
  assignedMachines,
  assignmentSeams,
  dropStockyardHolds,
  holdersOf,
  keepStockyardHolder,
  machinesAssignedTo,
  personExists,
  stockyardBy,
  unassign,
  type AssignmentOrigin,
  type MachineAssignment,
} from './assignments.ts';
import { MachineCallEnded, MachineRefusal } from './refusal.ts';
import { callEndedMessage, machineCallSeams, untilAnswered } from './call-deadline.ts';

export { MachineCallEnded, MachineRefusal, type MachineCallEndReason } from './refusal.ts';

/** What the tool-host client says when the far end closes before its hello (packages/tool-host/src/wire/client.ts). */
export const TOOL_HOST_CLOSED = 'the tool host closed the connection';

/**
 * Why an AutoHUB agent closed a tool lease before its tool host said hello (said to people and models). A tool road is
 * offered only to an agent with the worker (0.1.70+: the plugin's offer, AutoHUB's opt-in), so this is its worker
 * refusing the session, nearly always for its folder (2026-11-28: `/tmp` and a folder not yet made were read as "no
 * worker" and switched the machine's tool calls off until it reconnected, sending every later call onto the shell).
 */
export const NO_TOOL_HOST_REASON =
  'the agent’s worker refused a session in that folder: it opens them only inside its own working folder (on Linux /var/lib/<agent>/code-worker/work) or a folder its owner allowed, and the folder must exist';

/**
 * An AutoHUB agent took a tool lease and closed it before its tool host said hello: its worker refused the session
 * (`NO_TOOL_HOST_REASON`). It is said, never remembered: the next call, in another folder, may well be taken.
 * `run_on_machine` falls back to a shell at Full, which runs in any folder.
 */
export class NoToolHostRefusal extends MachineRefusal {
  constructor() {
    super(
      'unavailable',
      `The machine took no tool call there: ${NO_TOOL_HOST_REASON}. Give a folder there, or run the command as a shell (run_on_machine with shell: true, or the panel’s shell).`,
    );
  }
}

export interface Actor {
  readonly userId: string;
  /** One of this app's admins (from their principal, ../../core/auth/principal.ts › isServerAdmin, or their rows). */
  readonly serverAdmin: boolean;
}

/**
 * Whether `person` is one of this app's admins to the machines (accounts phase 5): every machine is theirs. The first
 * person always is (as ../../core/auth/principal.ts › isServerAdmin says), whatever a hand-built actor carries.
 */
export const isMachinesAdmin = (person: Actor): boolean => person.serverAdmin || person.userId === LOCAL_USER_ID;

/** The person a request (or a job holding their principal) is to the machines: their id, and whether they are an admin. */
export const actorFor = (principal: Principal): Actor => ({
  userId: principal.userId,
  serverAdmin: isServerAdmin(principal),
});

const NOTHING_ASSIGNED: ReadonlyMap<string, AssignmentOrigin> = new Map();

/** Why someone who is not an admin holds a machine assigned to them (the level's reason). */
const HELD_BECAUSE: Readonly<Record<AssignmentOrigin, Resolution['reason']>> = {
  manual: 'assigned',
  stockyard: 'stockyard',
};

export interface StartLease {
  readonly machineId: string;
  readonly level: MachineLevel;
  readonly purpose: string;
  /** The project folder on the worker (the worker refuses one its configuration does not allow). */
  readonly root: string;
  readonly mode: PermissionMode;
  readonly sessionId?: string;
  /** What its jobs may use (A3.9): sent to the worker at Sandbox and Direct; Full is monitor-only. */
  readonly request?: WorkerJobLimits;
  readonly onPermission?: (request: PermissionRequest) => Promise<PermissionDecision>;
  /** The person's (a turn's Stop): opening the lease gives up at once when it aborts (./call-deadline.ts). */
  readonly signal?: AbortSignal;
  /** Hears that the lease waits for a free slot on the machine (an AutoHUB agent's relay slots; said once). */
  readonly onWaiting?: (note: string) => void;
}

interface Live {
  readonly lease: LeasedHost;
  /** Ends what the lease holds open: its worker session, or an SSH machine's host (./ssh/). */
  end(reason: LeaseEnd): void;
  /** A worker session's lease (null: an SSH machine's, which has no link). */
  readonly session: WorkerSession | null;
}

/** An SSH machine's refusal as the machines service's (the panel answers both the same way). */
function sshRefusal(error: unknown): never {
  if (error instanceof SshMachineRefusal) {
    const code: MachineRefusal['code'] =
      error.code === 'not_found' ? 'not_found' : error.code === 'validation' ? 'unsupported' : 'offline';
    throw new MachineRefusal(code, error.message);
  }
  throw error;
}

/** A lease AutoHUB granted on one of its agents (L.20, ./hub-agents.ts): its level, the link its session runs on. */
export interface HubLease {
  /** What the hub granted: the level asked, or lower. */
  readonly level: MachineLevel;
  readonly link: WorkerLink;
  /** The road the hub granted: its relay, or the agent's own connection to this app's gateway. */
  readonly road: 'relay' | 'lan-tool-host';
  /** Tells the hub the lease ended. */
  done(reason: 'done' | 'cancelled' | 'failed'): void;
}

/** The AutoHUB agents among the machines (L.20; local mode with the app linked). */
export interface HubMachinesPort {
  /**
   * The hub's offer on a machine, when it is an agent's. `own`: this app's own machine (not capped by the offer);
   * `merged`: the agent is a machine paired here (its own pairing stays).
   */
  capOf(machineId: string):
    | {
        readonly maxLevel: EffectiveLevel;
        readonly own: boolean;
        readonly merged: boolean;
        readonly online: boolean;
      }
    | undefined;
  /** Asks the hub (it decides at every lease) and answers the road the lease's session runs on. */
  lease(input: {
    readonly leaseId: string;
    readonly machineId: string;
    readonly level: MachineLevel;
    readonly sessionId: string | null;
    /** The person's: the wait for the grant and the road gives up when it aborts. */
    readonly signal?: AbortSignal;
    /** Hears that the lease waits for a free relay slot on the machine (said once). */
    readonly onWaiting?: (note: string) => void;
  }): Promise<HubLease>;
  /** The road an open agent lease runs on (undefined: not an agent lease, or ended). */
  roadOf(leaseId: string): 'relay' | 'lan-tool-host' | undefined;
}

/** How a lease is reached: a machine's own connection, the hub's relay, or an agent that dialled in on the LAN. */
export type LeaseRoadOf = 'worker' | 'relay' | 'lan-tool-host';

/** What a worker's report says it speaks; only frames the protocol names are kept. */
function peerOf(report: { readonly protocol: string; readonly frames?: unknown }): PeerProtocol {
  const frames = Array.isArray(report.frames)
    ? [...FRAMES_ADDED_IN_1_3, ...FRAMES_ADDED_IN_1_5].filter((frame) => (report.frames as unknown[]).includes(frame))
    : [];
  return { protocol: report.protocol, frames };
}

export class MachinesService {
  readonly #db: MachinesDb;
  readonly #now: () => Date;
  readonly #links = new Map<string, WorkerLink>();
  readonly #live = new Map<string, Live>();
  readonly #onError: (error: unknown, leaseId: string) => void;
  readonly #tagsOf: (machineId: string) => readonly string[];
  /** Links of leases that run on a link of their own (an AutoHUB relay, L.20), by lease id. */
  readonly #leaseLinks = new Map<string, WorkerLink>();
  #hub: HubMachinesPort | null = null;
  /** SSH machines (./ssh/): reached over plain SSH from here, no pairing. */
  #ssh: SshMachines | null = null;
  /** Which machines are SSH machines, and whether each was reachable at its last connect or probe (sync reads). */
  readonly #sshOnline = new Map<string, boolean>();
  /** How each machine's own socket last came in, and since when (ledger A5.38: `direct`, or `hub` through AutoHUB). */
  readonly #routes = new Map<string, { readonly route: 'direct' | 'hub'; readonly since: Date }>();
  /** L.20: leases that run commands over an agent's SSH (./commands.ts): ending one here stops its command. */
  readonly #shells = new Map<string, AbortController>();
  /** Told of each machine's link when it is first made (the working trees listen to its inventories, ./trees). */
  readonly #linkListeners: ((machineId: string, link: WorkerLink) => void)[] = [];
  /** Each open lease's end, as a signal aborted with its `LeaseEnd` (a call waiting on it stops: ./commands.ts). */
  readonly #leaseEnds = new Map<string, AbortController>();
  /** Per machine: sockets attached, and pairings made (and how many sockets had attached by the latest one). */
  readonly #generations = new Map<string, { attaches: number; pairings: number; attachesAtPairing: number }>();
  /** Whether a machine's worker is stopped (Accept workers off, or its hub's own stop); no lease opens on it then. */
  #stopped: (machineId: string) => boolean | Promise<boolean> = () => false;

  /** `onError` hears a lease end that could not be recorded after its session ended (the store gone at shutdown). */
  constructor(options: {
    readonly db: MachinesDb;
    readonly now: () => Date;
    readonly onError?: (error: unknown, leaseId: string) => void;
    /** The fleet's tags on a machine (A3.15); without it no machine is tagged. */
    readonly tagsOf?: (machineId: string) => readonly string[];
  }) {
    this.#tagsOf = options.tagsOf ?? (() => []);
    this.#db = options.db;
    this.#now = options.now;
    this.#onError = options.onError ?? (() => undefined);
  }

  /** L.20: the AutoHUB agents (./hub-agents.ts), local mode with the app linked. */
  useHub(port: HubMachinesPort | null): void {
    this.#hub = port;
  }

  /**
   * The stops (hub-linked workers, ./hub-workers.ts): while `stopped(machineId)` answers true no lease opens on that
   * paired worker or AutoHUB agent (relayed L.20 leases included): the fleet-wide stop (Accept workers off) answers it
   * for every machine, a hub's own stop for that hub's machines. SSH machines are not workers: unaffected.
   */
  useStopped(stopped: (machineId: string) => boolean | Promise<boolean>): void {
    this.#stopped = stopped;
  }

  async #refuseWhileStopped(machineId: string): Promise<void> {
    if (await this.#stopped(machineId))
      throw new MachineRefusal(
        'unavailable',
        'This worker is stopped (Accept workers is off, or its AutoHUB stopped its workers); resume it first.',
      );
  }

  /** A hub stopped its own workers (./hub-workers.ts › stopLink): this machine's worker socket closes now. */
  disconnect(machineId: string): void {
    this.#links.get(machineId)?.close();
    this.#links.delete(machineId);
  }

  /**
   * A built-in worker was paired again with a new device key (./pairing.ts `rekeyed`): every lease on it ends and the
   * old key's link closes, so nothing that key opened keeps running. The new socket makes a new link.
   */
  async rekeyed(machineId: string): Promise<void> {
    for (const lease of await openLeases(this.#db, machineId)) await this.#end(lease.id, machineId, 'revoked', null);
    this.#links.get(machineId)?.close();
    this.#links.delete(machineId);
  }

  /** SSH machines (./ssh/service.ts): their leases open a host over SSH instead of a worker session. */
  useSsh(ssh: SshMachines | null): void {
    this.#ssh = ssh;
  }

  /** The SSH machines, when the module has them. */
  get ssh(): SshMachines | null {
    return this.#ssh;
  }

  /** What the panel last read of an SSH machine's reachability (it shows `online` from it, synchronously). */
  noteSshOnline(machineId: string, online: boolean): void {
    this.#sshOnline.set(machineId, online);
  }

  /** The machine's own link (one it dialled in on), if any. */
  linkOf(machineId: string): WorkerLink | undefined {
    return this.#links.get(machineId);
  }

  #linkOfLease(lease: LeaseRecord): WorkerLink | undefined {
    return this.#leaseLinks.get(lease.id) ?? this.#links.get(lease.machineId);
  }

  /**
   * An authenticated socket for `machineId` (the realtime worker endpoint calls this after the handshake), with what
   * its report said it speaks: a 1.3 frame (lanes, screenshots) goes only to a worker that announced it.
   */
  attach(
    machineId: string,
    socket: WorkerSocket,
    report?: { readonly protocol: string; readonly frames?: unknown },
    route: 'direct' | 'hub' = 'direct',
  ): void {
    this.#routes.set(machineId, { route, since: this.#now() });
    this.#generationOf(machineId).attaches += 1;
    let link = this.#links.get(machineId);
    if (link === undefined) {
      link = new WorkerLink();
      this.#links.set(machineId, link);
      for (const listener of this.#linkListeners) listener(machineId, link);
    }
    link.attach(socket, report === undefined ? undefined : peerOf(report));
  }

  #generationOf(machineId: string): { attaches: number; pairings: number; attachesAtPairing: number } {
    let generation = this.#generations.get(machineId);
    if (generation === undefined) {
      generation = { attaches: 0, pairings: 0, attachesAtPairing: 0 };
      this.#generations.set(machineId, generation);
    }
    return generation;
  }

  /** The worker gateway paired `machineId` (a pairing code redeemed): its socket attaches next. */
  notePaired(machineId: string): void {
    const generation = this.#generationOf(machineId);
    generation.pairings += 1;
    generation.attachesAtPairing = generation.attaches;
  }

  /**
   * How often `machineId` paired here, and whether its link is connected on a socket attached AFTER its latest
   * pairing (not the one the pairing replaced): a lease whose code re-pairs the worker waits for that (./lan-road.ts).
   */
  pairingState(machineId: string): {
    readonly pairings: number;
    readonly attaches: number;
    readonly connectedSincePairing: boolean;
  } {
    const generation = this.#generationOf(machineId);
    return {
      pairings: generation.pairings,
      attaches: generation.attaches,
      connectedSincePairing:
        generation.pairings > 0 &&
        generation.attaches > generation.attachesAtPairing &&
        this.#links.get(machineId)?.connected === true,
    };
  }

  /**
   * An open lease's end as a signal, aborted with its `LeaseEnd` (`reason`) when it ends by any road: its holder, the
   * kill switch, a revoke, the hub closing it, its session ending. Undefined: no such open lease here.
   */
  leaseSignal(leaseId: string): AbortSignal | undefined {
    return this.#leaseEnds.get(leaseId)?.signal ?? this.#shells.get(leaseId)?.signal;
  }

  #leaseEnd(leaseId: string): AbortController {
    const controller = new AbortController();
    this.#leaseEnds.set(leaseId, controller);
    return controller;
  }

  #endSignal(leaseId: string, reason: LeaseEnd): void {
    const controller = this.#leaseEnds.get(leaseId);
    this.#leaseEnds.delete(leaseId);
    controller?.abort(reason);
  }

  /** How the machine's own worker is connected now (`direct` or `hub`, and since when); null when it is not. */
  routeOf(machineId: string): { readonly route: 'direct' | 'hub'; readonly since: Date } | null {
    if (this.#links.get(machineId)?.connected !== true) return null;
    return this.#routes.get(machineId) ?? null;
  }

  /** How the machine's own worker last connected since this app started (null: not since then). */
  lastRouteOf(machineId: string): 'direct' | 'hub' | null {
    return this.#routes.get(machineId)?.route ?? null;
  }

  /** Hears each machine's own link when it is made (it then outlives every reconnect of that machine). */
  onLink(listener: (machineId: string, link: WorkerLink) => void): void {
    this.#linkListeners.push(listener);
    for (const [machineId, link] of this.#links) listener(machineId, link);
  }

  /**
   * A machine this app reaches by DIALLING it (the LAN swarm, L.23: another instance serving as a worker through its
   * own gateway), instead of one that dialled in: its row made at pairing, refreshed from its report at each connect.
   * Local mode only. `publicKey` is this app's own device key for it, so nothing else can connect as it here. The
   * row is a machine like any other from then on (its ceiling, leases, the audit, the kill switch, revoke); a revoked
   * row is never brought back.
   */
  async registerDialled(input: {
    readonly machineId: string;
    readonly ownerId: string;
    readonly publicKey: string;
    readonly report: WorkerSelfReport;
  }): Promise<MachineRecord> {
    const now = this.#now();
    const existing = await getMachine(this.#db, input.machineId);
    if (existing !== null) {
      if (existing.revokedAt !== null) throw new MachineRefusal('forbidden', 'The machine was revoked.');
      const row = await this.#db
        .updateTable('machines')
        .set({ ...reportColumns(input.report), is_hub_host: false, connected_at: now, last_seen_at: now })
        .where('id', '=', input.machineId)
        .where('revoked_at', 'is', null)
        .returningAll()
        .executeTakeFirstOrThrow();
      return toMachine(row);
    }
    const row = await this.#db
      .insertInto('machines')
      .values({
        id: input.machineId,
        owner_id: input.ownerId,
        public_key: input.publicKey,
        ...reportColumns(input.report),
        // Another instance is another app, even on this host: its own ceiling for us decides there (L.23).
        is_hub_host: false,
        worker_enabled: true,
        paired_at: now,
        connected_at: now,
        last_seen_at: now,
        revoked_at: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    await logEvent(this.#db, input.machineId, input.ownerId, 'machine.paired', {
      name: input.report.name,
      via: 'swarm',
    });
    return toMachine(row);
  }

  /** The open lease a session holds on a connected machine (screenshots from the session's worker), if any. */
  leaseOfSession(
    sessionId: string,
    userId: string,
  ): { readonly lease: LeaseRecord; readonly link: WorkerLink } | undefined {
    for (const [leaseId, live] of this.#live) {
      const lease = live.lease.lease;
      if (lease.sessionId !== sessionId || lease.userId !== userId) continue;
      const found = this.liveLease(leaseId);
      if (found?.link.connected === true) return found;
    }
    return undefined;
  }

  /**
   * The host of the open lease a session is placed on (A3.14: the session's tools run on the worker), if its holder is
   * `userId` and its machine is connected; every call through it is audited like any other lease call.
   */
  hostOfSession(sessionId: string, userId: string): LeasedHost | undefined {
    for (const live of this.#live.values()) {
      const lease = live.lease.lease;
      if (lease.sessionId !== sessionId || lease.userId !== userId) continue;
      if (this.#linkOfLease(lease)?.connected === true) return live.lease;
    }
    return undefined;
  }

  /** An open lease of this server's and its machine's link: its worker session is `lease.id` (sync, ./sync.ts). */
  liveLease(leaseId: string): { readonly lease: LeaseRecord; readonly link: WorkerLink } | undefined {
    const live = this.#live.get(leaseId);
    const link = live === undefined ? undefined : this.#linkOfLease(live.lease.lease);
    return live === undefined || link === undefined ? undefined : { lease: live.lease.lease, link };
  }

  /** The road of an open lease with a live session (sync and lanes need one their worker can fetch from). */
  roadOfLease(leaseId: string): LeaseRoadOf | undefined {
    if (!this.#live.has(leaseId)) return undefined;
    return this.#hub?.roadOf(leaseId) ?? 'worker';
  }

  /**
   * L.20: a Full lease for commands over an AutoHUB agent's SSH (shells, files, services, settings). Recorded like
   * every lease; its signal aborts when it ends here (its holder, the kill switch, a revoke), which stops the command
   * at the hub. `finish` ends it once the command is done.
   */
  async startShellLease(
    actor: Actor,
    request: { readonly machineId: string; readonly purpose: string },
  ): Promise<{ readonly lease: LeaseRecord; readonly signal: AbortSignal; finish(failed: boolean): Promise<void> }> {
    if (this.#hub?.capOf(request.machineId) === undefined)
      throw new MachineRefusal('unsupported', 'SSH is the AutoHUB agents’ road; run it as a tool call here.');
    await this.#refuseWhileStopped(request.machineId);
    const resolution = await this.levelOf(request.machineId, actor);
    if (!atLeast(resolution.level, 'full'))
      throw new MachineRefusal('level', `A shell needs Full; you may use this machine up to ${resolution.level}.`);
    const lease = await insertLease(
      this.#db,
      {
        machineId: request.machineId,
        userId: actor.userId,
        level: 'full',
        purpose: request.purpose,
        root: '',
        sessionId: null,
      },
      this.#now(),
    );
    const controller = new AbortController();
    this.#shells.set(lease.id, controller);
    return {
      lease,
      signal: controller.signal,
      finish: async (failed) => {
        if (this.#shells.get(lease.id) !== controller) return;
        await this.#end(lease.id, request.machineId, failed ? 'error' : 'done', actor.userId);
      },
    };
  }

  isConnected(machineId: string): boolean {
    // An AutoHUB agent is online when the hub says so (its tool-host is reached through it, L.20).
    return (
      (this.#links.get(machineId)?.connected ?? false) ||
      (this.#hub?.capOf(machineId)?.online ?? false) ||
      (this.#sshOnline.get(machineId) ?? false)
    );
  }

  /** Why the hub may not open port forwards on this machine now (offline, or it does not announce them), or null. */
  portRefusal(machineId: string): string | null {
    const link = this.#links.get(machineId);
    if (link?.connected !== true) return 'The machine is not connected.';
    return link.portRefusal();
  }

  async machine(machineId: string): Promise<MachineRecord> {
    const machine = await getMachine(this.#db, machineId);
    if (machine === null) throw new MachineRefusal('not_found', 'No such machine.');
    return machine;
  }

  /** The machine's own ceiling decides (./rules.ts `localLevel`), capped by the hub for an AutoHUB agent (L.20). */
  #resolve(machine: MachineRecord): Resolution {
    const level = localLevel({
      workerEnabled: machine.workerEnabled,
      revoked: machine.revokedAt !== null,
      ceiling: machine.ceiling,
      tags: this.#tagsOf(machine.id),
    });
    // L.20: an AutoHUB agent goes no higher than the hub grants this app; the app's own machine is not capped.
    const cap = this.#hub?.capOf(machine.id);
    if (cap !== undefined && !cap.own && rank(cap.maxLevel) < rank(level.level))
      return { level: cap.maxLevel, reason: 'hub_limit' };
    return level;
  }

  /**
   * The person's level on the machine (accounts phase 5, 2026-12-01): an admin's is the machine's own
   * (`#resolve`, as before); anyone else holds only a machine assigned to them (./assignments.ts), at that level, and
   * none on every other (`unassigned`: not shown to them at all). The machine the app runs on is Sandbox at most to
   * them (`hub_host`), assigned or not: Direct and Full there run as the app's own user, beside its secrets.
   *
   * The reason says where their hold came from: the machine's own `owner` (its ceiling decides) stays only for the
   * person who paired it; anyone else reads how it was assigned to them (`assigned`, `stockyard`), or, on the app's
   * own machine nobody assigned them, `hub_host`. A cap of the machine's (off, kiosk, the hub's limit) keeps its own.
   */
  #personal(
    machine: MachineRecord,
    person: { readonly userId: string; readonly admin: boolean },
    assigned: ReadonlyMap<string, AssignmentOrigin>,
  ): Resolution {
    const resolution = this.#resolve(machine);
    if (person.admin) return resolution;
    const origin = assigned.get(machine.id);
    const held = (otherwise: Resolution['reason']): Resolution =>
      resolution.reason === 'owner' && machine.ownerId !== person.userId
        ? { level: resolution.level, reason: otherwise }
        : resolution;
    if (machine.isHubHost)
      return rank(resolution.level) > rank('sandbox')
        ? { level: 'sandbox', reason: 'hub_host' }
        : held(origin === undefined ? 'hub_host' : HELD_BECAUSE[origin]);
    if (!assignmentSeams.holds(person.admin, origin !== undefined)) return { level: 'none', reason: 'unassigned' };
    return origin === undefined ? resolution : held(HELD_BECAUSE[origin]);
  }

  /**
   * The person `userId` as the machines know them, read from the rows (a caller with an id and no principal: a job, a
   * session's tools, a lease's re-check): one of this app's admins, or not.
   */
  async personOf(userId: string, within?: MachinesDb): Promise<Actor> {
    const db = (within ?? this.#db) as unknown as Kysely<CoreTables>;
    return { userId, serverAdmin: await isServerAdminId(db, userId) };
  }

  /** `person`'s level on the machine (`#personal`); a bare id is the person its rows say (`personOf`). */
  async levelOf(machineId: string, person: Actor | string): Promise<Resolution> {
    const machine = await this.machine(machineId);
    const who = typeof person === 'string' ? await this.personOf(person) : person;
    const admin = isMachinesAdmin(who);
    const assigned = admin ? NOTHING_ASSIGNED : await assignedMachines(this.#db, who.userId);
    return this.#personal(machine, { userId: who.userId, admin }, assigned);
  }

  /**
   * Every machine, with `person`'s level on each (the list tool and the panel filter by it: one at `unassigned` is not
   * theirs to see; a bare id is the person its rows say). `within`: read inside a request's or a job's own transaction
   * (on SQLite the system handle would wait for it).
   */
  async listWithLevels(
    person: Actor | string,
    within?: MachinesDb,
  ): Promise<readonly { readonly machine: MachineRecord; readonly level: Resolution }[]> {
    const db = within ?? this.#db;
    const who = typeof person === 'string' ? await this.personOf(person, within) : person;
    const admin = isMachinesAdmin(who);
    const assigned = admin ? NOTHING_ASSIGNED : await assignedMachines(db, who.userId);
    const viewer = { userId: who.userId, admin };
    return (await listMachineRows(db)).map((machine) => ({
      machine,
      level: this.#personal(machine, viewer, assigned),
    }));
  }

  #adminOnly(actor: Actor): void {
    if (!isMachinesAdmin(actor))
      throw new MachineRefusal('forbidden', 'Only this app’s admins assign machines to people.');
  }

  /** Who holds the machine by assignment (accounts phase 5): this app's admins' to read. */
  async holders(actor: Actor, machineId: string): Promise<readonly MachineAssignment[]> {
    this.#adminOnly(actor);
    await this.machine(machineId);
    return holdersOf(this.#db, machineId);
  }

  /** An admin assigns the machine to the person `userId` by hand (Stockyard never takes it away). */
  async assign(actor: Actor, machineId: string, userId: string): Promise<readonly MachineAssignment[]> {
    this.#adminOnly(actor);
    const machine = await this.machine(machineId);
    if (machine.revokedAt !== null) throw new MachineRefusal('forbidden', 'The machine was revoked.');
    if (!(await personExists(this.#db, userId))) throw new MachineRefusal('not_found', 'No such person.');
    await assignByHand(this.#db, machineId, userId, actor.userId, this.#now());
    await logEvent(this.#db, machineId, actor.userId, 'machine.assigned', { userId, origin: 'manual' });
    return holdersOf(this.#db, machineId);
  }

  /** An admin takes the person's assignment away (whatever its origin); their leases above what is left end now. */
  async unassign(actor: Actor, machineId: string, userId: string): Promise<readonly MachineAssignment[]> {
    this.#adminOnly(actor);
    await this.machine(machineId);
    if (!(await personExists(this.#db, userId))) throw new MachineRefusal('not_found', 'No such person.');
    if (await unassign(this.#db, machineId, userId)) {
      await logEvent(this.#db, machineId, actor.userId, 'machine.unassigned', { userId });
      await this.#endLeasesOverLevel(machineId, actor.userId);
    }
    return holdersOf(this.#db, machineId);
  }

  /** The machines assigned to the person `userId` (accounts phase 5): this app's admins' to read. */
  async assignedTo(actor: Actor, userId: string): ReturnType<typeof machinesAssignedTo> {
    this.#adminOnly(actor);
    if (!(await personExists(this.#db, userId))) throw new MachineRefusal('not_found', 'No such person.');
    return machinesAssignedTo(this.#db, userId);
  }

  /**
   * Accounts phase 5b (../app-link/stockyard.ts): the hub of `linkId` says its agent `machineId` is Stockyard-assigned
   * to `userId` (null: to nobody here). Keeps exactly that one Stockyard hold on the machine; a manual one is never
   * touched. Whoever lost one has their leases above what is left ended at once.
   */
  async keepStockyardHolder(machineId: string, userId: string | null, linkId: string): Promise<void> {
    const by = stockyardBy(linkId);
    const { removed, added } = await keepStockyardHolder(this.#db, machineId, userId, by, this.#now());
    for (const lost of removed)
      await logEvent(this.#db, machineId, null, 'machine.unassigned', { userId: lost, origin: 'stockyard', linkId });
    if (added) await logEvent(this.#db, machineId, null, 'machine.assigned', { userId, origin: 'stockyard', linkId });
    if (removed.length > 0) await this.#endLeasesOverLevel(machineId, null);
  }

  /** Every Stockyard hold the link `linkId` made goes, but on the machines in `keep` (5b: off, gone, unpaired). */
  async forgetStockyard(linkId: string, keep: readonly string[]): Promise<void> {
    const dropped = await dropStockyardHolds(this.#db, linkId, keep);
    for (const { machineId, userId } of dropped)
      await logEvent(this.#db, machineId, null, 'machine.unassigned', { userId, origin: 'stockyard', linkId });
    for (const machineId of new Set(dropped.map((one) => one.machineId)))
      await this.#endLeasesOverLevel(machineId, null);
  }

  async #manage(machineId: string, actor: Actor): Promise<MachineRecord> {
    const machine = await this.machine(machineId);
    if (machine.ownerId !== actor.userId && !actor.serverAdmin)
      throw new MachineRefusal('forbidden', 'Only the machine’s owner or a server admin may change it.');
    return machine;
  }

  /** The owner's opt-in. Turning it off ends every lease on the machine. */
  async setWorkerEnabled(machineId: string, actor: Actor, enabled: boolean): Promise<void> {
    await this.#manage(machineId, actor);
    await this.#db.updateTable('machines').set({ worker_enabled: enabled }).where('id', '=', machineId).execute();
    await logEvent(this.#db, machineId, actor.userId, enabled ? 'machine.enabled' : 'machine.disabled');
    if (!enabled) await this.killSwitch(actor, machineId);
  }

  /**
   * The machine's ceiling (L.8): the highest level the app may use the machine at. Lowering it ends at once every
   * lease above it.
   */
  async setCeiling(machineId: string, actor: Actor, ceiling: EffectiveLevel): Promise<void> {
    const machine = await this.#manage(machineId, actor);
    if (machine.revokedAt !== null) throw new MachineRefusal('forbidden', 'The machine was revoked.');
    await this.#db.updateTable('machines').set({ ceiling }).where('id', '=', machineId).execute();
    await logEvent(this.#db, machineId, actor.userId, PERSON_LEVEL_EVENT, { from: machine.ceiling, to: ceiling });
    if (rank(ceiling) < rank(machine.ceiling)) await this.#endLeasesOverLevel(machineId, actor.userId);
  }

  /**
   * The machine's own command rules (2026-12-21): which built-in deny patterns are off on it, and its own patterns. Its owner's or a server
   * admin's; an SSH machine's only (an AutoHUB agent's worker checks commands against its own built-in list). The
   * next command on it gets them (each lease builds its policy when it opens).
   */
  async setCommandRules(machineId: string, actor: Actor, rules: MachineCommandRules): Promise<void> {
    await this.#manage(machineId, actor);
    if (this.#ssh === null || !(await this.#ssh.isSsh(machineId)))
      throw new MachineRefusal('unsupported', 'Command rules apply to SSH machines only.');
    const unknown = rules.lifted.filter((pattern) => !DEFAULT_DENY_PATTERNS.includes(pattern));
    if (unknown.length > 0)
      throw new MachineRefusal('unsupported', `Not a built-in deny pattern: ${unknown.join(', ')}.`);
    const stored: MachineCommandRules = {
      lifted: [...new Set(rules.lifted)],
      deny: [...new Set(rules.deny.map((pattern) => pattern.trim()).filter((pattern) => pattern !== ''))],
    };
    await this.#db
      .updateTable('machines')
      .set({ command_rules: JSON.stringify(stored) })
      .where('id', '=', machineId)
      .execute();
    await logEvent(this.#db, machineId, actor.userId, 'machine.command_rules', { ...stored });
  }

  /** Starts a lease and its worker session; refused unless the person holds the level and the worker is online. */
  async startLease(actor: Actor, request: StartLease): Promise<LeasedHost> {
    const resolution = await this.levelOf(request.machineId, actor);
    if (!atLeast(resolution.level, request.level))
      throw new MachineRefusal('level', `You may use this machine up to ${resolution.level} (${resolution.reason}).`);
    // A3.6: a sandbox lease is placed in the worker's runner, never run directly in its place.
    const placement = request.level === 'sandbox' ? 'sandbox' : 'direct';
    if (placement === 'sandbox' && !(await this.machine(request.machineId)).sandboxes)
      throw new MachineRefusal('unsupported', 'This machine does not run sandboxes; ask for Direct.');
    // An SSH machine: a host over SSH from here, in the folder the lease names (its own folder or one inside it).
    if (this.#ssh !== null && (await this.#ssh.isSsh(request.machineId))) {
      const host = await this.#openSsh(actor, request);
      return host.leased;
    }
    await this.#refuseWhileStopped(request.machineId);
    const own = this.#links.get(request.machineId);
    // L.20: an AutoHUB agent: the hub decides at every lease and picks the road (one that dialled in on the LAN
    // included). Only this app's own machine, paired here standalone and connected, is leased without it, and an
    // agent's BUILT-IN worker on its own connection (hub-linked workers: it dialled the gateway with its own key).
    const cap = this.#hub?.capOf(request.machineId);
    const ownRoad =
      own?.connected === true && (cap?.merged === true || (await this.machine(request.machineId)).pairedVia === 'hub');
    if (cap !== undefined && !ownRoad) return this.#startHubLease(actor, request);
    if (!own?.connected) throw new MachineRefusal('offline', 'The machine is not connected.');
    const lease = await insertLease(
      this.#db,
      { ...request, userId: actor.userId, sessionId: request.sessionId ?? null },
      this.#now(),
    );
    return this.#openOn(own, lease, request, placement);
  }

  /**
   * A lease on an SSH machine (./ssh/): its host made over the machine's pooled connection, in `root`, with the
   * lease's permission mode and whoever answers its questions; every call audited like a worker session's. Ending
   * the lease disposes the host, which stops its commands (their remote process groups killed).
   */
  async #openSsh(
    actor: Actor,
    request: StartLease & {
      /** The person's own terminal, or a session whose mode may be bypass (the gate still refuses deny-listed commands). */
      readonly allowBypass?: boolean;
      /** The project's command rules and protected paths (a session's), on top of the defaults. */
      readonly commands?: CommandPolicy;
      readonly protectedPaths?: readonly string[];
    },
  ): Promise<{ readonly leased: LeasedHost; readonly host: ToolHost; readonly lease: LeaseRecord }> {
    const ssh = this.#ssh;
    if (ssh === null) throw new MachineRefusal('unsupported', 'SSH machines are not available here.');
    // sudo on the person's own machine at Full (sshCommandPolicy): the reviewer screens it; anywhere else it is refused.
    const [held, machine] = await Promise.all([
      this.levelOf(request.machineId, actor),
      this.machine(request.machineId),
    ]);
    const commands = machineCommandPolicy(
      sshCommandPolicy({ level: held.level, owned: machine.ownerId === actor.userId }, request.commands),
      machine.commandRules,
    );
    const lease = await insertLease(
      this.#db,
      { ...request, userId: actor.userId, sessionId: request.sessionId ?? null },
      this.#now(),
    );
    let raw: ToolHost;
    try {
      raw = await ssh.openHost(request.machineId, request.root, {
        permissions: {
          mode: request.mode,
          allowBypass: request.allowBypass === true,
          ...(request.onPermission === undefined ? {} : { ask: request.onPermission }),
          commands,
        },
        ...(request.protectedPaths === undefined ? {} : { protectedPaths: request.protectedPaths }),
        ...(request.sessionId === undefined ? {} : { checkpoints: { sessionId: request.sessionId } }),
      });
    } catch (error) {
      this.#sshOnline.set(request.machineId, false);
      await closeLease(this.#db, lease, 'error', null, this.#now());
      sshRefusal(error);
    }
    this.#sshOnline.set(request.machineId, true);
    const host = auditedToolHost(this.#db, lease, raw);
    const leased: LeasedHost = { lease, hello: host.hello(), call: (call, context) => host.call(call, context) };
    this.#leaseEnd(lease.id);
    let ended = false;
    this.#live.set(lease.id, {
      lease: leased,
      session: null,
      end: () => {
        if (ended) return;
        ended = true;
        void raw.dispose();
      },
    });
    return { leased, host, lease };
  }

  /**
   * A session placed on an SSH machine (docs/architecture/ssh-machines.md § Sessions): a Direct lease FOR the turn
   * (`sessionId` set), its tool host in-process so the session's permission mode and asking work as on the project's
   * own host, ended with the turn (`end`). Refused unless the machine's ceiling allows Direct.
   */
  async openSshSession(
    actor: Actor,
    request: {
      readonly machineId: string;
      readonly folder: string;
      readonly sessionId: string;
      readonly purpose: string;
      /** The project's own command rules and protected paths, as its own host has them. */
      readonly commands?: CommandPolicy;
      readonly protectedPaths?: readonly string[];
    },
  ): Promise<{ readonly host: ToolHost; readonly lease: LeaseRecord; end(failed: boolean): Promise<void> }> {
    if (this.#ssh === null || !(await this.#ssh.isSsh(request.machineId)))
      throw new MachineRefusal('not_found', 'No such SSH machine.');
    const resolution = await this.levelOf(request.machineId, actor);
    if (!atLeast(resolution.level, 'direct'))
      throw new MachineRefusal('level', `You may use this machine up to ${resolution.level} (${resolution.reason}).`);
    const opened = await this.#openSsh(actor, {
      machineId: request.machineId,
      level: 'direct',
      purpose: request.purpose,
      root: request.folder,
      // The session's own gate decides (its mode, set on the in-process host); bypass is never the lease's.
      mode: 'ask',
      sessionId: request.sessionId,
      ...(request.commands === undefined ? {} : { commands: request.commands }),
      ...(request.protectedPaths === undefined ? {} : { protectedPaths: request.protectedPaths }),
    });
    return {
      host: opened.host,
      lease: opened.lease,
      end: async (failed) => {
        if (!this.#live.has(opened.lease.id)) return;
        await this.#end(opened.lease.id, request.machineId, failed ? 'error' : 'done', actor.userId);
      },
    };
  }

  /**
   * An interactive terminal on an SSH machine at Full (the panel's Terminal): a Full lease of its own, a PTY exec
   * channel running the account's login shell in the machine's folder, audited `ssh.terminal`. Ending the lease (its
   * holder, the kill switch, revoke) closes it; closing it ends the lease.
   */
  async openSshTerminal(
    actor: Actor,
    machineId: string,
    size: { readonly cols: number; readonly rows: number },
    sink: { readonly data: (chunk: string) => void; readonly exit: (exitCode: number | null) => void },
  ): Promise<{
    readonly leaseId: string;
    readonly ptyId: string;
    input(data: string): Promise<void>;
    resize(cols: number, rows: number): Promise<void>;
    close(): Promise<number | null>;
  }> {
    const record = await this.#ssh?.record(machineId);
    if (record === undefined || record === null) throw new MachineRefusal('not_found', 'No such SSH machine.');
    const resolution = await this.levelOf(machineId, actor);
    if (!atLeast(resolution.level, 'full'))
      throw new MachineRefusal('level', `A terminal needs Full; you may use this machine up to ${resolution.level}.`);
    const opened = await this.#openSsh(actor, {
      machineId,
      level: 'full',
      purpose: 'terminal',
      root: record.folder,
      // The person opened it themselves: their terminal is not asked about.
      mode: 'bypass',
      allowBypass: true,
    });
    let calls = 0;
    const call = async (tool: string, input: unknown) => {
      calls += 1;
      const result = await opened.host.call({ id: `term-${String(calls)}`, tool, input });
      if (!result.ok) throw new MachineRefusal('unavailable', result.error.message);
      return result.output;
    };
    let ptyId = '';
    let exited = false;
    const off = opened.host.subscribe((event) => {
      if (event.ptyId !== ptyId) return;
      if (event.kind === 'pty.output') sink.data(event.data);
      else {
        exited = true;
        sink.exit(event.exitCode);
        void this.#end(opened.lease.id, machineId, 'done', actor.userId).catch(() => undefined);
      }
    });
    try {
      ptyId = ((await call('pty.open', { cols: size.cols, rows: size.rows })) as { ptyId: string }).ptyId;
    } catch (error) {
      off();
      await this.#end(opened.lease.id, machineId, 'error', actor.userId);
      throw error;
    }
    return {
      leaseId: opened.lease.id,
      ptyId,
      input: async (data) => {
        await call('pty.input', { ptyId, data });
      },
      resize: async (cols, rows) => {
        await call('pty.resize', { ptyId, cols, rows });
      },
      close: async () => {
        const closed = exited
          ? null
          : ((await call('pty.close', { ptyId }).catch(() => null)) as { exitCode?: number | null } | null);
        off();
        await this.#end(opened.lease.id, machineId, 'done', actor.userId);
        return closed?.exitCode ?? null;
      },
    };
  }

  async #startHubLease(actor: Actor, request: StartLease): Promise<LeasedHost> {
    const hub = this.#hub;
    if (hub === null) throw new MachineRefusal('offline', 'The app is not linked to AutoHUB.');
    const leaseId = randomUUID();
    const granted = await hub.lease({
      leaseId,
      machineId: request.machineId,
      level: request.level,
      sessionId: request.sessionId ?? null,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.onWaiting === undefined ? {} : { onWaiting: request.onWaiting }),
    });
    // The level the hub granted (never above what was asked: ./hub-agents.ts checks it).
    const level = granted.level;
    const lease = await insertLease(
      this.#db,
      { ...request, id: leaseId, level, userId: actor.userId, sessionId: request.sessionId ?? null },
      this.#now(),
    );
    if (granted.link !== this.#links.get(request.machineId)) this.#leaseLinks.set(lease.id, granted.link);
    try {
      return await this.#openOn(
        granted.link,
        lease,
        { ...request, level },
        level === 'sandbox' ? 'sandbox' : 'direct',
        (reason) => {
          this.#leaseLinks.delete(lease.id);
          granted.done(reason === 'error' ? 'failed' : 'done');
        },
      );
    } catch (error) {
      this.#leaseLinks.delete(lease.id);
      granted.done('failed');
      // Said as what it is (every caller: commands, runs, previews, imports), and remembered for list_machines.
      if (error instanceof Error && error.message === TOOL_HOST_CLOSED) {
        throw new NoToolHostRefusal();
      }
      throw error;
    }
  }

  /** Opens the lease's worker session on `link`; the lease ends when the session does. */
  async #openOn(
    link: WorkerLink,
    lease: LeaseRecord,
    request: StartLease,
    placement: 'sandbox' | 'direct',
    onEnded?: (reason: SessionCloseReason) => void,
  ): Promise<LeasedHost> {
    let session: WorkerSession;
    const end = this.#leaseEnd(lease.id);
    try {
      const limits = leaseLimits(request.level, request.request);
      const opening = link.openSession(lease.id, request.root, request.mode, {
        placement,
        ...(limits === undefined ? {} : { limits }),
        client: { name: 'machines-hub', version: '1.2.0' },
        ...(request.onPermission === undefined ? {} : { onPermission: request.onPermission }),
      });
      // The worker's hello is its first answer: it comes within the deadline, or the opening ends here (a hello sent
      // on a socket a re-pair replaced never comes, 2026-11-25). Stop and the lease ending end it at once too.
      session = await untilAnswered(opening, {
        machineName: await this.#nameOf(lease.machineId),
        signal: request.signal,
        lease: end.signal,
        deadlineMs: machineCallSeams.answerTimeoutMs(),
        onGiveUp: () => {
          link.endSession(lease.id, 'revoked');
          void opening.then(
            (late) => {
              late.end('revoked');
            },
            () => undefined,
          );
        },
      });
    } catch (error) {
      this.#leaseEnds.delete(lease.id);
      await closeLease(this.#db, lease, 'error', null, this.#now());
      throw error;
    }
    if (end.signal.aborted) {
      // Ended while its hello was on its way: the session goes with it.
      session.end('revoked');
      throw new MachineCallEnded(
        'lease_ended',
        callEndedMessage('lease_ended', await this.#nameOf(lease.machineId), {
          leaseEnd: (end.signal.reason as LeaseEnd | undefined) ?? 'done',
        }),
      );
    }
    const host = auditedHost(this.#db, lease, session);
    this.#live.set(lease.id, {
      lease: host,
      session,
      end: (reason) => {
        session.end(reason === 'done' ? 'done' : 'revoked');
      },
    });
    void session.ended
      .then(async (reason) => {
        this.#live.delete(lease.id);
        this.#endSignal(lease.id, reason === 'revoked' ? 'killed' : reason === 'error' ? 'error' : 'done');
        onEnded?.(reason);
        await closeLease(
          this.#db,
          lease,
          reason === 'revoked' ? 'killed' : reason === 'error' ? 'error' : 'done',
          null,
          this.#now(),
        );
      })
      .catch((error: unknown) => {
        this.#onError(error, lease.id);
      });
    return host;
  }

  /** The machine's name for a sentence a person or a model reads (its id when it cannot be read). */
  async #nameOf(machineId: string): Promise<string> {
    return getMachine(this.#db, machineId).then(
      (machine) => machine?.name ?? machineId,
      () => machineId,
    );
  }

  /** Ends one lease. Its holder, the machine's owner or a server admin. */
  async endLease(leaseId: string, actor: Actor, reason: LeaseEnd = 'done'): Promise<void> {
    const lease = (await openLeases(this.#db)).find((open) => open.id === leaseId);
    if (lease === undefined) return;
    const machine = await this.machine(lease.machineId);
    if (lease.userId !== actor.userId && machine.ownerId !== actor.userId && !actor.serverAdmin)
      throw new MachineRefusal('forbidden', 'Only its holder, the machine’s owner or a server admin ends a lease.');
    await this.#end(lease.id, lease.machineId, reason, actor.userId);
  }

  /**
   * The kill switch: ends every open lease on one machine (`machineId`), or every lease the actor may end anywhere.
   * Each lease's worker session closes, so its commands stop. Answers how many leases it ended.
   */
  async killSwitch(actor: Actor, machineId?: string): Promise<number> {
    let ended = 0;
    for (const lease of await openLeases(this.#db, machineId)) {
      const machine = await this.machine(lease.machineId);
      if (lease.userId !== actor.userId && machine.ownerId !== actor.userId && !actor.serverAdmin) continue;
      await this.#end(lease.id, lease.machineId, 'killed', actor.userId);
      ended += 1;
    }
    if (machineId !== undefined) await logEvent(this.#db, machineId, actor.userId, 'machine.killswitch', { ended });
    return ended;
  }

  /**
   * Accept workers off's half (the person's switch, ./module.ts › updateWorkerGateway): ends every open lease on a
   * paired worker or an AutoHUB agent (each `killed`, its session closed, its commands stopped). An SSH machine's
   * leases are not a worker's: they stay. A hub's own stop ends only its machines' (./hub-workers.ts › stopLink).
   */
  async killWorkerLeases(actor: Actor): Promise<number> {
    let ended = 0;
    for (const lease of await openLeases(this.#db)) {
      if (this.#ssh !== null && (await this.#ssh.isSsh(lease.machineId))) continue;
      await this.#end(lease.id, lease.machineId, 'killed', actor.userId);
      ended += 1;
    }
    return ended;
  }

  /** Revoke: every lease ends, the device key is deleted, the socket is closed. The row stays for its history. */
  async revoke(machineId: string, actor: Actor): Promise<void> {
    await this.#manage(machineId, actor);
    const cap = this.#hub?.capOf(machineId);
    if (cap !== undefined && !cap.merged)
      throw new MachineRefusal('forbidden', 'AutoHUB provides this machine: switch it off there, or unlink the app.');
    for (const lease of await openLeases(this.#db, machineId))
      await this.#end(lease.id, machineId, 'revoked', actor.userId);
    // An SSH machine: its credential is wiped and its connection closed (re-adding it is a new machine).
    if (this.#ssh !== null && (await this.#ssh.isSsh(machineId))) {
      await this.#ssh.wipe(machineId);
      this.#sshOnline.set(machineId, false);
    }
    await this.#db
      .updateTable('machines')
      .set({ public_key: null, revoked_at: this.#now(), worker_enabled: false })
      .where('id', '=', machineId)
      .execute();
    await logEvent(this.#db, machineId, actor.userId, 'machine.revoked');
    this.#links.get(machineId)?.close();
    this.#links.delete(machineId);
  }

  /**
   * L.20: an AutoHUB agent leaves the list (the hub stopped offering it, or the app was unlinked): every lease on it
   * ends, and, when the entry is the agent's own (`retireRow`), its link closes and its row is retired (its leases and
   * audit stay). A merged entry keeps its own pairing.
   */
  async retireHubMachine(machineId: string, retireRow: boolean): Promise<void> {
    for (const lease of await openLeases(this.#db, machineId)) await this.#end(lease.id, machineId, 'revoked', null);
    if (!retireRow) return;
    await this.#db
      .updateTable('machines')
      .set({ public_key: null, revoked_at: this.#now() })
      .where('id', '=', machineId)
      .execute();
    await logEvent(this.#db, machineId, null, 'machine.hub.retired');
    this.#links.get(machineId)?.close();
    this.#links.delete(machineId);
  }

  async #endLeasesOverLevel(machineId: string, actorId: string | null): Promise<void> {
    for (const lease of await openLeases(this.#db, machineId)) {
      const level = await this.levelOf(machineId, lease.userId);
      if (!atLeast(level.level, lease.level)) await this.#end(lease.id, machineId, 'revoked', actorId);
    }
  }

  async #end(leaseId: string, machineId: string, reason: LeaseEnd, actorId: string | null): Promise<void> {
    const live = this.#live.get(leaseId);
    this.#live.delete(leaseId);
    this.#leaseLinks.delete(leaseId);
    const shell = this.#shells.get(leaseId);
    this.#shells.delete(leaseId);
    shell?.abort(reason);
    this.#endSignal(leaseId, reason);
    const lease = (await openLeases(this.#db, machineId)).find((open) => open.id === leaseId);
    if (lease !== undefined) await closeLease(this.#db, lease, reason, actorId, this.#now());
    live?.end(reason);
  }

  close(): void {
    for (const link of this.#links.values()) link.close();
    for (const link of this.#leaseLinks.values()) link.close();
    this.#links.clear();
    this.#leaseLinks.clear();
    this.#live.clear();
    for (const shell of this.#shells.values()) shell.abort('disconnected');
    this.#shells.clear();
    for (const end of this.#leaseEnds.values()) end.abort('disconnected');
    this.#leaseEnds.clear();
    this.#ssh?.close();
  }
}

/**
 * The command rules of an SSH host (2026-12-10):
 * `base` (a session's project rules over the defaults; absent: the defaults) as it is, except on a machine the person
 * OWNS and holds at Full, where the running-as-root patterns (sudo, su, doas, pkexec) leave the deny list and the
 * reviewer screens each such command (agent-runtime's gate/reviewer.ts › rootReason). Every destructive pattern stays.
 * Below Full, or on a machine that is not theirs, sudo stays refused.
 */
/**
 * A machine's own command rules on top of a lease's policy: the built-in patterns its owner turned off leave (a
 * project's own copy of one stays), and its own patterns join, labelled `machine` so a refusal says whose it is.
 */
export function machineCommandPolicy(base: CommandPolicy, rules: MachineCommandRules): CommandPolicy {
  return base.withoutBuiltIn(rules.lifted).withDeny(denyRules(rules.deny, 'machine'));
}

export function sshCommandPolicy(
  held: { readonly level: EffectiveLevel; readonly owned: boolean },
  base: CommandPolicy = new CommandPolicy({ deny: BUILT_IN_DENY }),
): CommandPolicy {
  return held.owned && held.level === 'full' ? base.withoutPrivilegeEscalation() : base;
}
