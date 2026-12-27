/**
 * Hub-linked workers, the app's half (capability `hubWorkers`; the wire and its guarantees:
 * packages/sdk/src/hub/app-link/hub-workers.ts; docs/architecture/devices-and-credentials.md § Hub-linked workers).
 * The linked AutoHUB pairs its agents' BUILT-IN workers here without a person pasting a code per agent:
 *
 *  - `pairingCode`: a single-use code bound to one agent (./pairing.ts `createHubPairingCode`), plus where to dial
 *    (this app's worker gateway) and the certificate fingerprint the worker pins. Refused while workers are not
 *    accepted (`not-accepting`: Accept workers off, the person's own switch, or this hub's workers stopped), when the
 *    gateway has no address (`gateway-down`), or past the live-code cap (`rate_limited`). With 2.4's `hubWorkerTunnel`
 *    agreed (ledger A5.38) the answer names `routes`: `['lan', 'hub']` with the gateway's URL, or `['hub']` with the
 *    certificate's hub-only URL when the gateway has no address (no `gateway-down` then: the worker reaches the tunnel
 *    door through AutoHUB). Without the capability the answer is exactly the 2.3 one.
 *  - `status`: per agent, from the strongest fact down (connected, pairing, refused, offline, not paired).
 *  - `stopLink` / `resumeLink` (`workers.stop` / `workers.resume`): a hub stops and resumes only its OWN workers.
 *
 * Every code stays out of the logs and the events: only its SHA-256 is stored, and nothing here logs a request's or
 * an answer's body. The hub's person is named in the log line of a stop or a resume (`actor`).
 *
 * Accounts phase 4b: `pairingCode` and `status` act for the hub of the link they came on (its agents: an agent id is
 * that hub's, ./pairing.ts), and its own worker tunnels decide its routes. Every hub, the primary included, stops and
 * resumes only its OWN workers (`stopLink`, `resumeLink`; 2026-12-05, the primary's 2026-12-06): that hub's live
 * codes end, the leases on its agents and their built-in workers end (`killed`), its built-in workers' sockets close
 * and are refused at connect, no lease opens on its machines and it gets no code, until it resumes. Never another
 * hub's worker, never the person's own, never Accept workers: that switch (off: every worker stops) is the person's,
 * in Settings › Machines (./module.ts › updateWorkerGateway). Kept in `machine_hub_worker_stops` (./migrations/0015),
 * so a stop survives a relaunch.
 */
import { viaHubUrl } from '../../../packages/sdk/src/hub/app-link/worker-tunnel.ts';
import {
  APP_LINK_HUB_WORKER_MAX_STATUS,
  type AppLinkHubWorkerError,
  type AppLinkHubWorkerPairingCode,
  type AppLinkHubWorkerReason,
  type AppLinkHubWorkerStatus,
  type AppLinkHubWorkersStatus,
  type AppLinkHubWorkersStopped,
} from '../../../packages/sdk/src/hub/app-link/hub-workers.ts';
import { FIRST_HUB_LINK } from './hub-agents.ts';
import { createHubPairingCode, PairingRefused } from './pairing.ts';
import { logEvent, toMachine, type MachineRecord, type MachinesDb } from './repo.ts';
import type { Actor, MachinesService } from './service.ts';

/** A refusal answered to the hub as the reply's error code. */
export class HubWorkerRefusal extends Error {
  override readonly name = 'HubWorkerRefusal';
  readonly code: AppLinkHubWorkerError;
  constructor(code: AppLinkHubWorkerError, message: string) {
    super(message);
    this.code = code;
  }
}

export interface HubWorkersOptions {
  readonly db: MachinesDb;
  readonly machines: MachinesService;
  readonly now: () => Date;
  /** The app's person: the owner of every built-in worker the hub pairs (they linked the hub). */
  readonly ownerId: string;
  /** Whether workers are accepted (the person's "Accept workers" switch; off stops every worker, every hub's). */
  readonly accepting: () => boolean;
  /**
   * Unused: no hub turns Accept workers on or off (2026-12-06: the primary hub's stop is its own workers' too).
   * Still accepted so a caller that passes it type-checks.
   */
  readonly setAccepting?: (on: boolean) => Promise<void>;
  /** Where a worker dials and the fingerprint it pins, while the gateway serves; null otherwise. */
  readonly gateway: () => { readonly url: string; readonly fingerprint: string } | null;
  /**
   * 2.4: whether the link `linkId` agreed `hubWorkerTunnel` (a worker may reach the tunnel door through that hub),
   * and the certificate fingerprint it pins then (the gateway's, listening or not). Absent: never (the 2.3 answer).
   */
  readonly tunnel?: (linkId: string) => { readonly fingerprint: string } | null;
  readonly log: { info(details: object, message: string): void };
}

const REASONS: readonly string[] = [
  'stopped',
  'disabled',
  'revoked',
  'code-expired',
  'key-in-use',
  'bad-signature',
  'not-accepting',
] satisfies readonly AppLinkHubWorkerReason[];
const reasonOf = (value: string | null): AppLinkHubWorkerReason | null =>
  value !== null && REASONS.includes(value) ? (value as AppLinkHubWorkerReason) : null;

interface CodeFacts {
  readonly live: boolean;
  readonly expiredUnused: boolean;
  readonly refused: AppLinkHubWorkerReason | null;
}

export class HubWorkers {
  readonly #options: HubWorkersOptions;
  /** The hubs (links) that stopped their own workers (`stopLink`). */
  readonly #stoppedLinks = new Set<string>();

  constructor(options: HubWorkersOptions) {
    this.#options = options;
  }

  /** Reads the hubs that stopped their own workers (at start). */
  async load(): Promise<void> {
    const rows = await this.#options.db.selectFrom('machine_hub_worker_stops').select('link_id').execute();
    for (const row of rows) this.#stoppedLinks.add(row.link_id);
  }

  /** Whether the hub of `linkId` stopped its own workers. */
  stoppedLink(linkId: string): boolean {
    return this.#stoppedLinks.has(linkId);
  }

  /** Whether `machineId` is an agent, or an agent's built-in worker, of a hub that stopped its own workers. */
  async stoppedMachine(machineId: string): Promise<boolean> {
    if (this.#stoppedLinks.size === 0) return false;
    const db = this.#options.db;
    const worker = await db
      .selectFrom('machines')
      .select('autohub_link_id')
      .where('id', '=', machineId)
      .executeTakeFirst();
    if (worker?.autohub_link_id != null && this.#stoppedLinks.has(worker.autohub_link_id)) return true;
    const agent = await db
      .selectFrom('machine_hub_agents')
      .select('link_id')
      .where('machine_id', '=', machineId)
      .executeTakeFirst();
    return agent !== undefined && this.#stoppedLinks.has(agent.link_id);
  }

  /** The machines of the hub of `linkId`: its agents' and its built-in workers'. */
  async #machinesOf(linkId: string): Promise<readonly string[]> {
    const db = this.#options.db;
    const workers = await db.selectFrom('machines').select('id').where('autohub_link_id', '=', linkId).execute();
    const agents = await db
      .selectFrom('machine_hub_agents')
      .select('machine_id')
      .where('link_id', '=', linkId)
      .execute();
    return [...new Set([...workers.map((row) => row.id), ...agents.map((row) => row.machine_id)])];
  }

  /** `workers.stop` from any hub, the primary included: stops that hub's own workers only (see the header). */
  async stopLink(actor: string, linkId: string): Promise<AppLinkHubWorkersStopped> {
    const { db, machines, now } = this.#options;
    await db
      .insertInto('machine_hub_worker_stops')
      .values({ link_id: linkId, stopped_at: now() })
      .onConflict((conflict) => conflict.column('link_id').doNothing())
      .execute();
    this.#stoppedLinks.add(linkId);
    await db
      .updateTable('machine_pairing_codes')
      .set({ expires_at: now() })
      .where('autohub_link_id', '=', linkId)
      .where('used_at', 'is', null)
      .where('expires_at', '>', now())
      .execute();
    let ended = 0;
    for (const machineId of await this.#machinesOf(linkId)) {
      const killed = await machines.killSwitch(this.#actor, machineId);
      ended += killed;
      machines.disconnect(machineId);
      if (killed > 0) await logEvent(db, machineId, this.#options.ownerId, 'machine.fleet.stopped', { by: 'hub' });
    }
    this.#options.log.info({ actor, linkId, ended }, 'machines: a linked hub stopped its own workers');
    return { stopped: true, ended };
  }

  /** `workers.resume` from any hub: its own workers may work again (they reconnect); Accept workers stays as it is. */
  async resumeLink(actor: string, linkId: string): Promise<AppLinkHubWorkersStopped> {
    await this.#options.db.deleteFrom('machine_hub_worker_stops').where('link_id', '=', linkId).execute();
    this.#stoppedLinks.delete(linkId);
    this.#options.log.info({ actor, linkId }, 'machines: a linked hub resumed its own workers');
    return { stopped: false, ended: 0 };
  }

  /** The person every stop and lease end is recorded as (the app's person, acting as the server's admin). */
  get #actor(): Actor {
    return { userId: this.#options.ownerId, serverAdmin: true };
  }

  /**
   * `workers.pairingCode` from the hub of `linkId` (the first link's by default): a single-use code bound to its
   * agent, and where it dials.
   */
  async pairingCode(
    request: { readonly autohubDeviceId: string; readonly hostname: string },
    linkId: string = FIRST_HUB_LINK,
  ): Promise<AppLinkHubWorkerPairingCode> {
    if (!this.#options.accepting() || this.#stoppedLinks.has(linkId))
      throw new HubWorkerRefusal(
        'not-accepting',
        'This app is not accepting workers (or this hub stopped its workers).',
      );
    const gateway = this.#options.gateway();
    const tunnel = this.#options.tunnel?.(linkId) ?? null;
    if (gateway === null && tunnel === null)
      throw new HubWorkerRefusal('gateway-down', 'The worker gateway has no address to give (no network here).');
    try {
      const made = await createHubPairingCode(
        this.#options.db,
        {
          ownerId: this.#options.ownerId,
          autohubDeviceId: request.autohubDeviceId,
          hostname: request.hostname,
          linkId,
        },
        this.#options.now(),
      );
      const code = { code: made.code, expiresAt: made.expiresAt.toISOString() };
      // 2.3 (no tunnel agreed): exactly today's answer. A 2.3 hub's parser refuses any key it does not know.
      if (tunnel === null && gateway !== null)
        return { ...code, serverUrl: gateway.url, fingerprint: gateway.fingerprint };
      if (gateway !== null)
        return { ...code, serverUrl: gateway.url, fingerprint: gateway.fingerprint, routes: ['lan', 'hub'] };
      const fingerprint = tunnel?.fingerprint ?? '';
      return { ...code, serverUrl: viaHubUrl(fingerprint), fingerprint, routes: ['hub'] };
    } catch (error) {
      if (error instanceof PairingRefused) throw new HubWorkerRefusal('rate_limited', error.message);
      throw error;
    }
  }

  /**
   * `workers.status` from the hub of `linkId`: one entry per id asked, in the order asked, each that hub's agent (an id
   * this app never saw from it is `not_paired`).
   */
  async status(ids: readonly string[], linkId: string = FIRST_HUB_LINK): Promise<AppLinkHubWorkersStatus> {
    const asked = ids.slice(0, APP_LINK_HUB_WORKER_MAX_STATUS);
    const stopped = !this.#options.accepting() || this.#stoppedLinks.has(linkId);
    if (asked.length === 0) return { stopped, devices: [] };
    const db = this.#options.db;
    const now = this.#options.now();
    const machines = new Map<string, MachineRecord>();
    const rowsOfLink = await db
      .selectFrom('machines')
      .selectAll()
      .where('autohub_link_id', '=', linkId)
      .where('autohub_device_id', 'in', asked)
      .execute();
    for (const row of rowsOfLink)
      if (row.autohub_device_id !== null) machines.set(row.autohub_device_id, toMachine(row));
    const codes = new Map<string, CodeFacts>();
    const rows = await db
      .selectFrom('machine_pairing_codes')
      .select(['autohub_device_id', 'used_at', 'expires_at', 'refused_reason', 'created_at'])
      .where('autohub_link_id', '=', linkId)
      .where('autohub_device_id', 'in', asked)
      .orderBy('created_at', 'desc')
      .execute();
    for (const row of rows) {
      if (row.autohub_device_id === null || codes.has(row.autohub_device_id)) continue;
      // The newest code of each agent speaks for it.
      const expired = new Date(row.expires_at).getTime() <= now.getTime();
      codes.set(row.autohub_device_id, {
        live: row.used_at === null && !expired,
        expiredUnused: row.used_at === null && expired,
        refused: reasonOf(row.refused_reason),
      });
    }
    return {
      stopped,
      devices: asked.map((id) => this.#one(id, machines.get(id) ?? null, codes.get(id) ?? null, stopped)),
    };
  }

  #one(id: string, machine: MachineRecord | null, code: CodeFacts | null, stopped: boolean): AppLinkHubWorkerStatus {
    const seen = machine === null ? {} : { machineId: machine.id, lastSeen: machine.lastSeenAt.toISOString() };
    const keyed = machine !== null && machine.revokedAt === null && machine.publicKey !== null;
    if (keyed && this.#options.machines.linkOf(machine.id)?.connected === true && !stopped)
      return { autohubDeviceId: id, state: 'connected', ...seen };
    if (code?.live === true && !stopped) return { autohubDeviceId: id, state: 'pairing', ...seen };
    if (machine !== null) {
      if (machine.revokedAt !== null || (machine.publicKey === null && machine.pairedVia === 'hub'))
        return { autohubDeviceId: id, state: 'refused', reason: 'revoked', ...seen };
      if (!machine.workerEnabled) return { autohubDeviceId: id, state: 'refused', reason: 'disabled', ...seen };
      if (stopped) return { autohubDeviceId: id, state: 'refused', reason: 'stopped', ...seen };
    }
    if (code?.refused != null) return { autohubDeviceId: id, state: 'refused', reason: code.refused, ...seen };
    if (keyed) return { autohubDeviceId: id, state: 'offline', ...seen };
    if (code?.expiredUnused === true) return { autohubDeviceId: id, state: 'not_paired', reason: 'code-expired' };
    return { autohubDeviceId: id, state: 'not_paired' };
  }
}
