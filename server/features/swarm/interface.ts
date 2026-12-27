/**
 * The interface the LAN swarm runs on (L.23): the one the worker gateway serves on, which is the LAN page's (the
 * person's pick, or the machine's ONE physical private card; never a Docker, WSL or VM bridge: server/core/lan,
 * L.17), or the address WORKER_GATEWAY_BIND / LAN_BIND names. Beacons go out to that interface's network only (its
 * directed broadcast address) and only beacons from that network are listened to.
 *
 * Pure: the interfaces come in (`os.networkInterfaces()` or a test's).
 */
import type { NetworkInterfaceInfo } from 'node:os';
import { networkOf, type RawInterfaces } from '../../core/lan/network.ts';

export interface SwarmInterface {
  readonly name: string;
  readonly address: string;
  /** `a.b.c.d/prefix`. */
  readonly network: string;
  /** The network's directed broadcast address (where beacons go). */
  readonly broadcast: string;
}

function toInt(address: string): number | null {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
  return parts.reduce((acc, p) => acc * 256 + p, 0);
}

const fromInt = (value: number): string =>
  [24, 16, 8, 0].map((shift) => String(Math.floor(value / 2 ** shift) % 256)).join('.');

const prefixOf = (network: string): { base: number; size: number } | null => {
  const [address, bits] = network.split('/');
  const base = toInt(address ?? '');
  const prefix = Number(bits);
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  return { base, size: 2 ** (32 - prefix) };
};

/** The directed broadcast address of `a.b.c.d/prefix` (null when malformed). */
export function broadcastOf(network: string): string | null {
  const parsed = prefixOf(network);
  return parsed === null ? null : fromInt(parsed.base + parsed.size - 1);
}

/** Whether `address` is on `network`. */
export function inNetwork(address: string, network: string): boolean {
  const parsed = prefixOf(network);
  const value = toInt(address.replace(/^::ffff:/, ''));
  return parsed !== null && value !== null && value >= parsed.base && value < parsed.base + parsed.size;
}

const LOOPBACK = '127.0.0.0/8';

/**
 * The swarm's interface: the one holding `address` (the gateway's bind). A loopback address no interface lists (any
 * 127.x is this machine's) is on 127.0.0.0/8, so instances on one machine find each other (tests, a box with one
 * app per user). Null when there is no address, or no interface holds it.
 */
export function swarmInterface(address: string | null, raw: RawInterfaces): SwarmInterface | null {
  if (address === null) return null;
  for (const [name, list] of Object.entries(raw)) {
    for (const info of list ?? ([] as readonly NetworkInterfaceInfo[])) {
      if (info.family !== 'IPv4' || info.address !== address) continue;
      const network = networkOf(info.address, info.netmask);
      const broadcast = network === null ? null : broadcastOf(network);
      if (network !== null && broadcast !== null) return { name, address, network, broadcast };
    }
  }
  if (inNetwork(address, LOOPBACK)) return { name: 'lo', address, network: LOOPBACK, broadcast: '127.255.255.255' };
  return null;
}
