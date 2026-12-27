/**
 * Discovery for the LAN swarm (L.23): each instance says who it is and where its worker gateway serves, as a small
 * UDP beacon to its interface's directed broadcast address on SWARM_PORT, every few seconds; and listens on that
 * port for the others'. Only the chosen interface (./interface.ts):
 *
 *  - SENT on it only: the sending socket is bound to the interface's own address and the beacon goes to that
 *    network's broadcast address, never to another card's (a Docker, WSL or VM bridge, a VPN).
 *  - HEARD from it only: the listening socket takes the port on every address (a socket bound to one unicast
 *    address hears no broadcast on Linux, and binding the broadcast address fails on Windows), so every datagram whose
 *    source is not on the chosen network is dropped unread, as is anything that is not a well-formed beacon.
 *
 * A beacon is an announcement, not a credential: it names an instance and a gateway (url, certificate). Nothing is
 * trusted from it until pairing, whose code carries a tag of the certificate (./code.ts), and a link pins that
 * certificate from then on.
 */
import { createSocket, type Socket } from 'node:dgram';
import { networkOf, type RawInterfaces } from '../../core/lan/network.ts';
import { broadcastOf, inNetwork, type SwarmInterface } from './interface.ts';

export const BEACON_TYPE = 'cuck-swarm-beacon';
export const BEACON_VERSION = 1;
const MAX_BEACON_BYTES = 1024;

export interface Beacon {
  readonly instanceId: string;
  readonly name: string;
  /** The gateway's URL, null while it accepts nobody. */
  readonly url: string | null;
  /** The gateway certificate's fingerprint (`AB:CD:…`), null when there is none. */
  readonly fingerprint: string | null;
  readonly accepting: boolean;
}

export function encodeBeacon(beacon: Beacon): Buffer {
  return Buffer.from(JSON.stringify({ t: BEACON_TYPE, v: BEACON_VERSION, ...beacon }), 'utf8');
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;
const INSTANCE_ID = /^[A-Za-z0-9_-]{8,80}$/;
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/** A well-formed beacon, or null (anything else on the port is dropped). */
export function parseBeacon(bytes: Uint8Array): Beacon | null {
  if (bytes.byteLength > MAX_BEACON_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const b = value as Record<string, unknown>;
  if (b['t'] !== BEACON_TYPE || b['v'] !== BEACON_VERSION) return null;
  const { instanceId, name, url, fingerprint, accepting } = b;
  if (!isText(instanceId, 80) || !INSTANCE_ID.test(instanceId) || !isText(name, 80)) return null;
  if (typeof accepting !== 'boolean') return null;
  if (url !== null && !(isText(url, 300) && /^https:\/\/[^/\s]+$/.test(url))) return null;
  if (fingerprint !== null && !(typeof fingerprint === 'string' && FINGERPRINT.test(fingerprint))) return null;
  return { instanceId, name, url, fingerprint, accepting };
}

/** Where beacons go: the chosen network's broadcast address, and no other card's (a bridge, a VPN, a VM). */
function targets(iface: SwarmInterface, raw: RawInterfaces): readonly string[] {
  const out = [iface.broadcast];
  for (const list of Object.values(raw)) {
    for (const info of list ?? []) {
      const network = info.family === 'IPv4' ? networkOf(info.address, info.netmask) : null;
      if (network === null || network !== iface.network) continue;
      const broadcast = broadcastOf(network);
      if (broadcast !== null && !out.includes(broadcast)) out.push(broadcast);
    }
  }
  return out;
}

/** Whether a datagram from `source` may be read at all: it came from the chosen network. */
const heardOn = (iface: SwarmInterface, source: string): boolean => inNetwork(source, iface.network);

export interface BeaconOptions {
  readonly port: number;
  /** The interface now (null: no network, so nothing is sent and everything heard is dropped). */
  readonly iface: () => SwarmInterface | null;
  /** The machine's interfaces (`os.networkInterfaces()`, or a test's). */
  readonly interfaces: () => RawInterfaces;
  /** This instance's beacon now (null: send none). */
  readonly beacon: () => Beacon | null;
  /** A well-formed beacon from another instance on the chosen network, and the address it came from. */
  readonly onBeacon: (beacon: Beacon, from: string) => void;
  readonly everyMs: number;
  readonly log?: { warn(object: object, message: string): void };
}

export interface BeaconRunner {
  /** Sends one beacon now (and binds or rebinds to the interface). */
  tick(): Promise<void>;
  stop(): Promise<void>;
}

const closeSocket = (socket: Socket | null): Promise<void> =>
  socket === null
    ? Promise.resolve()
    : new Promise((resolve) => {
        try {
          socket.close(() => {
            resolve();
          });
        } catch {
          resolve();
        }
      });

export function createBeacons(options: BeaconOptions): BeaconRunner {
  let listener: Socket | null = null;
  let sender: Socket | null = null;
  let senderAddress: string | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  let busy: Promise<void> = Promise.resolve();

  const listen = async (): Promise<void> => {
    if (listener !== null) return;
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('message', (bytes, remote) => {
      const iface = options.iface();
      if (iface === null || !heardOn(iface, remote.address)) return;
      const beacon = parseBeacon(bytes);
      if (beacon !== null) options.onBeacon(beacon, remote.address);
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(options.port, '0.0.0.0', () => {
        socket.off('error', reject);
        resolve();
      });
    });
    socket.on('error', (error) => {
      options.log?.warn({ err: error }, 'swarm: the beacon listener failed');
    });
    listener = socket;
  };

  const bindSender = async (address: string): Promise<Socket> => {
    if (sender !== null && senderAddress === address) return sender;
    await closeSocket(sender);
    sender = null;
    senderAddress = null;
    const socket = createSocket({ type: 'udp4' });
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(0, address, () => {
        socket.off('error', reject);
        resolve();
      });
    });
    socket.setBroadcast(true);
    socket.on('error', (error) => {
      options.log?.warn({ err: error }, 'swarm: a beacon could not be sent');
    });
    sender = socket;
    senderAddress = address;
    return socket;
  };

  const once = async (): Promise<void> => {
    if (stopped) return;
    await listen();
    const iface = options.iface();
    const beacon = options.beacon();
    if (iface === null) {
      await closeSocket(sender);
      sender = null;
      senderAddress = null;
      return;
    }
    if (beacon === null) return;
    const socket = await bindSender(iface.address);
    const bytes = encodeBeacon(beacon);
    for (const target of targets(iface, options.interfaces())) {
      await new Promise<void>((resolve) => {
        socket.send(bytes, options.port, target, () => {
          resolve();
        });
      });
    }
  };

  const tick = (): Promise<void> => {
    const next = busy.then(once).catch((error: unknown) => {
      options.log?.warn({ err: error }, 'swarm: the beacon could not run');
    });
    busy = next;
    if (timer === null && !stopped) {
      timer = setInterval(() => {
        void tick();
      }, options.everyMs);
      timer.unref();
    }
    return next;
  };

  return {
    tick,
    async stop() {
      stopped = true;
      if (timer !== null) clearInterval(timer);
      timer = null;
      await busy;
      await closeSocket(sender);
      await closeSocket(listener);
      sender = null;
      listener = null;
    },
  };
}
