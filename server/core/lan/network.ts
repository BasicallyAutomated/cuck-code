/**
 * Which address the LAN page binds to (A1.20, L.17). The person picks the interface: every IPv4 interface is listed
 * with its address, and a Docker, WSL, Hyper-V or other virtual bridge is never picked for them (on a box with Docker
 * the first private address is often `docker0`, which no phone can reach). The page binds one private IPv4 address
 * only, never 0.0.0.0.
 *
 * A network's fingerprint is the interface's name plus the network it is on (`wlan0|10.10.1.0/24`). When the
 * fingerprint of the chosen interface changes (a laptop moved to another Wi-Fi), the controller turns the page off.
 */
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

/** What `os.networkInterfaces()` answers (and what a test hands in instead). */
export type RawInterfaces = Readonly<Record<string, readonly NetworkInterfaceInfo[] | undefined>>;
export type InterfaceSource = () => RawInterfaces;

export interface LanInterface {
  readonly name: string;
  readonly address: string;
  /** The network the address is on, `a.b.c.d/prefix`. */
  readonly network: string;
  /** Inside 10/8, 172.16/12 or 192.168/16: the only addresses the page binds. */
  readonly private: boolean;
  /** A Docker, WSL, Hyper-V, VM or VPN interface: listed, never picked automatically. */
  readonly virtual: boolean;
}

const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * Interface names of bridges and tunnels: Docker (`docker0`, `br-…`, `veth…`), libvirt and LXC (`virbr`, `lxcbr`,
 * `lxdbr`), Podman and CNI, Kubernetes overlays, VMware and VirtualBox host-only adapters, Hyper-V and WSL
 * (`vEthernet (WSL)`, `vEthernet (Default Switch)`), and VPN tunnels (`tun`, `tap`, `wg`, `tailscale`, `zt`, `utun`).
 */
const VIRTUAL_NAME =
  /^(docker|br-|veth|virbr|lxcbr|lxdbr|podman|cni|flannel|cali|vxlan|weave|kube|vmnet|vboxnet|tun|tap|wg|tailscale|zt|utun|vEthernet)|virtualbox|vmware|hyper-v|wsl|default switch|host-only/i;

/**
 * MAC prefixes of virtual adapters: Docker's locally administered `02:42`, Hyper-V and WSL `00:15:5d`, QEMU/KVM
 * `52:54:00`, VMware `00:50:56` and `00:0c:29`, VirtualBox `08:00:27` and `0a:00:27`.
 */
const VIRTUAL_MAC = /^(02:42|00:15:5d|52:54:00|00:50:56|00:0c:29|08:00:27|0a:00:27)/i;

/** Whether an interface is a bridge, tunnel or VM adapter rather than the machine's own network card. */
export function isVirtualInterface(name: string, mac: string): boolean {
  return VIRTUAL_NAME.test(name) || VIRTUAL_MAC.test(mac);
}

function toInt(address: string): number | null {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
  return parts.reduce((acc, p) => acc * 256 + p, 0);
}

function fromInt(value: number): string {
  return [24, 16, 8, 0].map((shift) => String(Math.floor(value / 2 ** shift) % 256)).join('.');
}

/** `a.b.c.d/prefix` of an address and its netmask (null when either is malformed). */
export function networkOf(address: string, netmask: string): string | null {
  const a = toInt(address);
  const m = toInt(netmask);
  if (a === null || m === null) return null;
  const prefix = m.toString(2).replace(/0+$/, '').length;
  return `${fromInt((a & m) >>> 0)}/${String(prefix)}`;
}

/** Every non-loopback IPv4 interface, with its address, in the order the OS lists them. */
export function listInterfaces(raw: RawInterfaces = networkInterfaces()): readonly LanInterface[] {
  const out: LanInterface[] = [];
  for (const [name, addresses] of Object.entries(raw)) {
    for (const a of addresses ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const network = networkOf(a.address, a.netmask);
      if (network === null) continue;
      out.push({
        name,
        address: a.address,
        network,
        private: PRIVATE_V4.test(a.address),
        virtual: isVirtualInterface(name, a.mac),
      });
    }
  }
  return out;
}

/**
 * The interface to use when the person has not picked one: the machine's ONE private, non-virtual interface. With
 * none, or with several (wired and Wi-Fi), there is no safe guess and the person picks. A virtual bridge is never
 * the answer, however it is ordered.
 */
export function autoInterface(list: readonly LanInterface[]): LanInterface | null {
  const candidates = list.filter((i) => i.private && !i.virtual);
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

/** The interface named `name`, when it has a usable private address right now. */
export function findInterface(list: readonly LanInterface[], name: string): LanInterface | null {
  return list.find((i) => i.name === name && i.private) ?? null;
}

/** Which network an interface is on: its name plus its network (not its own address, which DHCP may renew). */
export function fingerprintOf(iface: LanInterface): string {
  return `${iface.name}|${iface.network}`;
}

/** The first private IPv4 address of a non-virtual interface (A1.20's helper; the controller now asks the person). */
export function lanAddress(raw: RawInterfaces = networkInterfaces()): string | null {
  return listInterfaces(raw).find((i) => i.private && !i.virtual)?.address ?? null;
}

/** A peer on this machine itself (the loopback), which the LAN password never asks. */
export function isLoopbackPeer(remoteAddress: string | undefined): boolean {
  return remoteAddress !== undefined && (remoteAddress === '::1' || /^(::ffff:)?127\./.test(remoteAddress));
}
