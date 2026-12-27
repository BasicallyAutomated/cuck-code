/**
 * AutoHUB agents as this app's machines (ledger L.20, the app's half; docs/architecture/machines.md § AutoHUB agents).
 * With the app linked (server/features/app-link), the fleet agents the hub offers it ARE machines here: the hub's
 * `hubMachines` frame is the list, with no second pairing and no second list.
 *
 *  - Accounts phase 4b: PER HUB LINK. Each paired hub's agents are its own (`LinkHubAgents`: its own way up, its own
 *    offer, leases and rows, `machine_hub_agents` keyed by link and agent id), behind one port (`HubAgents`). The same
 *    agent id offered by two hubs is two machines (the first link's keep the ids they always had, `hubMachineId`);
 *    a hub's offer retires only its own agents, its unlinking forgets only them, and a frame, lease close or command
 *    result from one hub never reaches another's agents or leases.
 *
 *  - ONE entry per machine. An agent becomes a `machines` row of its own (`hub-<hash>`), or, when its fingerprint is
 *    a machine already paired here (this app's own machine, which is also an agent), it is MERGED into that entry
 *    and its ceiling there is left as it is. The app's own machine is not capped by the hub's offer: its own ceiling
 *    decides. Any other agent is capped at the highest level the hub grants (`max_level`) and at its ceiling here.
 *    An agent's ceiling (its own row's, the app's own host's included) starts at Sandbox when it places sandboxes and
 *    at the hub's level when it places none (an offer that does not say: none; 2026-11-23, every agent usable,
 *    localhost included); a person's level is never moved, one the hub chose follows it (./hub-levels.ts). An agent
 *    whose built-in worker paired here IS that machine (not merged: capped by the hub), before any twin by
 *    fingerprint (`preferWorkerRow`).
 *  - The hub decides at EVERY lease (P.24; v1 platform admins hold everything, impersonation refused): a lease on an
 *    agent asks `lease.open` and waits for the hub's `lease` answer. A refusal refuses the lease; nothing is assumed
 *    from the offer. The level granted may be lower than asked, never higher. A lease the hub closes ends here.
 *  - The road is chosen per job. A TOOL session runs on an ordinary WorkerLink: on the LAN when the hub offers
 *    `lan-tool-host` and this app's worker gateway is up (the app names it in `lease.open.gateway`: its URL, its
 *    certificate fingerprint and a one-time pairing code the APP made and bound to that agent's entry; the hub has
 *    the agent dial it, pinned), else `relay` (tool-host frames through the hub, ./hub-relay.ts). A SHELL or machine
 *    setting runs over `ssh`, the agent's own reverse-tunnel SSH: one command per `lease.ssh` on a Full lease, its
 *    outcome coming down as `lease.sshResult` (`ssh`).
 *  - Sync and collect, and lanes on workers, over a RELAYED lease ride its frames (cc232: tool-host 1.3 transfer in
 *    frames, `xfer.*` of at most 64 KiB, numbered, resumable, a SHA-256 per transfer; ./sync.ts): a relayed agent
 *    cannot reach this app's HTTPS for the bundle, which the LAN road still fetches. The relayed link takes the agent
 *    as speaking lanes and `xfer.*` (`RELAYED_AGENT_PEER`, ./hub-relay.ts): no handshake of its own names its frames.
 *  - An INTERACTIVE terminal over `ssh` (cc232, `terminal`): `lease.term.*` in a Full lease of its own, when the hub
 *    agreed `leaseTerminals`; its output numbered and checked, its exit status the last frame, the lease ending with
 *    it (or it ending with the lease). ./commands.ts `openAgentTerminal` shapes it as the code module's terminal.
 *  - `businessId` (where AutoHUB keeps the agent) is kept on its row (0006), so it survives a relaunch with the hub
 *    silent; the next offer refreshes it.
 *  - P.23: an agent machine's notes are the hub's (its device notes, sent with the offer); the app shows those and
 *    keeps none of its own for it (server/features/fleet/notes.ts `setExternal`).
 *  - Unlinking (or the hub ending the link) retires every agent: their leases end, their rows leave the list. The
 *    link dropping ends the relayed leases and shows the agents offline until the hub speaks again.
 *  - Accounts phase 5: the same hub ADDRESS paired again (a new link id) gets its agents' machines back (the same ids,
 *    un-revoked: the people assigned to them, their ceilings and notes carry over). `hub_agent_history` (0017) keeps
 *    which machine each agent of an address was; another address's agent never re-attaches, nor takes the first
 *    link's id of another hub's agent (`#machineIdFor`).
 *
 * Local mode only (app-link is local mode's). The rules a proof weakens are `hubAgentSeams` (each mutant one).
 */
import { createHash } from 'node:crypto';
import type { Selectable } from 'kysely';
import {
  checkHubMachinesFrame,
  levelWithin,
  type AppLinkAgentRoute,
  type AppLinkDownFrame,
  type AppLinkHubMachine,
  type AppLinkHubMachineNote,
  type AppLinkHubMachinesFrame,
  type AppLinkLeaseClose,
  type AppLinkLeaseFrame,
  type AppLinkLeaseGateway,
  type AppLinkLeaseSshResultFrame,
  type AppLinkMachineLevel,
  APP_LINK_BUSY_REASON,
  APP_LINK_DEFAULT_RELAY_SLOTS,
  APP_LINK_SSH_DEFAULT_MS,
  APP_LINK_SSH_MAX_MS,
  relaySlotsOk,
  checkLeaseSshOutputFrame,
  checkLeaseSshResultFrame,
  checkLeaseTermDownFrame,
  APP_LINK_MAX_TERMS_PER_LEASE,
  APP_LINK_TERM_CHUNK_BYTES,
  type AppLinkCapability,
  type AppLinkLeaseTermDownFrame,
  type AppLinkTermEndReason,
  type AppLinkToolHostFrame,
  type AppLinkUpItem,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import { WorkerLink } from '../../../packages/tool-host/src/wire/worker-hub.ts';
import { randomUUID } from 'node:crypto';
import type { AppServices } from '../../core/module.ts';
import type { MachineNote } from '../fleet/notes.ts';
import { RelaySocket, RELAYED_AGENT_PEER } from './hub-relay.ts';
import { newPairingCode, vouchPairingCode } from './pairing.ts';
import { HUB_FIRST_CEILING, recordHubLevel, settleCeiling, startingCeiling } from './hub-levels.ts';
import { getMachine, type MachinesDb, type MachinesTables } from './repo.ts';
import type { EffectiveLevel, MachineLevel } from './rules.ts';
import { MachineRefusal, type Actor, type HubLease, type HubMachinesPort, type MachinesService } from './service.ts';
import { MachineCallEnded } from './refusal.ts';
import { callEndedMessage } from './call-deadline.ts';
import { lanConnection, lanRoadSnapshot, type LanRoadSnapshot } from './lan-road.ts';
import { HubBusy, RelaySlots, withRelaySlot } from './hub-slots.ts';
import { HubSshPool, SSH_POOL_IDLE_MS } from './hub-ssh-pool.ts';
import { heartbeatLease } from './leases.ts';

/** The rules a proof weakens one at a time (production never changes them). */
export interface HubAgentSeams {
  /** An agent whose fingerprint is a machine paired here merges into that entry (always; false: a second entry). */
  mergeByFingerprint(): boolean;
  /** An agent whose built-in worker paired here is THAT machine, before any twin (always; false: a second entry). */
  preferWorkerRow(): boolean;
  /** A lease waits for the hub's grant (always; false: the offer is taken as a yes). */
  awaitHubGrant(): boolean;
  /** How long the hub has to answer a lease. */
  grantTimeoutMs(): number;
  /** How long a granted lease's agent has to come up (the relay's resume, or its dial on the LAN). */
  connectTimeoutMs(): number;
  /** An SSH command runs on a lease the hub granted (always; false: sent on a lease nobody opened). */
  sshNeedsLease(): boolean;
  /** A lease the hub closes ends here at once, whatever its road (always; false: a LAN lease outlives the hub's close). */
  endOnHubClose(): boolean;
  /**
   * A LAN lease's session waits for the connection its code brings (always; false, the 2026-11-25 hang: it opens on
   * whatever connection is up, which the code's re-pair then drops). ./lan-road.ts.
   */
  awaitCodesConnection(): boolean;
  /** How long a LAN lease waits for its code's pairing before it takes the connection the agent kept. */
  lanCodeGraceMs(): number;
  /**
   * Shell commands share one pooled SSH lease per machine on a hub that knows SSH-only leases (always; false, the
   * 2026-12-02 "lease-closed" storm: a lease, a relay and a tunnel per command). ./hub-ssh-pool.ts.
   */
  poolShells(): boolean;
  /** How long a pooled SSH lease stays open with nothing running. */
  sshPoolIdleMs(): number;
  /**
   * A lease that would pass the machine's relay slots waits for a free one (always; false: it is asked anyway, and
   * the agent closes it `too-many`). ./hub-slots.ts.
   */
  queueForSlots(): boolean;
  /** How long a lease waits for a free relay slot, and how often it asks again while the hub says busy. */
  slotWaitMs(): number;
  slotRetryMs(): number;
  /** 4b: a frame goes to the agents of the link it came on (always; false: every frame to the first link's). */
  framesByLink(): boolean;
  /** 4b: another link's agent has a machine id of its own (always; false: one id per agent id, whatever the hub). */
  machineIdPerLink(): boolean;
  /** 4b: a hub's lease close ends only a lease asked through it (always; false: any lease id it names). */
  closesOwnLeases(): boolean;
  /**
   * Accounts phase 5: an agent of a hub paired again (the same address, a new link) is the machine it was, with its
   * holders and ceiling; another address's never (always; false: a new machine each pairing, as before).
   */
  reattachByAddress(): boolean;
}

const realSeams = (): HubAgentSeams => ({
  mergeByFingerprint: () => true,
  preferWorkerRow: () => true,
  awaitHubGrant: () => true,
  grantTimeoutMs: () => 15_000,
  connectTimeoutMs: () => 20_000,
  sshNeedsLease: () => true,
  endOnHubClose: () => true,
  awaitCodesConnection: () => true,
  lanCodeGraceMs: () => 3_000,
  poolShells: () => true,
  sshPoolIdleMs: () => SSH_POOL_IDLE_MS,
  queueForSlots: () => true,
  slotWaitMs: () => 120_000,
  slotRetryMs: () => 2_000,
  framesByLink: () => true,
  machineIdPerLink: () => true,
  closesOwnLeases: () => true,
  reattachByAddress: () => true,
});

export const hubAgentSeams: HubAgentSeams = realSeams();

export function resetHubAgentSeams(): void {
  Object.assign(hubAgentSeams, realSeams());
}

/** One agent as the app keeps it. */
export interface HubAgentEntry {
  /** The hub link that offers it (accounts phase 4b). */
  readonly linkId: string;
  readonly agentId: string;
  readonly machineId: string;
  /** Merged into a machine paired here (same fingerprint). */
  readonly merged: boolean;
  /** This app's own machine (merged, or its fingerprint is this host's): not capped by the hub's offer. */
  readonly own: boolean;
  readonly maxLevel: AppLinkMachineLevel;
  readonly routes: readonly AppLinkAgentRoute[];
  readonly online: boolean;
  readonly notes: readonly AppLinkHubMachineNote[];
  /** Where AutoHUB keeps it (kept across a relaunch, machine_hub_agents.business_id; absent until a hub says). */
  readonly businessId?: string;
  /** What the hub last said of the machine (in memory: the next offer refreshes it after a relaunch). */
  readonly hostname?: string;
  readonly os?: string;
  readonly addresses?: readonly string[];
  /** The machine's name at the hub (in memory: the next offer refreshes it). */
  readonly name?: string;
  /**
   * How many relayed leases it takes at once (the hub's per-machine setting; in memory). Present only from a hub that
   * knows machine slots: SSH-only leases, `busy`, stopping one command, `machine.settings` (the SDK's leases.ts).
   */
  readonly relaySlots?: number;
}

/** How a lease on an agent is reached (`worker`: a machine paired here, not through the hub). */
export type LeaseRoad = Exclude<AppLinkAgentRoute, 'ssh'>;

/** What one command over an agent's SSH answered. */
export interface SshOutcome {
  readonly exitCode: number | null;
  readonly exitSignal: string | null;
  readonly output: string;
  readonly truncated: boolean;
  readonly ms: number;
  readonly killedBy: 'timeout' | 'sessionEnded' | null;
}

/** One command over an agent's SSH. */
export interface SshInput {
  readonly command: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Its output as it arrives; only when the hub agreed `sshOutputStream` (else the answer is all there is). */
  readonly onOutput?: (data: string) => void;
  /** Hears that the command waits for a free slot on the machine (said once). */
  readonly onWaiting?: (note: string) => void;
}

/** A Full lease over an agent's SSH held for several commands (`HubAgents.sshLease`). */
export interface HubSshLease {
  run(input: SshInput): Promise<SshOutcome>;
  /** Tells the hub the app is done with it (once). */
  close(): void;
}

/** How an interactive terminal over an agent's SSH ended. */
export interface HubTerminalExit {
  readonly exitCode: number | null;
  readonly exitSignal: string | null;
  readonly reason: AppLinkTermEndReason;
  readonly error?: string;
}

/**
 * An interactive terminal over an agent's reverse-tunnel SSH (cc232, `lease.term.*`), in a Full lease of its own the
 * hub granted. Output comes as it is printed (numbered by the hub, checked here); it ends once, with its exit status.
 */
export interface HubTerminal {
  readonly leaseId: string;
  readonly termId: string;
  /** Output so far is replayed to a listener added later, so nothing printed before it is lost. */
  onOutput(listener: (bytes: Uint8Array) => void): void;
  readonly exited: Promise<HubTerminalExit>;
  input(data: string | Uint8Array): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  /** Ends it (the hub hangs the shell up); resolves with how it ended. */
  close(): Promise<HubTerminalExit>;
}

interface TermState {
  readonly leaseId: string;
  readonly termId: string;
  outSeq: number;
  inSeq: number;
  readonly backlog: Uint8Array[];
  readonly listeners: ((bytes: Uint8Array) => void)[];
  opened: ((answer: Extract<AppLinkLeaseTermDownFrame, { type: 'lease.term' }>) => void) | null;
  readonly finish: (exit: HubTerminalExit) => void;
  done: boolean;
}

/** The app's LAN worker gateway as a lease names it, when it is running and accepting workers. */
export type GatewayOffer = Omit<AppLinkLeaseGateway, 'pairingCode'>;

/** The first hub link's id (../app-link/repo.ts › LINK_ROW_ID): its agents keep the machine ids they always had. */
export const FIRST_HUB_LINK = 'link';

/**
 * The `machines` row id of an agent's own entry: stable per link and agent id, within the column's 60 characters. The
 * first link's agents keep the id they had before 4b (the agent id alone); another link's hashes its link id in too.
 */
export const hubMachineId = (agentId: string, linkId: string = FIRST_HUB_LINK): string =>
  `hub-${createHash('sha256')
    .update(
      linkId === FIRST_HUB_LINK || !hubAgentSeams.machineIdPerLink()
        ? `autohub-agent:${agentId}`
        : `autohub-agent:${linkId}:${agentId}`,
    )
    .digest('hex')
    .slice(0, 24)}`;

/**
 * The machine id of an agent of the hub at `hubUrl` whose own id names another hub's machine (the first link's ids are
 * the agent id's alone): its address hashed in, so it is a machine of its own.
 */
export const hubMachineIdAt = (agentId: string, hubUrl: string): string =>
  `hub-${createHash('sha256').update(`autohub-agent-at:${hubUrl}:${agentId}`).digest('hex').slice(0, 24)}`;

/** How many relayed frames go up in one batch at most. */
const UP_BATCH = 16;

const json = <T>(value: unknown, fallback: T): T =>
  value === null || value === undefined ? fallback : ((typeof value === 'string' ? JSON.parse(value) : value) as T);

const LEVELS = new Set<string>(['none', 'sandbox', 'direct', 'full']);
const levelOf = (value: string): AppLinkMachineLevel => (LEVELS.has(value) ? (value as AppLinkMachineLevel) : 'none');

async function waitFor(check: () => boolean, ms: number, signal?: AbortSignal): Promise<boolean> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end || signal?.aborted === true) return false;
    await new Promise((done) => setTimeout(done, 20));
  }
  return true;
}

interface Pending {
  readonly item: AppLinkUpItem;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

/** What the app gives its hub agents (every link's alike). */
export interface HubAgentsOptions {
  readonly db: MachinesDb;
  readonly machines: MachinesService;
  readonly now: () => Date;
  /** The app's one person: every agent machine is theirs here. */
  readonly ownerId: string;
  /** This host's fingerprint (./pairing.ts `hostFingerprint`). */
  readonly hostFingerprint: string;
  readonly log: AppServices['log'];
  /** The app's worker gateway, when it serves (the LAN road); absent: no LAN road. */
  readonly gateway?: () => GatewayOffer | null;
}

/** One hub link's agents (accounts phase 4b; before it, the app's only ones). */
class LinkHubAgents implements HubMachinesPort {
  readonly #linkId: string;
  /** Whether another link's agent holds this machine (never merged into, never taken as a worker's row). */
  readonly #claimed: (machineId: string) => boolean;
  /** The leases asked through this link (a lease close from its hub ends only these). */
  readonly #asked = new Set<string>();
  readonly #db: MachinesDb;
  readonly #machines: MachinesService;
  readonly #now: () => Date;
  readonly #owner: Actor;
  readonly #host: string;
  readonly #log: AppServices['log'];
  readonly #byAgent = new Map<string, HubAgentEntry>();
  readonly #byMachine = new Map<string, HubAgentEntry>();
  readonly #asks = new Map<string, (frame: AppLinkLeaseFrame) => void>();
  readonly #relays = new Map<string, RelaySocket>();
  /**
   * Frames that came down for a lease the hub just granted, before its relay was set up (the grant and the agent's
   * first frame can arrive in one read of the stream, handled before the grant's waiter runs).
   */
  readonly #early = new Map<string, AppLinkToolHostFrame[]>();
  /** Leases on the LAN road (their session is on the agent's own connection to the gateway). */
  readonly #lanLeases = new Set<string>();
  readonly #sshAsks = new Map<string, (frame: AppLinkLeaseSshResultFrame) => void>();
  readonly #sshLeaseOf = new Map<string, string>();
  /** 2.9: a running command's live-output listener, by its requestId (`lease.sshOutput`'s callId). */
  readonly #sshLive = new Map<
    string,
    { readonly leaseId: string; seq: number; readonly onOutput: (data: string) => void }
  >();
  /** cc232: interactive terminals over agents' SSH, by `leaseId\0termId`. */
  readonly #terms = new Map<string, TermState>();
  /** What the link agreed with the hub (the handshake's intersection); `leaseTerminals` opens terminals. */
  #capabilities: readonly AppLinkCapability[] = [];
  readonly #gateway: () => GatewayOffer | null;
  #send: ((items: readonly AppLinkUpItem[]) => Promise<void>) | null = null;
  #queue: Pending[] = [];
  #flushing = false;
  #chain: Promise<unknown> = Promise.resolve();
  /** The relayed leases held per machine, against its relay slots (./hub-slots.ts). */
  readonly #slots = new RelaySlots();
  /** Why the hub closed a lease, kept a short while so what ran on it can say so (bounded). */
  readonly #closedWhy = new Map<string, string>();
  /** One pooled SSH lease per machine for shell commands (./hub-ssh-pool.ts). */
  readonly #pool = new HubSshPool({
    open: async (machineId, onWaiting) => {
      const shell = await this.#machines.startShellLease(this.#owner, {
        machineId,
        purpose: 'shell: commands (one lease for them all)',
      });
      try {
        const lease = await this.sshLease({ leaseId: shell.lease.id, machineId, onWaiting });
        return {
          leaseId: shell.lease.id,
          lease,
          signal: shell.signal,
          finish: () => shell.finish(false),
          beat: async () => {
            await heartbeatLease(this.#db, shell.lease.id, this.#now());
          },
        };
      } catch (error) {
        await shell.finish(true);
        throw error;
      }
    },
    idleMs: () => hubAgentSeams.sshPoolIdleMs(),
  });

  constructor(
    options: HubAgentsOptions & { readonly linkId: string; readonly claimed: (machineId: string) => boolean },
  ) {
    this.#linkId = options.linkId;
    this.#claimed = options.claimed;
    this.#gateway = options.gateway ?? (() => null);
    this.#db = options.db;
    this.#machines = options.machines;
    this.#now = options.now;
    this.#owner = { userId: options.ownerId, serverAdmin: true };
    this.#host = options.hostFingerprint;
    this.#log = options.log;
  }

  /** What the last launch kept, offline until the hub speaks again. */
  async load(): Promise<void> {
    for (const row of await this.#rows()) this.#remember(this.#entryOf(row, false));
  }

  /** This link's rows. */
  #rows() {
    return this.#db.selectFrom('machine_hub_agents').selectAll().where('link_id', '=', this.#linkId).execute();
  }

  #entryOf(row: Selectable<MachinesTables['machine_hub_agents']>, online: boolean): HubAgentEntry {
    return {
      linkId: row.link_id,
      agentId: row.agent_id,
      machineId: row.machine_id,
      merged: row.merged,
      own: row.merged || row.own_host,
      maxLevel: levelOf(row.max_level),
      routes: json<AppLinkAgentRoute[]>(row.routes, []),
      online,
      notes: json<AppLinkHubMachineNote[]>(row.notes, []),
      ...(row.business_id === null ? {} : { businessId: row.business_id }),
    };
  }

  /** The road a lease of this app's runs on, when it is an agent lease. */
  roadOf(leaseId: string): LeaseRoad | undefined {
    if (this.#relays.has(leaseId)) return 'relay';
    if (this.#lanLeases.has(leaseId)) return 'lan-tool-host';
    return undefined;
  }

  #remember(entry: HubAgentEntry): void {
    this.#byAgent.set(entry.agentId, entry);
    this.#byMachine.set(entry.machineId, entry);
  }

  #forget(entry: HubAgentEntry): void {
    this.#byAgent.delete(entry.agentId);
    if (this.#byMachine.get(entry.machineId) === entry) this.#byMachine.delete(entry.machineId);
  }

  /** Every agent the hub offers now (the panel's badge and notes). */
  entries(): readonly HubAgentEntry[] {
    return [...this.#byAgent.values()];
  }

  entry(machineId: string): HubAgentEntry | undefined {
    return this.#byMachine.get(machineId);
  }

  /** Whether this link's agent is the machine. */
  has(machineId: string): boolean {
    return this.#byMachine.has(machineId);
  }

  /** The machine this link's agent `agentId` is, while it is offered. */
  machineIdOf(agentId: string): string | undefined {
    return this.#byAgent.get(agentId)?.machineId;
  }

  /** Resolves once every offer and unlinking already taken is applied (accounts phase 5b: Stockyard reads after). */
  settled(): Promise<void> {
    return this.#chain.then(
      () => undefined,
      () => undefined,
    );
  }

  capOf(
    machineId: string,
  ):
    | { readonly maxLevel: EffectiveLevel; readonly own: boolean; readonly merged: boolean; readonly online: boolean }
    | undefined {
    const entry = this.#byMachine.get(machineId);
    return entry === undefined
      ? undefined
      : { maxLevel: entry.maxLevel, own: entry.own, merged: entry.merged, online: entry.online };
  }

  /** P.23: an agent machine's notes, the hub's (undefined: not an agent machine; its own notes stand). */
  notesOf(machineId: string): readonly MachineNote[] | undefined {
    const entry = this.#byMachine.get(machineId);
    if (entry === undefined) return undefined;
    return entry.notes.map((note) => {
      const at = new Date(note.updatedAt);
      const author = { id: 'autohub', name: note.authorName, ai: note.ai };
      return {
        id: `hub:${note.id}`,
        machineId,
        body: note.body,
        author,
        createdAt: at,
        revision: 1,
        updatedAt: at,
        updatedBy: author,
      };
    });
  }

  /** The link's way up while it is connected (null: it dropped), and what it agreed with the hub. */
  connect(
    send: ((items: readonly AppLinkUpItem[]) => Promise<void>) | null,
    capabilities?: readonly AppLinkCapability[],
  ): void {
    this.#send = send;
    if (capabilities !== undefined) this.#capabilities = capabilities;
    if (send === null) void this.#disconnected();
  }

  /** One of the L.20 frames down. */
  onFrame(
    frame: Extract<
      AppLinkDownFrame,
      {
        type:
          | 'hubMachines'
          | 'lease'
          | 'toolHost'
          | 'lease.sshResult'
          | 'lease.sshOutput'
          | 'lease.term'
          | 'lease.term.output'
          | 'lease.term.exit';
      }
    >,
  ): void {
    switch (frame.type) {
      case 'lease.term':
      case 'lease.term.output':
      case 'lease.term.exit':
        this.#onTerm(frame);
        return;
      case 'lease.sshOutput': {
        // Live only (2.9): a frame the app did not ask for, out of order or malformed is dropped, never an error.
        const live = this.#sshLive.get(frame.callId);
        if (live?.leaseId !== frame.leaseId) return;
        const check = checkLeaseSshOutputFrame(frame, live.seq);
        if (!check.ok) {
          this.#log.warn(
            { problem: check.message, leaseId: frame.leaseId },
            'machines: the hub sent a bad output frame',
          );
          return;
        }
        live.seq = frame.seq;
        live.onOutput(frame.encoding === 'base64' ? Buffer.from(frame.data, 'base64').toString('utf8') : frame.data);
        return;
      }
      case 'lease.sshResult': {
        const check = checkLeaseSshResultFrame(frame);
        if (!check.ok) {
          this.#log.warn({ problem: check.message }, 'machines: the hub sent a malformed command result');
          return;
        }
        const ask = this.#sshAsks.get(frame.requestId);
        this.#sshAsks.delete(frame.requestId);
        ask?.(frame);
        return;
      }
      case 'hubMachines':
        void this.#serial(() => this.#offer(frame));
        return;
      case 'lease':
        this.#onLease(frame);
        return;
      case 'toolHost': {
        const relay = this.#relays.get(frame.leaseId);
        if (relay !== undefined) relay.receive(frame);
        else {
          const early = this.#early.get(frame.leaseId);
          // Bounded: a relay that never comes is dropped by its lease's close or failure anyway.
          if (early !== undefined && early.length < 64) early.push(frame);
        }
        return;
      }
    }
  }

  /** The person unlinked (or the hub ended the link): every agent leaves the list, its leases end. */
  forget(): Promise<void> {
    return this.#serial(async () => {
      for (const entry of [...this.#byAgent.values()]) await this.#retire(entry);
      // Rows a crashed unlink left behind go too (this link's only).
      for (const row of await this.#rows()) await this.#retire(this.#entryOf(row, false));
    });
  }

  #serial(work: () => Promise<void>): Promise<void> {
    const next = this.#chain
      .catch(() => undefined)
      .then(work)
      .catch((error: unknown) => {
        this.#log.warn({ err: error }, 'machines: the AutoHUB agents could not be updated');
      });
    this.#chain = next;
    return next;
  }

  async #offer(frame: AppLinkHubMachinesFrame): Promise<void> {
    const check = checkHubMachinesFrame(frame);
    if (!check.ok) {
      this.#log.warn({ problem: check.message }, 'machines: the hub offered a malformed machine list; kept the last');
      return;
    }
    const offered = new Set<string>();
    const hubUrl = await this.#hubUrl();
    for (const agent of frame.machines) {
      offered.add(agent.agentId);
      await this.#upsert(agent, hubUrl);
    }
    for (const entry of [...this.#byAgent.values()]) if (!offered.has(entry.agentId)) await this.#retire(entry);
  }

  /** The address of this link's hub (app_links.hub_url), when its row says (none in a test without one). */
  async #hubUrl(): Promise<string | undefined> {
    const row = await this.#db
      .selectFrom('app_links')
      .select('hub_url')
      .where('id', '=', this.#linkId)
      .executeTakeFirst()
      .catch(() => undefined);
    return row?.hub_url;
  }

  /**
   * A new agent's own machine id (accounts phase 5): the machine the same hub address made it as before, when no link
   * holds that one now (its hub paired again); else `hubMachineId`, unless that id is another address's machine (the
   * first link's ids are the agent id's alone), when its address is hashed in (`hubMachineIdAt`).
   */
  async #machineIdFor(agentId: string, hubUrl: string | undefined): Promise<string> {
    const derived = hubMachineId(agentId, this.#linkId);
    if (hubUrl === undefined || !hubAgentSeams.reattachByAddress()) return derived;
    const history = this.#db.selectFrom('hub_agent_history').select(['machine_id', 'hub_url']);
    const kept = await history.where('hub_url', '=', hubUrl).where('agent_id', '=', agentId).executeTakeFirst();
    if (kept !== undefined && !this.#byMachine.has(kept.machine_id) && !this.#claimed(kept.machine_id))
      return kept.machine_id;
    const another = await history.where('machine_id', '=', derived).where('hub_url', '!=', hubUrl).executeTakeFirst();
    return another === undefined ? derived : hubMachineIdAt(agentId, hubUrl);
  }

  async #upsert(agent: AppLinkHubMachine, hubUrl: string | undefined): Promise<void> {
    const now = this.#now();
    const known = this.#byAgent.get(agent.agentId);
    let machineId: string;
    let merged: boolean;
    if (known !== undefined) {
      machineId = known.machineId;
      merged = known.merged;
    } else {
      // One machine per agent: the row its BUILT-IN worker paired on (hub-linked workers) is that agent's entry, before
      // any twin by fingerprint (a worker the person paired by hand on the same device stays a machine of its own).
      const held = hubAgentSeams.preferWorkerRow() ? await this.#workerRow(agent.agentId) : undefined;
      const twin =
        held === undefined && hubAgentSeams.mergeByFingerprint()
          ? await this.#pairedTwin(agent.fingerprint)
          : undefined;
      machineId = held ?? twin ?? (await this.#machineIdFor(agent.agentId, hubUrl));
      // The built-in worker's row is the agent itself (capped by the hub like any agent), whatever its id; only a
      // twin by fingerprint is merged.
      merged = held === undefined && twin !== undefined;
    }
    const ownHost = agent.fingerprint !== null && agent.fingerprint === this.#host;
    // Back online (perhaps updated): whether it takes tool calls is asked again.
    const businessId = agent.businessId ?? known?.businessId;
    const hostname = agent.hostname ?? known?.hostname;
    const os = agent.os ?? known?.os;
    const addresses = agent.addresses ?? known?.addresses;
    if (!merged) {
      const columns = {
        name: (agent.name.trim() || agent.agentId).slice(0, 80),
        os: agent.platform,
        fingerprint: agent.fingerprint ?? '',
        // Unknown: none (the built-in worker places none until A5.36; a Sandbox lease would only fail on the device).
        sandboxes: agent.sandboxes ?? false,
        is_hub_host: ownHost,
      };
      const row = await getMachine(this.#db, machineId);
      if (row?.pairedVia === 'hub' && row.publicKey !== null) {
        // The agent's BUILT-IN worker is paired on this row (hub-linked workers): its own report names it, not the
        // offer; only its presence is refreshed, and a level nobody set follows what the hub allows (./hub-levels.ts).
        if (agent.online)
          await this.#db.updateTable('machines').set({ last_seen_at: now }).where('id', '=', machineId).execute();
        await settleCeiling(this.#db, row, row.sandboxes, agent.maxLevel);
      } else if (row === null) {
        const ceiling = startingCeiling(columns.sandboxes, agent.maxLevel);
        await this.#db
          .insertInto('machines')
          .values({
            id: machineId,
            owner_id: this.#owner.userId,
            public_key: null,
            ...columns,
            arch: 'agent',
            tool_host_version: 'agent',
            protocol: '1.2',
            tools: '[]',
            gpu: false,
            enforcement: null,
            // On: the hub already decided this app may use it; its ceiling here still applies: Sandbox when it places
            // sandboxes, else the level the hub allows (at Sandbox it would take no lease; ./hub-levels.ts).
            worker_enabled: true,
            ceiling,
            paired_at: now,
            connected_at: null,
            last_seen_at: now,
            revoked_at: null,
          })
          .execute();
        if (ceiling !== HUB_FIRST_CEILING) await recordHubLevel(this.#db, machineId, null, ceiling);
      } else {
        await this.#db
          .updateTable('machines')
          .set({ ...columns, revoked_at: null, ...(agent.online ? { last_seen_at: now } : {}) })
          .where('id', '=', machineId)
          .execute();
        // A person's level stays; one the hub chose follows it (./hub-levels.ts).
        await settleCeiling(this.#db, row, columns.sandboxes, agent.maxLevel);
      }
    }
    const values = {
      machine_id: machineId,
      merged,
      own_host: ownHost,
      max_level: agent.maxLevel,
      routes: JSON.stringify(agent.routes),
      online: agent.online,
      notes: JSON.stringify(agent.notes ?? []),
      offered_at: now,
      // Kept across a relaunch; a hub that stops saying keeps the last it said (a move is a new value, never a gap).
      ...(agent.businessId === undefined ? {} : { business_id: agent.businessId }),
    };
    await this.#db
      .insertInto('machine_hub_agents')
      .values({ link_id: this.#linkId, agent_id: agent.agentId, ...values })
      .onConflict((conflict) => conflict.columns(['link_id', 'agent_id']).doUpdateSet(values))
      .execute();
    // Accounts phase 5: the machine this hub's agent is, kept by the hub's address for a pairing again. Only its own
    // agent row (`hub-…`): a merged twin, or its built-in worker's row, is found again as it was found the first time.
    if (hubUrl !== undefined && !merged && machineId.startsWith('hub-'))
      await this.#db
        .insertInto('hub_agent_history')
        .values({ hub_url: hubUrl, agent_id: agent.agentId, machine_id: machineId })
        .onConflict((conflict) => conflict.columns(['hub_url', 'agent_id']).doUpdateSet({ machine_id: machineId }))
        .execute();
    this.#remember({
      linkId: this.#linkId,
      agentId: agent.agentId,
      machineId,
      merged,
      own: merged || ownHost,
      maxLevel: agent.maxLevel,
      routes: agent.routes,
      online: agent.online,
      notes: agent.notes ?? [],
      ...(businessId === undefined ? {} : { businessId }),
      name: agent.name,
      ...(agent.relaySlots === undefined ? {} : { relaySlots: agent.relaySlots }),
      // A hub that stops saying keeps the last it said, as with the business.
      ...(hostname === undefined ? {} : { hostname }),
      ...(os === undefined ? {} : { os }),
      ...(addresses === undefined ? {} : { addresses }),
    });
  }

  /** The machine this hub's agent's built-in worker paired on (it holds this link and the agent's id), if any. */
  async #workerRow(agentId: string): Promise<string | undefined> {
    const row = await this.#db
      .selectFrom('machines')
      .select('id')
      .where('autohub_link_id', '=', this.#linkId)
      .where('autohub_device_id', '=', agentId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return row === undefined || this.#byMachine.has(row.id) || this.#claimed(row.id) ? undefined : row.id;
  }

  /** A machine paired here (its own device key, not an agent row) with this fingerprint, if any. */
  async #pairedTwin(fingerprint: string | null): Promise<string | undefined> {
    if (fingerprint === null || fingerprint === '') return undefined;
    const rows = await this.#db
      .selectFrom('machines')
      .select('id')
      .where('fingerprint', '=', fingerprint)
      .where('revoked_at', 'is', null)
      .where('public_key', 'is not', null)
      .orderBy('paired_at')
      .execute();
    return rows.find((row) => !row.id.startsWith('hub-') && !this.#byMachine.has(row.id) && !this.#claimed(row.id))?.id;
  }

  async #retire(entry: HubAgentEntry): Promise<void> {
    await this.#machines.retireHubMachine(entry.machineId, !entry.merged);
    await this.#db
      .deleteFrom('machine_hub_agents')
      .where('link_id', '=', this.#linkId)
      .where('agent_id', '=', entry.agentId)
      .execute();
    this.#forget(entry);
  }

  async #disconnected(): Promise<void> {
    for (const [agentId, entry] of this.#byAgent) {
      const offline = { ...entry, online: false };
      this.#byAgent.set(agentId, offline);
      this.#byMachine.set(entry.machineId, offline);
    }
    for (const settle of this.#asks.values())
      settle({ type: 'lease', leaseId: '', status: 'refused', reason: 'link-down' });
    this.#asks.clear();
    for (const [requestId, settle] of this.#sshAsks)
      settle({ type: 'lease.sshResult', leaseId: '', requestId, ok: false, error: 'link-down' });
    this.#sshAsks.clear();
    this.#slots.releaseAll();
    this.#pool.closeAll();
    for (const pending of this.#queue.splice(0)) pending.reject(new Error('the link to AutoHUB dropped'));
    // A terminal has no road left either: it ends, as its lease does.
    for (const term of [...this.#terms.values()])
      this.#endTerm(term, { exitCode: null, exitSignal: null, reason: 'lease-closed', error: 'link-down' });
    // A relayed lease has no road left: it ends (the hub ends its side with the link).
    for (const leaseId of [...this.#relays.keys()]) {
      this.#relays.get(leaseId)?.close();
      this.#relays.delete(leaseId);
      await this.#machines.endLease(leaseId, this.#owner, 'disconnected').catch(() => undefined);
    }
  }

  #onLease(frame: AppLinkLeaseFrame): void {
    const ask = this.#asks.get(frame.leaseId);
    if (ask !== undefined) {
      this.#asks.delete(frame.leaseId);
      if (frame.status !== 'granted') this.#asked.delete(frame.leaseId);
      if (frame.status === 'granted' && frame.route === 'relay') this.#early.set(frame.leaseId, []);
      ask(frame);
      return;
    }
    if (frame.status === 'closed') {
      // 4b: never a lease this link's hub was not asked for (another hub's, or one it made up).
      if (!this.#asked.has(frame.leaseId) && hubAgentSeams.closesOwnLeases()) return;
      this.#asked.delete(frame.leaseId);
      // The hub ended it (the opt-in withdrawn, the agent gone, a person revoked it, its kill switch): it ends here at
      // once. On the LAN road this is the ONLY end: the hub cannot cut the agent's own connection to this app.
      if (this.#lanLeases.has(frame.leaseId) && !hubAgentSeams.endOnHubClose()) return;
      this.#closedWhy.set(frame.leaseId, frame.reason);
      if (this.#closedWhy.size > 256) this.#closedWhy.delete(this.#closedWhy.keys().next().value ?? '');
      this.#slots.release(frame.leaseId);
      this.#pool.ended(frame.leaseId);
      this.#lanLeases.delete(frame.leaseId);
      this.#relays.get(frame.leaseId)?.close();
      this.#relays.delete(frame.leaseId);
      for (const term of [...this.#terms.values()])
        if (term.leaseId === frame.leaseId)
          this.#endTerm(term, { exitCode: null, exitSignal: null, reason: 'lease-closed' });
      for (const [requestId, settle] of this.#sshAsks) {
        if (this.#sshLeaseOf.get(requestId) !== frame.leaseId) continue;
        this.#sshAsks.delete(requestId);
        settle({
          type: 'lease.sshResult',
          leaseId: frame.leaseId,
          requestId,
          ok: false,
          error: `lease-closed:${frame.reason}`,
        });
      }
      void this.#machines.endLease(frame.leaseId, this.#owner, 'revoked').catch((error: unknown) => {
        this.#log.warn({ err: error, leaseId: frame.leaseId }, 'machines: a lease the hub closed did not end here');
      });
    }
  }

  /** One item up (queued; batched with the others waiting; resolves once its batch went). */
  #up(item: AppLinkUpItem): Promise<void> {
    if (this.#send === null)
      return Promise.reject(new MachineRefusal('offline', 'The app is not connected to AutoHUB.'));
    return new Promise<void>((resolve, reject) => {
      this.#queue.push({ item, resolve, reject });
      void this.#flush();
    });
  }

  async #flush(): Promise<void> {
    if (this.#flushing) return;
    this.#flushing = true;
    try {
      while (this.#queue.length > 0) {
        const batch = this.#queue.splice(0, UP_BATCH);
        const send = this.#send;
        try {
          if (send === null) throw new Error('the link to AutoHUB dropped');
          await send(batch.map((pending) => pending.item));
          for (const pending of batch) pending.resolve();
        } catch (error) {
          for (const pending of batch) pending.reject(error);
        }
      }
    } finally {
      this.#flushing = false;
    }
  }

  #ask(open: Extract<AppLinkUpItem, { type: 'lease.open' }>): Promise<AppLinkLeaseFrame> {
    // Asked again after a busy close (the same lease id): what the hub said of the last attempt no longer stands.
    this.#closedWhy.delete(open.leaseId);
    this.#asked.add(open.leaseId);
    return new Promise<AppLinkLeaseFrame>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#asks.delete(open.leaseId);
        reject(new MachineRefusal('offline', 'AutoHUB did not answer the lease.'));
      }, hubAgentSeams.grantTimeoutMs());
      this.#asks.set(open.leaseId, (frame) => {
        clearTimeout(timer);
        resolve(frame);
      });
      this.#up(open).catch((error: unknown) => {
        clearTimeout(timer);
        this.#asks.delete(open.leaseId);
        reject(error instanceof MachineRefusal ? error : new MachineRefusal('offline', 'AutoHUB could not be asked.'));
      });
    });
  }

  #close(leaseId: string, reason: AppLinkLeaseClose['reason']): void {
    this.#asked.delete(leaseId);
    this.#slots.release(leaseId);
    this.#pool.ended(leaseId);
    this.#relays.get(leaseId)?.close();
    this.#relays.delete(leaseId);
    this.#lanLeases.delete(leaseId);
    this.#early.delete(leaseId);
    if (this.#send !== null) void this.#up({ type: 'lease.close', leaseId, reason }).catch(() => undefined);
  }

  /**
   * A lease on an agent for a TOOL session: the hub's yes first, then the road (./service.ts `startLease` calls it).
   * The LAN when the hub offers it and this app's gateway serves (the app's own code, bound to this entry, named in
   * `lease.open.gateway`), else the relay.
   */
  async lease(input: {
    readonly leaseId: string;
    readonly machineId: string;
    readonly level: MachineLevel;
    readonly sessionId: string | null;
    readonly signal?: AbortSignal;
    /** Hears that the lease waits for a free relay slot on the machine (said once). */
    readonly onWaiting?: (note: string) => void;
  }): Promise<HubLease> {
    const entry = this.#leasable(input.machineId);
    const gateway = entry.routes.includes('lan-tool-host') ? this.#gateway() : null;
    // A relayed lease holds one of the machine's relay slots while it lives; with none free it waits (./hub-slots.ts).
    return withRelaySlot({
      slots: this.#slots,
      machineId: input.machineId,
      machineName: nameOf(entry),
      leaseId: input.leaseId,
      relayed: gateway === null && hubAgentSeams.queueForSlots(),
      max: entry.relaySlots ?? APP_LINK_DEFAULT_RELAY_SLOTS,
      wait: { waitMs: hubAgentSeams.slotWaitMs(), retryMs: hubAgentSeams.slotRetryMs() },
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(input.onWaiting === undefined ? {} : { onWaiting: input.onWaiting }),
      attempt: () => this.#leaseOnce(input, entry, gateway),
    });
  }

  async #leaseOnce(
    input: {
      readonly leaseId: string;
      readonly machineId: string;
      readonly level: MachineLevel;
      readonly sessionId: string | null;
      readonly signal?: AbortSignal;
    },
    entry: HubAgentEntry,
    gateway: GatewayOffer | null,
  ): Promise<HubLease> {
    if (gateway === null && !entry.routes.includes('relay')) {
      throw new MachineRefusal(
        entry.routes.includes('lan-tool-host') ? 'offline' : 'unsupported',
        entry.routes.includes('lan-tool-host')
          ? 'AutoHUB reaches this agent on the LAN only, and this app’s worker gateway is not serving.'
          : 'A tool session needs the agent’s tool-host; AutoHUB offered SSH only.',
      );
    }
    let named: AppLinkLeaseGateway | undefined;
    // Before the hub is asked: its code may pair the agent again before the grant arrives (./lan-road.ts).
    const before = lanRoadSnapshot(this.#machines, input.machineId);
    if (gateway !== null) {
      // The APP's own one-time code, bound to this agent's entry before the hub is asked, so the dial finds it.
      named = { ...gateway, pairingCode: newPairingCode() };
      await vouchPairingCode(this.#db, this.#owner.userId, input.machineId, named.pairingCode, this.#now());
    }
    const granted = await this.#granted(
      {
        type: 'lease.open',
        leaseId: input.leaseId,
        agentId: entry.agentId,
        level: input.level,
        projectId: null,
        sessionId: input.sessionId,
        ...(named === undefined ? {} : { gateway: named }),
      },
      input.level,
      named === undefined ? 'relay' : 'lan-tool-host',
      entry,
    );
    if (
      !entry.routes.includes(granted.route) ||
      granted.route === 'ssh' ||
      (granted.route === 'lan-tool-host' &&
        (named === undefined || (granted.pairingCode !== undefined && granted.pairingCode !== named.pairingCode)))
    ) {
      this.#close(input.leaseId, 'failed');
      throw new MachineRefusal('forbidden', 'AutoHUB granted a road this app did not ask for.');
    }
    const link = await this.#road(input.leaseId, input.machineId, granted.route, before, input.signal);
    return {
      level: granted.level,
      link,
      road: granted.route,
      done: (reason) => {
        this.#close(input.leaseId, reason);
      },
    };
  }

  /**
   * The person's relay slots for an agent (its machine settings): sent to the hub, which keeps the setting and offers
   * the machine again with it. Only a hub that knows machine slots takes it (its offer carries `relaySlots`).
   */
  async setRelaySlots(machineId: string, relaySlots: number): Promise<void> {
    const entry = this.#byMachine.get(machineId);
    if (entry === undefined) throw new MachineRefusal('not_found', 'No such machine.');
    if (entry.relaySlots === undefined)
      throw new MachineRefusal('unsupported', 'This AutoHUB does not take relay slots per machine yet; update it.');
    if (!relaySlotsOk(relaySlots))
      throw new MachineRefusal('unsupported', 'Relay slots are a whole number from 1 to 64.');
    await this.#up({ type: 'machine.settings', agentId: entry.agentId, relaySlots });
    // Shown at once; the hub's next offer says what it kept (it refuses a person who may not manage the machine).
    this.#remember({ ...entry, relaySlots });
  }

  #leasable(machineId: string): HubAgentEntry {
    const entry = this.#byMachine.get(machineId);
    if (entry === undefined) throw new MachineRefusal('not_found', 'No such machine.');
    if (this.#send === null) throw new MachineRefusal('offline', 'The app is not connected to AutoHUB.');
    if (!entry.online) throw new MachineRefusal('offline', 'AutoHUB says the agent is offline.');
    return entry;
  }

  /** Asks the hub for `open` and answers its grant (refusals refuse; a level above the one asked is refused too). */
  async #granted(
    open: Extract<AppLinkUpItem, { type: 'lease.open' }>,
    asked: MachineLevel,
    mutantRoute: LeaseRoad,
    entry: HubAgentEntry,
  ): Promise<Extract<AppLinkLeaseFrame, { status: 'granted' }>> {
    let granted: Extract<AppLinkLeaseFrame, { status: 'granted' }>;
    if (hubAgentSeams.awaitHubGrant()) {
      const answer = await this.#ask(open);
      // The machine's relay slots are all taken at the hub (holders besides this app): waited on, said as such.
      if (answer.status !== 'granted' && (answer.reason === APP_LINK_BUSY_REASON || answer.reason === 'too-many')) {
        const max = answer.slots?.max ?? entry.relaySlots ?? APP_LINK_DEFAULT_RELAY_SLOTS;
        throw new HubBusy(nameOf(entry), answer.slots?.open ?? max, max);
      }
      if (answer.status !== 'granted') {
        throw new MachineRefusal(
          answer.reason === 'link-down' ? 'offline' : 'forbidden',
          `AutoHUB refused the lease (${answer.reason}).`,
        );
      }
      granted = answer;
    } else {
      // The mutant: the offer taken as a yes.
      this.#asked.add(open.leaseId);
      granted = { type: 'lease', leaseId: open.leaseId, status: 'granted', level: open.level, route: mutantRoute };
    }
    if (!levelWithin(granted.level, asked)) {
      this.#close(open.leaseId, 'failed');
      throw new MachineRefusal('forbidden', 'AutoHUB granted a level this app did not ask for.');
    }
    return granted;
  }

  /**
   * One command over the agent's reverse-tunnel SSH (shells, files, services, machine settings): a Full lease asked
   * of the hub first (`leaseId`, the caller's lease row), then `lease.ssh`, answered by `lease.sshResult`. The lease is
   * closed when the command is done. A command the hub refuses, or one whose lease it closes, answers a refusal.
   */
  async ssh(input: SshInput & { readonly leaseId: string; readonly machineId: string }): Promise<SshOutcome> {
    const entry = this.#leasable(input.machineId);
    if (!entry.routes.includes('ssh'))
      throw new MachineRefusal('unsupported', 'AutoHUB offers no SSH road to this agent.');
    // A hub that knows SSH-only leases and stopping one command: every command shares the machine's pooled lease.
    if (entry.relaySlots !== undefined && hubAgentSeams.poolShells()) return this.#pool.run(input.machineId, input);
    const lease = await this.sshLease(input);
    try {
      return await lease.run(input);
    } finally {
      lease.close();
    }
  }

  /**
   * A Full lease over the agent's SSH held for a run of commands (copy_files' shell road): asked of the hub ONCE, then
   * any number of `lease.ssh` on it, closed by `close`. The hub ending it (a revoke, its kill switch) fails what runs.
   */
  async sshLease(input: {
    readonly leaseId: string;
    readonly machineId: string;
    readonly signal?: AbortSignal;
    readonly onWaiting?: (note: string) => void;
  }): Promise<HubSshLease> {
    const entry = this.#leasable(input.machineId);
    if (!entry.routes.includes('ssh'))
      throw new MachineRefusal('unsupported', 'AutoHUB offers no SSH road to this agent.');
    // A hub that knows machine slots opens no relay for an SSH-only lease; an older one relays it (a slot held).
    const knowsSlots = entry.relaySlots !== undefined;
    if (hubAgentSeams.sshNeedsLease()) {
      await withRelaySlot({
        slots: this.#slots,
        machineId: input.machineId,
        machineName: nameOf(entry),
        leaseId: input.leaseId,
        relayed: !knowsSlots && hubAgentSeams.queueForSlots(),
        max: APP_LINK_DEFAULT_RELAY_SLOTS,
        wait: { waitMs: hubAgentSeams.slotWaitMs(), retryMs: hubAgentSeams.slotRetryMs() },
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(input.onWaiting === undefined ? {} : { onWaiting: input.onWaiting }),
        attempt: () =>
          this.#granted(
            {
              type: 'lease.open',
              leaseId: input.leaseId,
              agentId: entry.agentId,
              level: 'full',
              projectId: null,
              sessionId: null,
              ...(knowsSlots ? { road: 'ssh' as const } : {}),
            },
            'full',
            'relay',
            entry,
          ),
      });
      // An SSH lease runs no tool session: what its relay carries (an older hub's) is not read.
      this.#early.delete(input.leaseId);
    }
    let closed = false;
    return {
      run: (command) => this.#sshRun(input.leaseId, command, entry),
      close: () => {
        if (closed) return;
        closed = true;
        this.#close(input.leaseId, 'done');
      },
    };
  }

  /** One `lease.ssh` on a granted lease, answered by its `lease.sshResult`; Stop closes the lease (that stops it). */
  async #sshRun(leaseId: string, input: SshInput, entry: HubAgentEntry): Promise<SshOutcome> {
    const timeoutMs = Math.min(input.timeoutMs ?? APP_LINK_SSH_DEFAULT_MS, APP_LINK_SSH_MAX_MS);
    const requestId = randomUUID();
    if (input.onOutput !== undefined && this.#capabilities.includes('sshOutputStream'))
      this.#sshLive.set(requestId, { leaseId, seq: 0, onOutput: input.onOutput });
    try {
      const answer = await new Promise<AppLinkLeaseSshResultFrame>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.#sshAsks.delete(requestId);
          reject(new MachineRefusal('offline', 'AutoHUB did not answer the command.'));
        }, timeoutMs + 15_000);
        const abort = () => {
          clearTimeout(timer);
          this.#sshAsks.delete(requestId);
          // A hub that knows machine slots stops this one command (the lease may carry others); an older one stops
          // it only with its lease.
          if (entry.relaySlots !== undefined)
            void this.#up({ type: 'lease.ssh.cancel', leaseId, requestId }).catch(() => undefined);
          else this.#close(leaseId, 'cancelled');
          reject(new MachineRefusal('offline', 'The command was stopped.'));
        };
        input.signal?.addEventListener('abort', abort, { once: true });
        this.#sshLeaseOf.set(requestId, leaseId);
        this.#sshAsks.set(requestId, (frame) => {
          clearTimeout(timer);
          input.signal?.removeEventListener('abort', abort);
          resolve(frame);
        });
        this.#up({ type: 'lease.ssh', leaseId, requestId, command: input.command, timeoutMs }).catch(
          (error: unknown) => {
            clearTimeout(timer);
            this.#sshAsks.delete(requestId);
            reject(
              error instanceof MachineRefusal ? error : new MachineRefusal('offline', 'AutoHUB could not be asked.'),
            );
          },
        );
      });
      if (!answer.ok) {
        const reason = answer.error ?? 'failed';
        const closed = /^lease-closed(?::(.+))?$/.exec(reason);
        if (closed !== null) throw closedRefusal(nameOf(entry), closed[1] ?? this.#closedWhy.get(leaseId) ?? null);
        throw new MachineRefusal(
          reason === 'link-down' ? 'offline' : reason === 'needs-full' ? 'level' : 'forbidden',
          `AutoHUB did not run the command (${reason}).`,
        );
      }
      return {
        exitCode: answer.exitCode ?? null,
        exitSignal: answer.exitSignal ?? null,
        output: answer.output ?? '',
        truncated: answer.truncated ?? false,
        ms: answer.ms ?? 0,
        killedBy: answer.killedBy ?? null,
      };
    } finally {
      this.#sshLeaseOf.delete(requestId);
      this.#sshLive.delete(requestId);
    }
  }

  /**
   * An interactive terminal over the agent's reverse-tunnel SSH (cc232): a Full lease asked of the hub first
   * (`leaseId`, the caller's lease row), then `lease.term.open`, answered `lease.term`. The lease lives while the
   * terminal does and is closed when it ends. Refused unless the hub offers the agent's SSH and agreed
   * `leaseTerminals`.
   */
  async terminal(input: {
    readonly leaseId: string;
    readonly machineId: string;
    readonly cols: number;
    readonly rows: number;
    readonly command?: string;
  }): Promise<HubTerminal> {
    const entry = this.#leasable(input.machineId);
    if (!entry.routes.includes('ssh'))
      throw new MachineRefusal('unsupported', 'AutoHUB offers no SSH road to this agent.');
    if (!this.#capabilities.includes('leaseTerminals'))
      throw new MachineRefusal('unsupported', 'This AutoHUB does not open interactive terminals yet.');
    if (
      [...this.#terms.values()].filter((term) => term.leaseId === input.leaseId).length >= APP_LINK_MAX_TERMS_PER_LEASE
    )
      throw new MachineRefusal('forbidden', 'That lease holds as many terminals as it may.');
    if (hubAgentSeams.sshNeedsLease()) {
      await this.#granted(
        {
          type: 'lease.open',
          leaseId: input.leaseId,
          agentId: entry.agentId,
          level: 'full',
          projectId: null,
          sessionId: null,
          // SSH only: a hub that knows machine slots opens no relay for it.
          ...(entry.relaySlots === undefined ? {} : { road: 'ssh' as const }),
        },
        'full',
        'relay',
        entry,
      );
      this.#early.delete(input.leaseId);
    }
    const termId = randomUUID();
    let finish: (exit: HubTerminalExit) => void = () => undefined;
    const exited = new Promise<HubTerminalExit>((resolve) => {
      finish = resolve;
    });
    const state: TermState = {
      leaseId: input.leaseId,
      termId,
      outSeq: 0,
      inSeq: 0,
      backlog: [],
      listeners: [],
      opened: null,
      finish,
      done: false,
    };
    const key = `${input.leaseId}\u0000${termId}`;
    this.#terms.set(key, state);
    // The terminal's lease ends with it.
    void exited.then(() => {
      this.#terms.delete(key);
      this.#close(input.leaseId, 'done');
    });
    try {
      const answer = await new Promise<Extract<AppLinkLeaseTermDownFrame, { type: 'lease.term' }>>(
        (resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new MachineRefusal('offline', 'AutoHUB did not open the terminal.'));
          }, hubAgentSeams.grantTimeoutMs());
          state.opened = (frame) => {
            clearTimeout(timer);
            resolve(frame);
          };
          this.#up({
            type: 'lease.term.open',
            leaseId: input.leaseId,
            termId,
            cols: input.cols,
            rows: input.rows,
            ...(input.command === undefined ? {} : { command: input.command }),
          }).catch((error: unknown) => {
            clearTimeout(timer);
            reject(
              error instanceof MachineRefusal ? error : new MachineRefusal('offline', 'AutoHUB could not be asked.'),
            );
          });
        },
      );
      state.opened = null;
      if (answer.status === 'refused') {
        throw new MachineRefusal(
          answer.reason === 'needs-full' ? 'level' : answer.reason === 'offline' ? 'offline' : 'forbidden',
          `AutoHUB did not open the terminal (${answer.reason}).`,
        );
      }
    } catch (error) {
      this.#endTerm(state, { exitCode: null, exitSignal: null, reason: 'error', error: 'not opened' }, false);
      throw error;
    }
    const send = (item: AppLinkUpItem): Promise<void> =>
      state.done ? Promise.reject(new MachineRefusal('offline', 'The terminal has ended.')) : this.#up(item);
    return {
      leaseId: input.leaseId,
      termId,
      exited,
      onOutput: (listener) => {
        for (const bytes of state.backlog) listener(bytes);
        state.listeners.push(listener);
      },
      input: async (data) => {
        const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
        for (let at = 0; at < bytes.byteLength; at += APP_LINK_TERM_CHUNK_BYTES) {
          state.inSeq += 1;
          const chunk = bytes.subarray(at, at + APP_LINK_TERM_CHUNK_BYTES);
          await send({
            type: 'lease.term.input',
            leaseId: input.leaseId,
            termId,
            seq: state.inSeq,
            data: Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString('base64'),
          });
        }
      },
      resize: (cols, rows) => send({ type: 'lease.term.resize', leaseId: input.leaseId, termId, cols, rows }),
      close: async () => {
        if (!state.done) {
          await this.#up({ type: 'lease.term.close', leaseId: input.leaseId, termId }).catch(() => undefined);
          // The hub answers with the exit; a hub that does not, within the grant's time, is ended here.
          const timer = setTimeout(() => {
            this.#endTerm(state, { exitCode: null, exitSignal: null, reason: 'closed' }, false);
          }, hubAgentSeams.grantTimeoutMs());
          void exited.then(() => {
            clearTimeout(timer);
          });
        }
        return exited;
      },
    };
  }

  #onTerm(frame: AppLinkLeaseTermDownFrame): void {
    const state = this.#terms.get(`${frame.leaseId}\u0000${frame.termId}`);
    if (state === undefined || state.done) return;
    const check = checkLeaseTermDownFrame(frame, state.outSeq);
    if (!check.ok) {
      this.#log.warn({ problem: check.message, leaseId: frame.leaseId }, 'machines: the hub sent a bad terminal frame');
      this.#endTerm(state, {
        exitCode: null,
        exitSignal: null,
        reason: 'error',
        error: `${check.code}: ${check.message}`,
      });
      return;
    }
    switch (frame.type) {
      case 'lease.term':
        state.opened?.(frame);
        return;
      case 'lease.term.output': {
        state.outSeq = frame.seq;
        const bytes = new Uint8Array(Buffer.from(frame.data, 'base64'));
        if (state.listeners.length === 0) state.backlog.push(bytes);
        for (const listener of state.listeners) listener(bytes);
        return;
      }
      case 'lease.term.exit':
        this.#endTerm(
          state,
          {
            exitCode: frame.exitCode,
            exitSignal: frame.exitSignal,
            reason: frame.reason,
            ...(frame.error === undefined ? {} : { error: frame.error }),
          },
          false,
        );
        return;
    }
  }

  /** Ends a terminal here once (`tell`: the hub is told to hang it up, for an end the hub did not send). */
  #endTerm(state: TermState, exit: HubTerminalExit, tell = true): void {
    if (state.done) return;
    state.done = true;
    if (tell && this.#send !== null)
      void this.#up({ type: 'lease.term.close', leaseId: state.leaseId, termId: state.termId }).catch(() => undefined);
    state.finish(exit);
  }

  async #road(
    leaseId: string,
    machineId: string,
    route: LeaseRoad,
    before: LanRoadSnapshot,
    signal?: AbortSignal,
  ): Promise<WorkerLink> {
    const timeout = hubAgentSeams.connectTimeoutMs();
    switch (route) {
      case 'relay': {
        const socket = new RelaySocket(leaseId, (frame: AppLinkToolHostFrame) => this.#up(frame));
        const link = new WorkerLink();
        link.attach(socket, RELAYED_AGENT_PEER);
        this.#relays.set(leaseId, socket);
        for (const frame of this.#early.get(leaseId) ?? []) socket.receive(frame);
        this.#early.delete(leaseId);
        socket.onClose(() => {
          if (this.#relays.get(leaseId) === socket) this.#relays.delete(leaseId);
          if (socket.problem !== null)
            this.#log.warn({ leaseId, problem: socket.problem }, 'machines: the relay closed');
        });
        // The agent may refuse the relay (all its slots taken): the hub closes the lease, said as busy at once.
        if (!(await waitFor(() => link.connected || this.#closedWhy.has(leaseId), timeout, signal))) {
          this.#close(leaseId, signal?.aborted === true ? 'cancelled' : 'failed');
          throw signal?.aborted === true
            ? new MachineCallEnded('cancelled_by_person', callEndedMessage('cancelled_by_person', machineId))
            : new MachineRefusal('offline', 'The agent did not answer through AutoHUB.');
        }
        const why = this.#closedWhy.get(leaseId);
        if (!link.connected && why !== undefined) {
          const entry = this.#byMachine.get(machineId);
          throw closedRefusal(entry === undefined ? machineId : nameOf(entry), why, entry?.relaySlots);
        }
        return link;
      }
      case 'lan-tool-host': {
        // The agent dials this app's worker gateway with the app's code: its session waits for THAT connection, not
        // the one the code's re-pair drops (./lan-road.ts); an agent that leaves the code unused keeps its own.
        this.#lanLeases.add(leaseId);
        const ok = hubAgentSeams.awaitCodesConnection()
          ? await lanConnection(this.#machines, machineId, before, {
              timeoutMs: timeout,
              graceMs: hubAgentSeams.lanCodeGraceMs(),
              signal,
            })
          : await waitFor(() => this.#machines.linkOf(machineId)?.connected === true, timeout, signal);
        const link = this.#machines.linkOf(machineId);
        if (!ok || link === undefined || !this.#lanLeases.has(leaseId)) {
          this.#close(leaseId, signal?.aborted === true ? 'cancelled' : 'failed');
          throw signal?.aborted === true
            ? new MachineCallEnded('cancelled_by_person', callEndedMessage('cancelled_by_person', machineId))
            : new MachineRefusal('offline', 'The agent did not dial this app’s worker gateway.');
        }
        return link;
      }
    }
  }
}

type Down = Parameters<LinkHubAgents['onFrame']>[0];

/**
 * Every paired hub's agents behind one port (accounts phase 4b): one `LinkHubAgents` per link, fed by that link's
 * runner (`connect`, `onFrame`, `forget` name it; the first link's when they do not, as before 4b). A call on a
 * machine goes to the link whose agent it is; one no link holds is answered by the first link's (its refusal).
 */
export class HubAgents implements HubMachinesPort {
  readonly #options: HubAgentsOptions;
  readonly #links = new Map<string, LinkHubAgents>();

  constructor(options: HubAgentsOptions) {
    this.#options = options;
  }

  #of(linkId: string): LinkHubAgents {
    const id = hubAgentSeams.framesByLink() ? linkId : FIRST_HUB_LINK;
    let link = this.#links.get(id);
    if (link === undefined) {
      link = new LinkHubAgents({
        ...this.#options,
        linkId: id,
        claimed: (machineId) => [...this.#links].some(([other, agents]) => other !== id && agents.has(machineId)),
      });
      this.#links.set(id, link);
    }
    return link;
  }

  /** The link whose agent the machine is, else the first link's (it refuses a machine it does not hold). */
  #on(machineId: string): LinkHubAgents {
    for (const link of this.#links.values()) if (link.has(machineId)) return link;
    return this.#of(FIRST_HUB_LINK);
  }

  /** What the last launch kept, per link, offline until each hub speaks again. */
  async load(): Promise<void> {
    const links = await this.#options.db.selectFrom('machine_hub_agents').select('link_id').distinct().execute();
    for (const { link_id } of links) await this.#of(link_id).load();
  }

  roadOf(leaseId: string): LeaseRoad | undefined {
    for (const link of this.#links.values()) {
      const road = link.roadOf(leaseId);
      if (road !== undefined) return road;
    }
    return undefined;
  }

  /** Every agent every hub offers now. */
  entries(): readonly HubAgentEntry[] {
    return [...this.#links.values()].flatMap((link) => link.entries());
  }

  entry(machineId: string): HubAgentEntry | undefined {
    return this.#on(machineId).entry(machineId);
  }

  capOf(machineId: string): ReturnType<HubMachinesPort['capOf']> {
    return this.#on(machineId).capOf(machineId);
  }

  notesOf(machineId: string): readonly MachineNote[] | undefined {
    return this.#on(machineId).notesOf(machineId);
  }

  /** The way up of the link `linkId` while it is connected (null: it dropped), and what it agreed with its hub. */
  connect(
    send: ((items: readonly AppLinkUpItem[]) => Promise<void>) | null,
    capabilities?: readonly AppLinkCapability[],
    linkId: string = FIRST_HUB_LINK,
  ): void {
    this.#of(linkId).connect(send, capabilities);
  }

  /** One of the L.20 frames down, from the hub of the link `linkId`: it reaches that link's agents only. */
  onFrame(frame: Down, linkId: string = FIRST_HUB_LINK): void {
    this.#of(linkId).onFrame(frame);
  }

  /** The machine the agent `agentId` of the link `linkId` is, while that hub offers it (never another link's). */
  machineIdOf(agentId: string, linkId: string = FIRST_HUB_LINK): string | undefined {
    return this.#links.get(hubAgentSeams.framesByLink() ? linkId : FIRST_HUB_LINK)?.machineIdOf(agentId);
  }

  /** Resolves once the frames the link `linkId` already handed over are applied (its agents are in). */
  settled(linkId: string = FIRST_HUB_LINK): Promise<void> {
    return this.#links.get(hubAgentSeams.framesByLink() ? linkId : FIRST_HUB_LINK)?.settled() ?? Promise.resolve();
  }

  /** The link `linkId` was unlinked (or its hub ended it): its agents leave the list, their leases end; no other's. */
  async forget(linkId: string = FIRST_HUB_LINK): Promise<void> {
    await this.#of(linkId).forget();
    if (linkId !== FIRST_HUB_LINK) this.#links.delete(linkId);
  }

  lease(input: Parameters<LinkHubAgents['lease']>[0]): Promise<HubLease> {
    return this.#on(input.machineId).lease(input);
  }

  setRelaySlots(machineId: string, relaySlots: number): Promise<void> {
    return this.#on(machineId).setRelaySlots(machineId, relaySlots);
  }

  ssh(input: Parameters<LinkHubAgents['ssh']>[0]): Promise<SshOutcome> {
    return this.#on(input.machineId).ssh(input);
  }

  sshLease(input: Parameters<LinkHubAgents['sshLease']>[0]): ReturnType<LinkHubAgents['sshLease']> {
    return this.#on(input.machineId).sshLease(input);
  }

  terminal(input: Parameters<LinkHubAgents['terminal']>[0]): ReturnType<LinkHubAgents['terminal']> {
    return this.#on(input.machineId).terminal(input);
  }
}

/** An agent's name for a sentence (the hub's, its hostname, else its machine id). */
function nameOf(entry: HubAgentEntry): string {
  return entry.name ?? entry.hostname ?? entry.machineId;
}

/**
 * Why the hub closed a lease, said as what it is (never a bare "lease-closed"): the machine busy (its relay slots all
 * taken: `too-many` from the agent, `busy` from the hub), the kill switch, the machine switched off or gone.
 */
export function closedRefusal(machineName: string, reason: string | null, relaySlots?: number): MachineRefusal {
  switch (reason) {
    case 'too-many':
    case APP_LINK_BUSY_REASON: {
      const max = relaySlots ?? APP_LINK_DEFAULT_RELAY_SLOTS;
      return new HubBusy(machineName, max, max);
    }
    case 'killed':
      return new MachineRefusal('unavailable', `AutoHUB’s kill switch ended the lease on ${machineName}.`);
    case 'opt-in-off':
      return new MachineRefusal('unavailable', `${machineName} was switched off as a Cuck Code worker at AutoHUB.`);
    case 'agent-offline':
      return new MachineRefusal('offline', `${machineName} went offline at AutoHUB.`);
    case null:
      return new MachineRefusal('unavailable', `AutoHUB closed the lease on ${machineName}.`);
    default:
      return new MachineRefusal('unavailable', `AutoHUB closed the lease on ${machineName} (${reason}).`);
  }
}
