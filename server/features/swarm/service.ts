/**
 * The LAN swarm service (L.23): discovery (./beacon.ts) on the swarm's interface (./interface.ts), the instances
 * this machine serves (./peers.ts) and the ones this app uses (./links.ts), put together for the routes and the
 * settings section. Nothing here is trusted from a beacon: it only says where an instance's gateway is and which
 * certificate it presents; pairing (./code.ts) and the pinned dial decide.
 */
import type {
  SwarmInstance,
  SwarmPeer,
  SwarmRemoteChangeRequest,
  SwarmRemoteStatus,
  SwarmStatus,
} from '../../../src/api/contract/index.ts';
import { swarmRemoteStatusSchema } from '../../../src/api/worker/http/swarm.ts';
import type { ControlWarning } from '../../../src/api/contract/index.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import type { EffectiveLevel } from '../machines/rules.ts';
import { createBeacons, type Beacon, type BeaconRunner } from './beacon.ts';
import { swarmInterface, type SwarmInterface } from './interface.ts';
import type { LinkHost } from './links.ts';
import { SwarmRefusal, type PeerHost } from './peers.ts';
import type { RemoteChanges } from './remote-changes.ts';
import { listLinks, type SelfRecord, type SwarmDb } from './repo.ts';
import { displayCode } from './code.ts';
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';

export interface Seen {
  readonly beacon: Beacon;
  readonly from: string;
  readonly at: Date;
}

export interface SwarmServiceOptions {
  readonly db: SwarmDb;
  readonly now: () => Date;
  readonly self: SelfRecord;
  readonly peers: PeerHost;
  readonly links: LinkHost;
  /** This box's rule for changes asked over the swarm, and their record (./remote-changes.ts). */
  readonly changes: RemoteChanges;
  readonly interfaces: () => RawInterfaces;
  /** The gateway's bind address now (its interface is the swarm's); null: none. */
  readonly address: () => string | null;
  /** The gateway now: its URL (null while it does not listen), its certificate, Accept workers. */
  readonly gateway: () => { readonly url: string | null; readonly fingerprint: string; readonly accepting: boolean };
  readonly port: number;
  readonly beaconEveryMs: number;
  /** A beacon not heard again for this long is forgotten (default: three beacons and a bit). */
  readonly staleAfterMs?: number;
  readonly log: { warn(object: object, message: string): void };
}

export class SwarmService {
  readonly #options: SwarmServiceOptions;
  readonly #seen = new Map<string, Seen>();
  readonly #beacons: BeaconRunner;

  constructor(options: SwarmServiceOptions) {
    this.#options = options;
    this.#beacons = createBeacons({
      port: options.port,
      everyMs: options.beaconEveryMs,
      iface: () => this.iface(),
      interfaces: options.interfaces,
      beacon: () => this.#beacon(),
      onBeacon: (beacon, from) => {
        if (beacon.instanceId === options.self.instanceId) return;
        this.#seen.set(beacon.instanceId, { beacon, from, at: options.now() });
      },
      log: options.log,
    });
  }

  get self(): SelfRecord {
    return this.#options.self;
  }

  iface(): SwarmInterface | null {
    return swarmInterface(this.#options.address(), this.#options.interfaces());
  }

  #beacon(): Beacon {
    const gateway = this.#options.gateway();
    return {
      instanceId: this.#options.self.instanceId,
      name: this.#options.self.name,
      url: gateway.accepting ? gateway.url : null,
      fingerprint: gateway.fingerprint,
      accepting: gateway.accepting && gateway.url !== null,
    };
  }

  /** Starts announcing and listening (and sends one beacon now). */
  start(): Promise<void> {
    return this.#beacons.tick();
  }

  /** Where an instance's latest beacon says it serves, when it names the certificate `pin` (else null). */
  seenUrl(instanceId: string, pin: string): string | null {
    const beacon = this.#seen.get(instanceId)?.beacon;
    if (beacon?.url === undefined || beacon.url === null || beacon.fingerprint === null) return null;
    return normalizePin(beacon.fingerprint) === pin ? beacon.url : null;
  }

  /** Dials every instance this app uses again (at start). */
  startLinks(): Promise<void> {
    return this.#options.links.start();
  }

  /** One beacon now (tests; a settings view opening). */
  announce(): Promise<void> {
    return this.#beacons.tick();
  }

  /** The instances heard from lately (one heard from this machine's own network only). */
  seen(): readonly Seen[] {
    const now = this.#options.now().getTime();
    const stale = this.#options.staleAfterMs ?? this.#options.beaconEveryMs * 3 + 2_000;
    for (const [id, entry] of this.#seen) if (now - entry.at.getTime() > stale) this.#seen.delete(id);
    return [...this.#seen.values()];
  }

  async status(warnings: readonly ControlWarning[]): Promise<SwarmStatus> {
    const iface = this.iface();
    const links = await listLinks(this.#options.db);
    const instances: SwarmInstance[] = [];
    const linkOf = new Map(links.map((link) => [link.instance_id, link]));
    for (const { beacon, at } of this.seen()) {
      const link = linkOf.get(beacon.instanceId);
      const state = link === undefined ? null : this.#options.links.state(beacon.instanceId);
      instances.push({
        instanceId: beacon.instanceId,
        name: beacon.name,
        url: beacon.url,
        fingerprint: beacon.fingerprint,
        accepting: beacon.accepting,
        lastSeenAt: at.toISOString(),
        linked: link !== undefined,
        machineId: link?.machine_id ?? null,
        online: state?.online ?? false,
        problem: state?.problem ?? null,
      });
      linkOf.delete(beacon.instanceId);
    }
    // Linked, but not heard from lately (another network now, or switched off).
    for (const link of linkOf.values()) {
      const state = this.#options.links.state(link.instance_id);
      instances.push({
        instanceId: link.instance_id,
        name: link.name,
        url: link.url,
        fingerprint: null,
        accepting: false,
        lastSeenAt: null,
        linked: true,
        machineId: link.machine_id,
        online: state?.online ?? false,
        problem: state?.problem ?? null,
      });
    }
    const peers: SwarmPeer[] = (await this.#options.peers.peers()).map((peer) => ({
      peerId: peer.id,
      instanceId: peer.instanceId,
      name: peer.name,
      ceiling: peer.ceiling,
      pairedAt: peer.pairedAt.toISOString(),
      lastSeenAt: peer.lastSeenAt?.toISOString() ?? null,
      online: this.#options.peers.online(peer.id),
    }));
    return {
      self: { instanceId: this.#options.self.instanceId, name: this.#options.self.name },
      interface: iface === null ? null : { name: iface.name, address: iface.address, network: iface.network },
      problem: iface === null ? 'no-network' : null,
      instances,
      peers,
      remoteChanges: { allowed: await this.#options.changes.allowed(), recent: await this.#options.changes.recent() },
      warnings,
    };
  }

  /** A code for another instance to pair with this one, shown as `XXXX-XXXX-TTTT` (the tag names our certificate). */
  async createCode(): Promise<{ readonly code: string; readonly expiresAt: Date }> {
    const made = await this.#options.peers.createCode();
    return { code: displayCode(made.code, this.#options.gateway().fingerprint), expiresAt: made.expiresAt };
  }

  /** Pairs with an instance on the network (its beacon) with the code it showed. */
  async join(instanceId: string, code: string): Promise<void> {
    const seen = this.seen().find((entry) => entry.beacon.instanceId === instanceId);
    if (seen === undefined) throw new SwarmRefusal('not_found', 'That instance is not on this network now.');
    await this.#options.links.join(seen.beacon, code);
  }

  removeLink(instanceId: string): Promise<void> {
    return this.#options.links.remove(instanceId);
  }

  /** One control read of a linked instance (a `cuck serve` box): its web page, gateway and machines. */
  async remote(instanceId: string): Promise<SwarmRemoteStatus> {
    return this.#remoteStatus(await this.#options.links.remote(instanceId, { op: 'status' }));
  }

  /**
   * Asks a linked box to make a change (one of its machines' ceilings, or Accept workers): the box applies it only
   * when it allows changes from paired instances, and answers its status after it.
   */
  async change(instanceId: string, change: SwarmRemoteChangeRequest): Promise<SwarmRemoteStatus> {
    return this.#remoteStatus(await this.#options.links.remote(instanceId, { op: 'change', change }));
  }

  #remoteStatus(value: unknown): SwarmRemoteStatus {
    const answer = swarmRemoteStatusSchema.safeParse(value);
    if (!answer.success) throw new SwarmRefusal('refused', 'The instance answered something that is not its status.');
    return answer.data;
  }

  /** This box's own rule: whether the instances paired with it may change it over the swarm. */
  setAllowRemoteChanges(on: boolean): Promise<void> {
    return this.#options.changes.setAllowed(on);
  }

  setPeerCeiling(peerId: string, ceiling: EffectiveLevel): Promise<void> {
    return this.#options.peers.setCeiling(peerId, ceiling);
  }

  removePeer(peerId: string): Promise<void> {
    return this.#options.peers.remove(peerId);
  }

  async close(): Promise<void> {
    await this.#beacons.stop();
    this.#options.links.close();
    await this.#options.peers.close();
  }
}
