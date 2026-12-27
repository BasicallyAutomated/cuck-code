/**
 * The tunnel door (ledger A5.38; the worker tunnel contract § 8): the worker gateway's device routes, served on
 * workers' TLS that rides the linked AutoHUB instead of the network. An off-LAN AutoHUB agent's built-in worker opens
 * its TLS connection exactly as on the LAN (the same pin, the same WebSocket upgrade, the same `auth.connect` signed by
 * its own device key, the same HTTPS transfer routes); only the TCP socket under that TLS is a tunnel stream
 * (./hub-tunnel.ts turns the link's `workerTunnel.*` frames into a Duplex). The hub carries ciphertext only.
 *
 *  - It NEVER listens. Each tunnel becomes a server-side `TLSSocket` over its Duplex, with the gateway's ONE
 *    certificate (so the worker's pin holds), handed to a non-listening `http.Server` as a connection.
 *  - It serves the device routes and nothing else, through the same handlers as the LAN listener (./gateway.ts
 *    `deviceRouteHandlers`) but WITHOUT the LAN swarm's peer endpoints: the swarm stays LAN-only. Everything else
 *    answers 403 `local-only`.
 *  - Who the worker is, its handshake decides (../realtime/worker.ts); the hub's `agentId` is advisory. Each socket is
 *    tagged (`tunnelTagOf`) so the endpoint records the road (`hub`) and the agent it claimed.
 *  - Each agent counts on its own at the engine: its transfers are forwarded with a synthetic per-agent address
 *    (`tunnelClientAddress`: an IPv6 ULA, `fd` + the first 15 bytes of SHA-256("cuck-hub-tunnel\n" + agentId)), never
 *    127.0.0.1; `x-cuck-*` and `x-forwarded*` from inside the tunnel are stripped as on the LAN.
 *  - It keeps the timeouts a listener would have (a TLSSocket built by hand gets no handshake timeout, and a server that
 *    never listens never checks headers): the handshake within HANDSHAKE_MS, each request or upgrade within
 *    DISPATCH_MS of the handshake or of the answer before it, and no silence longer than the tunnel's idle time (the
 *    hub's own bound, kept here too: a worker's bytes are untrusted, and a trickling one must not hold a tunnel). A
 *    WebSocket upgrade hands the socket to the worker endpoint, whose own heartbeat governs it from there.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { createSecureContext, TLSSocket, type SecureContext } from 'node:tls';
import {
  APP_LINK_WORKER_TUNNEL_IDLE_MS,
  type AppLinkPageViewer,
  type AppLinkWorkerTunnelKind,
} from '../../../packages/sdk/src/hub/app-link/worker-tunnel.ts';
import type { WorkerEndpoint, WorkerRoute } from '../realtime/worker.ts';
import type { GatewayCertificate } from './certificate.ts';
import { deviceRouteHandlers, type DeviceRouteHandlers } from './gateway.ts';

/** What the door knows of a tunnel's socket (advisory: the worker's own key decides who it is). */
export interface TunnelTag {
  readonly tunnelId: string;
  readonly agentId: string;
  readonly kind: AppLinkWorkerTunnelKind;
  /**
   * Link 2.11, page tunnels only: the hub person the page is for, as the hub vouches for them on the open (the one
   * field here that is not advisory: the page door answers as the app person they are mapped to, ../app-link/
   * page-identity.ts). Absent on a worker's tunnel and from a 2.10 hub.
   */
  readonly viewer?: AppLinkPageViewer;
  /**
   * Accounts phase 4b: the hub link the tunnel came through (absent: the first link, 'link'). Set by the link's own
   * `HubTunnels`, never by the hub: a page's viewer is looked up among THIS link's people only.
   */
  readonly linkId?: string;
}

const TAGS = new WeakMap<object, TunnelTag>();

/** The TLS handshake of a tunnel completes within this, or the tunnel ends. */
export const HANDSHAKE_MS = 15_000;
/** A tunnel's next request or upgrade is dispatched within this of its handshake or last answer, or it ends. */
export const DISPATCH_MS = 30_000;

/** The tunnel a request's socket came through, if it came through one. */
export function tunnelTagOf(socket: unknown): TunnelTag | undefined {
  return typeof socket === 'object' && socket !== null ? TAGS.get(socket) : undefined;
}

/** The road a worker socket's request came in on (the worker endpoint's `routeOf`). */
export function workerRouteOf(socket: unknown): WorkerRoute {
  const tag = tunnelTagOf(socket);
  return tag === undefined ? { route: 'direct' } : { route: 'hub', agentId: tag.agentId, tunnelId: tag.tunnelId };
}

/** The address an agent's tunneled requests count as at the engine: an IPv6 ULA of its own. */
export function tunnelClientAddress(agentId: string): string {
  const hash = createHash('sha256').update(`cuck-hub-tunnel\n${agentId}`).digest();
  const bytes = Buffer.concat([Buffer.from([0xfd]), hash.subarray(0, 15)]);
  const groups: string[] = [];
  for (let at = 0; at < 16; at += 2) groups.push(bytes.readUInt16BE(at).toString(16));
  return groups.join(':');
}

/** Whose request a tunneled one is, for counting at the engine (`deviceRouteHandlers`' `clientOf`). */
export function tunnelClientOf(req: IncomingMessage): string | undefined {
  const tag = tunnelTagOf(req.socket);
  return tag === undefined ? undefined : tunnelClientAddress(tag.agentId);
}

/**
 * The device routes as the door serves them: the gateway's own handlers with NO peer endpoints (the LAN swarm stays
 * LAN-only) and each agent counted as its own address.
 */
export function tunnelDeviceRoutes(engineUrl: () => string | null, endpoint: WorkerEndpoint): DeviceRouteHandlers {
  return deviceRouteHandlers({ engineUrl, endpoint, clientOf: tunnelClientOf });
}

export interface TunnelDoorOptions {
  /** The device routes it serves (`tunnelDeviceRoutes`). */
  readonly handlers: DeviceRouteHandlers;
  /** The gateway's one certificate (./gateway-state.ts): the same pin as on the LAN. */
  readonly certificate: () => GatewayCertificate;
  readonly log?: { debug(details: object, message: string): void };
  /** The door's timeouts (the proof shortens them). */
  readonly timeouts?: { readonly handshakeMs?: number; readonly dispatchMs?: number; readonly idleMs?: number };
}

export interface TunnelDoor {
  /** Serves one tunnel: TLS over `stream`, then the device routes. */
  accept(stream: Duplex, tag: TunnelTag): void;
  /** Ends every tunneled connection (their streams are destroyed). */
  closeAll(): void;
  /** Tunneled connections open now. */
  readonly open: number;
}

export function createTunnelDoor(options: TunnelDoorOptions): TunnelDoor {
  const { handlers } = options;
  const handshakeMs = options.timeouts?.handshakeMs ?? HANDSHAKE_MS;
  const dispatchMs = options.timeouts?.dispatchMs ?? DISPATCH_MS;
  const idleMs = options.timeouts?.idleMs ?? APP_LINK_WORKER_TUNNEL_IDLE_MS;
  /** Each socket's pending deadline: the handshake's, then the next request's (or upgrade's). */
  const deadlines = new WeakMap<object, NodeJS.Timeout>();
  const expire = (socket: Duplex, why: string): void => {
    options.log?.debug({ tunnelId: tunnelTagOf(socket)?.tunnelId, why }, 'machines: a tunneled connection timed out');
    socket.destroy();
  };
  const deadline = (socket: Duplex, why: string, ms: number): void => {
    clearTimeout(deadlines.get(socket));
    if (socket.destroyed) return;
    deadlines.set(
      socket,
      setTimeout(() => {
        expire(socket, why);
      }, ms),
    );
  };
  const lift = (socket: Duplex): void => {
    clearTimeout(deadlines.get(socket));
    deadlines.delete(socket);
  };
  // Never listens: tunnels are handed to it one by one as connections.
  const server = createServer(handlers.request);
  // Listeners added first run first, before a handler takes the socket. A request lifts the deadline and re-arms the
  // idle time (Node's keep-alive cleared it); once answered, the next request is due within DISPATCH_MS.
  server.prependListener('request', (req: IncomingMessage, res: ServerResponse) => {
    const socket = req.socket;
    lift(socket);
    socket.setTimeout(idleMs);
    res.once('finish', () => {
      deadline(socket, 'dispatch', dispatchMs);
    });
  });
  // An upgrade hands the socket to the worker endpoint: its WebSocket heartbeat governs it from there.
  server.prependListener('upgrade', (req: IncomingMessage) => {
    lift(req.socket);
  });
  server.on('upgrade', handlers.upgrade);
  server.on('clientError', (_error: Error, socket: Duplex) => {
    socket.destroy();
  });
  const sockets = new Set<TLSSocket>();
  let context: { readonly pem: string; readonly context: SecureContext } | null = null;
  const contextNow = (): SecureContext => {
    const { certificate, privateKey } = options.certificate();
    if (context?.pem !== certificate)
      context = {
        pem: certificate,
        context: createSecureContext({ cert: certificate, key: privateKey, minVersion: 'TLSv1.2' }),
      };
    return context.context;
  };
  return {
    accept(stream, tag) {
      const socket = new TLSSocket(stream, { isServer: true, secureContext: contextNow(), requestCert: false });
      TAGS.set(socket, tag);
      sockets.add(socket);
      deadline(socket, 'handshake', handshakeMs);
      socket.once('secure', () => {
        deadline(socket, 'dispatch', dispatchMs);
      });
      // Silence past the idle time ends it (an upgrade's WebSocket clears the timer and keeps its own heartbeat).
      socket.setTimeout(idleMs);
      socket.on('timeout', () => {
        expire(socket, 'idle');
      });
      // A failed handshake (a worker that refused the certificate) is that tunnel's business only.
      socket.on('error', (error: Error) => {
        options.log?.debug({ tunnelId: tag.tunnelId, err: error.message }, 'machines: a tunneled connection failed');
        socket.destroy();
      });
      socket.on('close', () => {
        lift(socket);
        sockets.delete(socket);
        stream.destroy();
      });
      server.emit('connection', socket);
    },
    closeAll() {
      for (const socket of [...sockets]) socket.destroy();
    },
    get open() {
      return sockets.size;
    },
  };
}
