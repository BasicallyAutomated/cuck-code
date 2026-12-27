/**
 * A run's network (ledger A4.2, DESIGN.md § Phases 4): the sandboxes of one multi-machine run on one runner join ONE
 * network of their own, so they reach each other by role name and nothing else.
 *
 *   network   `cc-run-<runner>-<runId>`: `--internal` (no route out) with `gateway_mode_ipv4=isolated` (no gateway
 *             address on the host either), the same recipe as egress mode (../egress/networks.ts; runner/README.md
 *             § Networks). Each sandbox carries its role's name as its DNS alias. Nothing but the run's sandboxes and
 *             its peer relays is ever attached, so a role cannot reach another run, the host, the LAN or the internet.
 *   peers     a role on ANOTHER machine (a Direct role on a worker, by its LAN address) is reached through a peer
 *             relay (./relay.ts) named for it; the runner pipes the relay's socket to exactly that address. The hub
 *             names the address; the runner refuses anything but a private IPv4 address that is not this machine's
 *             own, so a run network can never be turned into a door to the host's services.
 *   close     every container of the run on this runner (its sandboxes and relays), the socket listeners and the
 *             network are removed: nothing of the run outlives it.
 */
import { createHash } from 'node:crypto';
import { chmod, mkdir, rm } from 'node:fs/promises';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import type { EngineClient } from '../engine.ts';
import type { NetworkEngine } from '../egress/networks.ts';
import { RequestError } from '../strict.ts';
import { LABELS } from '../template.ts';
import { buildPeerRelayBody, PEER_RELAY_PREFIX, ROLE_LABEL, RUN_LABEL, RUN_NETWORK_ROLE } from './relay.ts';

export interface RunPeerTarget {
  readonly host: string;
  readonly port: number;
}

export interface RunNetworkDeps {
  readonly runnerId: string;
  readonly engine: EngineClient;
  readonly networks: NetworkEngine;
  /** A short folder for the peer sockets (a Unix socket path is at most 107 bytes). */
  readonly socketDir: string;
  /** An image with `node` on it (the relay's program is a few lines of Node). */
  readonly relayImageRef: string;
  readonly uid: number;
  readonly gid: number;
  /** This machine's own addresses (tests replace it): never a peer target. */
  readonly localAddresses?: () => readonly string[];
  readonly connectTimeoutMs?: number;
}

/** `[network, prefix]` of the private IPv4 ranges a LAN peer may be in. */
const PRIVATE_V4: readonly (readonly [number, number])[] = [
  [0x0a000000, 8],
  [0xac100000, 12],
  [0xc0a80000, 16],
  [0x64400000, 10],
];

function v4(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return null;
  return parts.reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
}

/** A private (LAN) IPv4 address: 10/8, 172.16/12, 192.168/16 or 100.64/10 (carrier-grade NAT, Tailscale). */
export function isPrivateV4(address: string): boolean {
  const value = v4(address);
  if (value === null) return false;
  return PRIVATE_V4.some(([base, bits]) => {
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) >>> 0 === (base & mask) >>> 0;
  });
}

function machineAddresses(): readonly string[] {
  return Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .map((entry) => entry.address);
}

/** Why `target` may not be a run's peer, or null when it may. */
export function peerTargetProblem(target: RunPeerTarget, local: readonly string[]): string | null {
  if (!isPrivateV4(target.host)) return 'a run peer is a private IPv4 address on the LAN';
  if (local.includes(target.host)) return 'a run peer is never this machine itself';
  if (!Number.isInteger(target.port) || target.port < 1024 || target.port > 65535)
    return 'a run peer’s port is 1024 to 65535';
  return null;
}

interface Peer {
  readonly server: Server;
  readonly target: RunPeerTarget;
  readonly live: Set<Socket>;
}

export class RunNetworkManager {
  readonly #deps: RunNetworkDeps;
  /** runId → alias → its listener. */
  readonly #peers = new Map<string, Map<string, Peer>>();
  /** runId → the network being made: a run's roles start at once, and two creates of one name would collide. */
  readonly #preparing = new Map<string, Promise<string>>();

  constructor(deps: RunNetworkDeps) {
    this.#deps = deps;
  }

  networkName(runId: string): string {
    return `cc-run-${this.#deps.runnerId}-${runId}`;
  }

  relayName(runId: string, alias: string): string {
    return `${PEER_RELAY_PREFIX}${this.#deps.runnerId}-${runId.slice(0, 8)}-${alias}`;
  }

  /** The run's socket folder: a hash, so the path stays short and names nothing. */
  socketFolder(runId: string): string {
    return path.join(this.#deps.socketDir, `run-${createHash('sha256').update(runId).digest('hex').slice(0, 12)}`);
  }

  #labels(runId: string): Record<string, string> {
    return { [LABELS.runner]: this.#deps.runnerId, [RUN_LABEL]: runId, [ROLE_LABEL]: RUN_NETWORK_ROLE };
  }

  /** The run's network (made once; an existing one is reused only when it is this runner's for this run). */
  async prepare(runId: string): Promise<string> {
    let made = this.#preparing.get(runId);
    if (made === undefined) {
      made = this.#deps.networks.ensureNetwork(this.networkName(runId), this.#labels(runId));
      this.#preparing.set(runId, made);
      made.catch(() => this.#preparing.delete(runId));
    }
    return made;
  }

  /**
   * A peer on another machine, reachable on the run network as `<alias>:<port>` and piped to `target` only.
   * Idempotent for the same target; a different target for an alias already in use is refused.
   */
  async peer(runId: string, alias: string, port: number, target: RunPeerTarget): Promise<{ readonly alias: string }> {
    const problem = peerTargetProblem(target, (this.#deps.localAddresses ?? machineAddresses)());
    if (problem !== null) throw new RequestError('refused', `${problem}.`);
    const network = await this.prepare(runId);
    const peers = this.#peers.get(runId) ?? new Map<string, Peer>();
    this.#peers.set(runId, peers);
    const existing = peers.get(alias);
    if (existing !== undefined) {
      if (existing.target.host !== target.host || existing.target.port !== target.port)
        throw new RequestError('refused', `The run already has a peer named ${alias}.`);
      return { alias };
    }
    const folder = this.socketFolder(runId);
    await mkdir(folder, { recursive: true, mode: 0o755 });
    const socketPath = path.join(folder, `${alias}.sock`);
    await rm(socketPath, { force: true });
    const live = new Set<Socket>();
    const server = createServer((inbound) => {
      live.add(inbound);
      const outbound = connect({ host: target.host, port: target.port });
      live.add(outbound);
      const timer = setTimeout(() => outbound.destroy(), this.#deps.connectTimeoutMs ?? 10_000);
      outbound.once('connect', () => {
        clearTimeout(timer);
      });
      const end = () => {
        clearTimeout(timer);
        inbound.destroy();
        outbound.destroy();
        live.delete(inbound);
        live.delete(outbound);
      };
      for (const socket of [inbound, outbound]) {
        socket.on('error', end);
        socket.on('close', end);
      }
      inbound.pipe(outbound);
      outbound.pipe(inbound);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, () => {
        server.off('error', reject);
        resolve();
      });
    });
    await chmod(socketPath, 0o666);
    peers.set(alias, { server, target, live });
    const name = this.relayName(runId, alias);
    const old = await this.#deps.engine.inspect(name);
    if (old !== null) {
      if (old.Config.Labels?.[LABELS.runner] !== this.#deps.runnerId)
        throw new RequestError('refused', 'A container with the peer relay’s name exists and is not this runner’s.');
      await this.#deps.engine.remove(old.Id);
    }
    const id = await this.#deps.engine.create(
      name,
      buildPeerRelayBody({
        runnerId: this.#deps.runnerId,
        runId,
        alias,
        port,
        imageRef: this.#deps.relayImageRef,
        network,
        socketDir: folder,
        uid: this.#deps.uid,
        gid: this.#deps.gid,
      }),
    );
    await this.#deps.engine.start(id);
    return { alias };
  }

  /** Every container of the run on this runner, its peer listeners and its network. Never throws on a missing one. */
  async close(runId: string): Promise<{ readonly removed: number }> {
    let removed = 0;
    for (const container of await this.#deps.engine.list(`${RUN_LABEL}=${runId}`)) {
      if (container.Labels[LABELS.runner] !== this.#deps.runnerId) continue;
      await this.#deps.engine.remove(container.Id).catch(() => undefined);
      removed += 1;
    }
    const peers = this.#peers.get(runId);
    this.#peers.delete(runId);
    this.#preparing.delete(runId);
    for (const peer of peers?.values() ?? []) {
      for (const socket of peer.live) socket.destroy();
      await new Promise<void>((resolve) => {
        peer.server.close(() => {
          resolve();
        });
      });
    }
    await rm(this.socketFolder(runId), { recursive: true, force: true });
    const network = await this.#deps.networks.inspectNetwork(this.networkName(runId));
    if (network !== null && network.labels[LABELS.runner] === this.#deps.runnerId)
      await this.#deps.networks.removeNetwork(this.networkName(runId));
    return { removed };
  }
}
