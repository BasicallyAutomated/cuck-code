/**
 * The Machines panel's HTTP API (A3.7; src/api/contract/machines.ts) over the machines service: what a person sees and
 * what they may change. A machine shows to this app's admins (every machine), to its owner and to anyone holding a
 * level above none on it (accounts phase 5: only a machine assigned to them, ./assignments.ts); everyone else gets
 * `not_found` for it, never `forbidden`, so its existence does not leak (the list counts it in `hidden`). Its rules and
 * every lease show to its managers (an admin, or its owner while it is theirs to see); anyone else sees only their own
 * leases.
 */
import type {
  ApiErrorCode,
  MachineConnection,
  MachineEntry,
  MachineLeaseView,
  MachinesData,
  MachineSshView,
  MachineWorkerRoute,
} from '../../../src/api/contract/index.ts';
import { HttpError, notFound } from '../../core/errors.ts';
import { lastConnectedRoute, openLeases, type MachineRecord, type MachinesDb } from './repo.ts';
import type { Resolution } from './rules.ts';
import { isMachinesAdmin, MachineRefusal, type Actor, type MachinesService } from './service.ts';
import type { HubAgents } from './hub-agents.ts';
import { DEFAULT_DENY_PATTERNS } from '../../../packages/tool-host/src/policy/commands.ts';
import { SshMachineRefusal, type SshMachineRecord } from './ssh/service.ts';
import type { ProbeProblem } from './ssh/scan.ts';
import { MachineDevices, type RouteIdentity } from './devices.ts';
import { lanAddresses, osHostname } from '../sessions/environment-facts.ts';

const IPV4_HOST = /^\d{1,3}(\.\d{1,3}){3}$/;

const CODE_OF: Readonly<
  Record<MachineRefusal['code'], 'not_found' | 'forbidden' | 'conflict' | 'validation' | 'unavailable'>
> = {
  not_found: 'not_found',
  forbidden: 'forbidden',
  level: 'forbidden',
  offline: 'conflict',
  unsupported: 'validation',
  unavailable: 'unavailable',
};

/** An SSH machine's failed probe, as the API's error code (each with its own copy). */
const SSH_PROBLEM_CODE: Readonly<Record<ProbeProblem, ApiErrorCode>> = {
  host_key_changed: 'ssh_host_key_changed',
  auth_failed: 'ssh_auth_failed',
  credential_refused: 'ssh_credential_refused',
  unreachable: 'ssh_unreachable',
  timeout: 'ssh_timeout',
  no_sftp: 'ssh_no_sftp',
  not_posix: 'ssh_not_posix',
  no_folder: 'ssh_no_folder',
};

/** Runs a service call, answering its refusals as the API's errors. */
export async function answering<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof MachineRefusal) throw new HttpError(CODE_OF[error.code], error.message);
    if (error instanceof SshMachineRefusal)
      throw new HttpError(
        // A failed probe answers its own code (the person is told what the machine said, never "it changed").
        error.problem !== null
          ? SSH_PROBLEM_CODE[error.problem]
          : error.code === 'validation'
            ? 'validation'
            : error.code === 'not_found'
              ? 'not_found'
              : 'conflict',
        error.message,
      );
    throw error;
  }
}

/** An admin manages every machine; its owner only one that is theirs to see (accounts phase 5: assigned to them). */
const manages = (machine: MachineRecord, level: Resolution, actor: Actor): boolean =>
  isMachinesAdmin(actor) || (machine.ownerId === actor.userId && level.reason !== 'unassigned');

/** Whether the actor may see the machine at all (a revoked one only by its managers, for its history). */
/** What a hub calls itself and its business `businessId` (null: unknown). */
export type HubNames = (
  linkId: string,
  businessId: string | null,
) => Promise<{ readonly hubName: string | null; readonly businessName: string | null }>;

const sees = (machine: MachineRecord, level: Resolution, actor: Actor): boolean =>
  manages(machine, level, actor) || (machine.revokedAt === null && level.level !== 'none');

export class MachinesPanel {
  readonly #db: MachinesDb;
  readonly #service: MachinesService;
  readonly #hub: HubAgents | null;
  /** Accounts phase 5c: what a hub calls itself and an agent's business (../app-link/hub-businesses.ts › hubNamesOf). */
  readonly #hubNames: HubNames;
  /** Each machine's last recorded route, read once (`#lastConnected`). */
  readonly #recorded = new Map<string, MachineWorkerRoute | null>();
  /** The machines these connections are (./devices.ts). */
  readonly devices: MachineDevices;

  constructor(
    db: MachinesDb,
    service: MachinesService,
    hub: HubAgents | null = null,
    now: () => Date = () => new Date(),
    hubNames: HubNames = () => Promise.resolve({ hubName: null, businessName: null }),
  ) {
    this.#db = db;
    this.#service = service;
    this.#hub = hub;
    this.#hubNames = hubNames;
    this.devices = new MachineDevices(db, now);
  }

  /**
   * What the app knows of a connection's identity, for matching it to its machine (./devices.ts): an SSH machine's
   * address (its name is a label, not a hostname), an agent's reported hostname and LAN addresses, this app's own host.
   */
  identityOf(entry: MachineEntry, ownerId: string): RouteIdentity {
    const agent = this.#hub?.entry(entry.id);
    const sshHost = entry.ssh?.host ?? null;
    const addresses =
      sshHost !== null
        ? IPV4_HOST.test(sshHost)
          ? [sshHost]
          : []
        : entry.isHubHost
          ? lanAddresses()
          : (agent?.addresses ?? []);
    const hostname = sshHost !== null ? undefined : entry.isHubHost ? osHostname() : agent?.hostname;
    return {
      machineId: entry.id,
      ownerId,
      name: entry.name,
      addresses,
      ...(hostname === undefined ? {} : { hostname }),
    };
  }

  /** An SSH machine's view (its pinned key, folder and state), and whether it counts as online now. */
  async #sshView(machine: MachineRecord): Promise<{ readonly view: MachineSshView; readonly online: boolean } | null> {
    const ssh = this.#service.ssh;
    const record: SshMachineRecord | null = ssh === null ? null : await ssh.record(machine.id);
    if (ssh === null || record === null) return null;
    const keyChanged = record.lastProblem === 'host_key_changed';
    const fresh = ssh.online(record);
    // A probe older than a few minutes is redone in the background (the next list shows it). Meanwhile the last one's
    // result stands, as it does for an agent whose new test is late (./ssh/service.ts `reachability`): a machine whose
    // last test passed is usable, its terminal and commands offered, never "Offline" for the length of a re-test.
    const online =
      machine.revokedAt === null && (fresh || (record.lastProbeOk === true && record.hasCredential && !keyChanged));
    this.#service.noteSshOnline(machine.id, online);
    if (machine.revokedAt === null && !fresh && !keyChanged) ssh.refreshSoon(machine.id);
    return {
      online,
      view: {
        host: record.host,
        port: record.port,
        username: record.username,
        auth: record.authKind,
        hostKey: {
          type: record.hostKey.type,
          fingerprint: record.hostKey.fingerprint,
          line: `${record.hostKey.type} ${record.hostKey.blob}`,
        },
        publicKey: record.publicKey,
        secret: record.secret,
        folder: record.folder,
        state: keyChanged ? 'host_key_changed' : online ? 'reachable' : 'unreachable',
        problem: record.lastProbeOk === true ? null : record.lastProblem,
        presentedFingerprint: keyChanged ? record.presented : null,
        lastProbeAt: record.lastProbeAt?.toISOString() ?? null,
        replacedKey:
          record.replacedKey === null
            ? null
            : { line: record.replacedKey.line, fingerprint: record.replacedKey.fingerprint },
      },
    };
  }

  async #entry(machine: MachineRecord, level: Resolution, actor: Actor): Promise<MachineEntry> {
    const canManage = manages(machine, level, actor);
    const ssh = await this.#sshView(machine);
    const leases: MachineLeaseView[] = (await openLeases(this.#db, machine.id))
      .filter((lease) => canManage || lease.userId === actor.userId)
      .map((lease) => ({
        id: lease.id,
        userId: lease.userId,
        mine: lease.userId === actor.userId,
        level: lease.level,
        purpose: lease.purpose,
        root: lease.root,
        startedAt: lease.startedAt.toISOString(),
      }));
    return {
      id: machine.id,
      name: machine.name,
      os: machine.os,
      arch: machine.arch,
      toolHostVersion: machine.toolHostVersion,
      isHubHost: machine.isHubHost,
      mine: machine.ownerId === actor.userId,
      online: ssh?.online ?? (machine.revokedAt === null && this.#service.isConnected(machine.id)),
      workerEnabled: machine.workerEnabled,
      gpu: machine.gpu,
      sandboxes: machine.sandboxes,
      level: level.level,
      levelReason: level.reason,
      canManage,
      leases,
      lastSeenAt: machine.lastSeenAt.toISOString(),
      // The machine's own ceiling is what decides (L.8).
      ceiling: machine.ceiling,
      pairedVia: machine.pairedVia,
      ...(machine.autohubDeviceId === null ? {} : { autohubDeviceId: machine.autohubDeviceId }),
      ...(await this.#hubView(machine.id)),
      ...(ssh === null
        ? {}
        : {
            ssh: ssh.view,
            // Its command rules beside the whole built-in list, so a refusal's pattern can be found and turned off.
            commandRules: { builtIn: [...DEFAULT_DENY_PATTERNS], ...machine.commandRules },
          }),
      ...(await this.#connection(machine, ssh?.online ?? null)),
    };
  }

  /**
   * How the machine reaches this app now (ledger A5.38, the one Machines list's badge): this app's own machine; its
   * worker's own socket, dialled direct or through the linked AutoHUB; an AutoHUB agent whose worker is not connected
   * (its leases relayed by the hub); SSH. Offline, how its worker last connected.
   */
  async #connection(
    machine: MachineRecord,
    sshOnline: boolean | null,
  ): Promise<Pick<MachineEntry, 'connection' | 'lastRoute'>> {
    if (machine.revokedAt !== null) return { connection: null };
    if (sshOnline !== null) return { connection: sshOnline ? { route: 'ssh' } : null };
    const own = this.#service.routeOf(machine.id);
    let connection: MachineConnection | null = null;
    if (machine.isHubHost && own !== null) connection = { route: 'host' };
    else if (own !== null) connection = { route: own.route, since: own.since.toISOString() };
    else if (this.#hub?.capOf(machine.id)?.online === true) connection = { route: 'hub-relay' };
    const last = this.#service.lastRouteOf(machine.id) ?? (await this.#lastConnected(machine.id));
    return { connection, ...(last === null ? {} : { lastRoute: last }) };
  }

  /**
   * How the machine's worker last connected before this app started, read once per machine (afterwards the service
   * knows, and it wins: `lastRouteOf`).
   */
  async #lastConnected(machineId: string): Promise<MachineWorkerRoute | null> {
    if (this.#recorded.has(machineId)) return this.#recorded.get(machineId) ?? null;
    const route = await lastConnectedRoute(this.#db, machineId);
    this.#recorded.set(machineId, route);
    return route;
  }

  /**
   * L.20: what the linked AutoHUB says of the machine, when it is one of its agents (the "from AutoHUB" badge); accounts
   * phase 5c: which hub, and the name of its business there.
   */
  async #hubView(machineId: string): Promise<Pick<MachineEntry, 'hub'>> {
    const agent = this.#hub?.entry(machineId);
    if (agent === undefined) return {};
    const names = await this.#hubNames(agent.linkId, agent.businessId ?? null);
    return {
      hub: {
        agentId: agent.agentId,
        merged: agent.merged,
        maxLevel: agent.maxLevel,
        routes: agent.routes,
        notes: agent.notes.map((note) => ({ ...note })),
        ...(agent.businessId === undefined ? {} : { businessId: agent.businessId }),
        linkId: agent.linkId,
        hubName: names.hubName,
        businessName: names.businessName,
        ...(agent.relaySlots === undefined ? {} : { relaySlots: agent.relaySlots }),
      },
    };
  }

  /** GET /v1/machines: the visible machines (revoked ones left out), and how many others exist. */
  async list(actor: Actor, now: Date): Promise<MachinesData> {
    const machines: MachineEntry[] = [];
    let hidden = 0;
    for (const { machine, level } of await this.#service.listWithLevels(actor)) {
      if (machine.revokedAt !== null) continue;
      if (!sees(machine, level, actor)) {
        hidden += 1;
        continue;
      }
      machines.push(await this.#entry(machine, level, actor));
    }
    // Each connection's machine (./devices.ts): a new one joins the machine it is, by itself; then every machine of
    // the person's, those with no connection now included.
    await this.devices.reconcile(
      machines.filter((entry) => entry.mine).map((entry) => this.identityOf(entry, actor.userId)),
    );
    const deviceOf = await this.devices.deviceIds();
    const withDevices = machines.map((entry) => {
      const deviceId = deviceOf.get(entry.id);
      return deviceId === undefined ? entry : { ...entry, deviceId };
    });
    const devices = await this.devices.list(
      actor.userId,
      machines.map((entry) => entry.id),
    );
    return { machines: withDevices, hidden, generatedAt: now.toISOString(), devices };
  }

  /** One machine as the actor sees it; `not_found` when they may not see it. */
  async entry(machineId: string, actor: Actor): Promise<MachineEntry> {
    const { machine, level } = await this.#visible(machineId, actor);
    return this.#entry(machine, level, actor);
  }

  /** The machine and the actor's level on it, refusing (as `not_found`) one they may not see. */
  async #visible(machineId: string, actor: Actor): Promise<{ machine: MachineRecord; level: Resolution }> {
    const machine = await answering(() => this.#service.machine(machineId));
    const level = await this.#service.levelOf(machineId, actor);
    if (!sees(machine, level, actor)) throw notFound('The machine');
    return { machine, level };
  }

  /** The machine (refused as `not_found` when the actor may not see it), and whether the actor manages it. */
  async visibleMachine(
    machineId: string,
    actor: Actor,
  ): Promise<{ readonly machine: MachineRecord; readonly canManage: boolean }> {
    const { machine, level } = await this.#visible(machineId, actor);
    return { machine, canManage: manages(machine, level, actor) };
  }

  /** Checks the machine is visible, runs the change, answers the machine as it is now. */
  async change(machineId: string, actor: Actor, work: () => Promise<unknown>): Promise<MachineEntry> {
    await this.#visible(machineId, actor);
    await answering(work);
    return this.entry(machineId, actor);
  }

  /** Ends one open lease of `machineId` (its holder, the owner or a server admin). */
  async endLease(machineId: string, leaseId: string, actor: Actor): Promise<MachineEntry> {
    await this.#visible(machineId, actor);
    const lease = (await openLeases(this.#db, machineId)).find((open) => open.id === leaseId);
    if (lease === undefined) throw notFound('The lease');
    await answering(() => this.#service.endLease(lease.id, actor, 'killed'));
    return this.entry(machineId, actor);
  }

  /** The kill switch on one machine: ends the leases the actor may end. */
  async kill(machineId: string, actor: Actor): Promise<{ readonly ended: number }> {
    await this.#visible(machineId, actor);
    return { ended: await answering(() => this.#service.killSwitch(actor, machineId)) };
  }

  /** Revoke, answered as the machine looked just after (its managers still see it; the list leaves it out). */
  async revoke(machineId: string, actor: Actor): Promise<MachineEntry> {
    await this.#visible(machineId, actor);
    await answering(() => this.#service.revoke(machineId, actor));
    return this.entry(machineId, actor);
  }
}
