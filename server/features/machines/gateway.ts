/**
 * The worker gateway (L.18): where paired workers dial the local app over the network.
 *
 * The engine listens on loopback only, with its launch token (local mode). This is a separate TLS listener, in the
 * engine's process, on ONE private address: the LAN page's interface (the person's pick, or the machine's one
 * physical card; never a Docker, WSL or VM bridge; `WORKER_GATEWAY_BIND` / `LAN_BIND` override it). It serves the
 * device routes and nothing else:
 *
 *   GET /v1/machines/connect              the worker socket: the worker's own Ed25519 device key decides
 *                                          (../realtime/worker.ts' challenge), never a LAN cookie or the launch token
 *   GET|PUT /v1/machines/transfers/:id     sync and collect bundles: each transfer's own bearer token decides
 *
 * Every other path is refused (`local-only`): pairing codes, machine ceilings, the opt-in, settings, the LAN page's
 * control, all of it answers only this machine (loopback + the launch token) or the LAN page (its password cookie,
 * or none with the warning). Nothing reaches the engine from here with the launch token.
 *
 * TLS: one self-signed certificate per app folder (./certificate.ts, kept by ./gateway-state.ts), pinned by each
 * worker at pairing. A worker presented any other certificate refuses it (packages/cli/src/worker/pin.ts).
 *
 * Accept workers off: the listener closes, and the endpoint refuses every worker at connect, on loopback too.
 *
 * The device-route handlers are ONE factory (`deviceRouteHandlers`) used twice: by this listener, and by the tunnel
 * door (./tunnel-door.ts), which runs them on workers' TLS that rides the linked AutoHUB (ledger A5.38) with the same
 * certificate, without the LAN swarm's peer endpoints.
 */
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { Duplex } from 'node:stream';
import { WORKER_CONNECT_PATH } from '../../../packages/tool-host/src/wire/worker-auth.ts';
import { forwardedFor } from '../../core/http/client-ip.ts';
import { forwardHttp, refuseUpgrade } from '../../core/lan/forward.ts';
import { pathOf } from '../../core/lan/gateway.ts';
import type { WorkerEndpoint } from '../realtime/worker.ts';
import type { GatewayCertificate } from './certificate.ts';

const TRANSFER_PATH = /^\/v1\/machines\/transfers\/[A-Za-z0-9_-]{1,100}$/;
const SECURITY_HEADERS = { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } as const;

/** Whether a request path is a device route (a worker's own credential decides), however it is spelled. */
export function isDeviceRoute(
  rawUrl: string,
  method: string,
  upgrade: boolean,
  /** Other sockets whose own handshake decides (the LAN swarm's peer endpoint, L.23). */
  peerPaths: ReadonlySet<string> = new Set(),
): boolean {
  const path = pathOf(rawUrl);
  if (path === null) return false;
  if (upgrade) return method === 'GET' && (path === WORKER_CONNECT_PATH || peerPaths.has(path));
  return (method === 'GET' || method === 'HEAD' || method === 'PUT') && TRANSFER_PATH.test(path);
}

export interface WorkerGatewayOptions {
  /** The engine's loopback origin, once it listens (the transfers are forwarded there). */
  readonly engineUrl: () => string | null;
  /** The worker endpoint's own upgrade (../realtime/worker.ts). */
  readonly endpoint: WorkerEndpoint;
  /**
   * Other sockets served here, by path, each deciding with its own handshake (the LAN swarm's peers, L.23: a paired
   * instance's device key). Read at every upgrade.
   */
  readonly peerEndpoints?: () => ReadonlyMap<string, WorkerEndpoint>;
  readonly certificate: () => GatewayCertificate;
  /** Whether workers are accepted (the switch). */
  readonly accepting: () => boolean;
  /** The address to serve on now, or null (no network). */
  readonly address: () => string | null;
  /** 0 = any free port. */
  readonly port: number;
  /** How often the address is re-read while accepting (default 5 s). */
  readonly checkEveryMs?: number;
  readonly log?: { warn(object: object, message: string): void };
}

export interface WorkerGatewayStatus {
  readonly running: boolean;
  readonly url: string | null;
  readonly problem: 'no-network' | 'bind-failed' | 'engine-unavailable' | null;
}

export interface WorkerGatewayRunner {
  status(): WorkerGatewayStatus;
  /** Starts, stops or rebinds it to match the switch and the network now. */
  refresh(): Promise<WorkerGatewayStatus>;
  stop(): Promise<void>;
}

const strip = (req: IncomingMessage, engine: URL, client: string | undefined): IncomingHttpHeaders => {
  const out: IncomingHttpHeaders = Object.fromEntries(
    Object.entries(req.headers).filter(([name]) => !name.startsWith('x-cuck-') && !name.startsWith('x-forwarded')),
  );
  // The transfer's own bearer token stays (it is the credential); a browser's cookie and origin never pass.
  delete out.cookie;
  delete out.origin;
  out.host = engine.host;
  // The dialing worker, so each counts on its own at the engine (core/http/client-ip.ts), not as 127.0.0.1.
  Object.assign(out, forwardedFor(client));
  return out;
};

function refuse(res: ServerResponse, status: number, error: string, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json', ...SECURITY_HEADERS });
  res.end(JSON.stringify({ error, message }));
}

export interface DeviceRouteOptions {
  /** The engine's loopback origin, once it listens (the transfers are forwarded there). */
  readonly engineUrl: () => string | null;
  /** The worker endpoint's own upgrade (../realtime/worker.ts). */
  readonly endpoint: WorkerEndpoint;
  /** Other sockets served by path, each deciding with its own handshake (the LAN listener only). */
  readonly peerEndpoints?: () => ReadonlyMap<string, WorkerEndpoint>;
  /** Whose request it is, for counting at the engine (core/http/client-ip.ts): the socket's peer on the LAN. */
  readonly clientOf: (req: IncomingMessage) => string | undefined;
}

export interface DeviceRouteHandlers {
  readonly request: (req: IncomingMessage, res: ServerResponse) => void;
  readonly upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
}

/** The device routes and nothing else: the transfers forwarded to the engine, the worker socket's own upgrade. */
export function deviceRouteHandlers(options: DeviceRouteOptions): DeviceRouteHandlers {
  const request = (req: IncomingMessage, res: ServerResponse): void => {
    const rawUrl = req.url ?? '/';
    const method = req.method ?? 'GET';
    if (!isDeviceRoute(rawUrl, method, false)) {
      refuse(res, 403, 'local-only', 'Only workers dial here; control answers this machine or the LAN page.');
      return;
    }
    const engineUrl = options.engineUrl();
    if (engineUrl === null) {
      refuse(res, 503, 'engine-unavailable', 'The app is starting.');
      return;
    }
    const engine = new URL(engineUrl);
    forwardHttp(engine, req, res, strip(req, engine, options.clientOf(req)), SECURITY_HEADERS);
  };
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const peers = options.peerEndpoints?.() ?? new Map<string, WorkerEndpoint>();
    if (!isDeviceRoute(req.url ?? '/', req.method ?? 'GET', true, new Set(peers.keys()))) {
      refuseUpgrade(socket, '403 Forbidden');
      return;
    }
    const peer = peers.get(pathOf(req.url ?? '/') ?? '');
    (peer ?? options.endpoint).handleUpgrade(req, socket, head);
  };
  return {
    request: (req, res) => {
      try {
        request(req, res);
      } catch {
        // A fault in one request must never take the engine (this process) down with it.
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    },
    upgrade: (req, socket, head) => {
      try {
        upgrade(req, socket, head);
      } catch {
        socket.destroy();
      }
    },
  };
}

export function createWorkerGateway(options: WorkerGatewayOptions): WorkerGatewayRunner {
  let server: Server | null = null;
  let boundHost: string | null = null;
  let url: string | null = null;
  let problem: WorkerGatewayStatus['problem'] = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };
  const status = (): WorkerGatewayStatus => ({ running: server !== null, url, problem });

  const handlers = deviceRouteHandlers({
    engineUrl: options.engineUrl,
    endpoint: options.endpoint,
    ...(options.peerEndpoints === undefined ? {} : { peerEndpoints: options.peerEndpoints }),
    clientOf: (req) => req.socket.remoteAddress,
  });

  async function halt(): Promise<void> {
    const current = server;
    server = null;
    boundHost = null;
    url = null;
    if (current === null) return;
    await new Promise<void>((resolve) => {
      current.closeAllConnections();
      current.close(() => {
        resolve();
      });
    });
  }

  async function run(host: string): Promise<void> {
    await halt();
    const { certificate, privateKey } = options.certificate();
    const next = createServer({ cert: certificate, key: privateKey, minVersion: 'TLSv1.2' }, handlers.request);
    next.on('upgrade', handlers.upgrade);
    // A failed handshake (a scanner, a worker that refused the certificate) is that connection's business only.
    next.on('tlsClientError', () => undefined);
    try {
      const port = await new Promise<number>((resolve, reject) => {
        next.once('error', reject);
        next.listen({ host, port: options.port }, () => {
          next.off('error', reject);
          const address = next.address();
          resolve(typeof address === 'object' && address !== null ? address.port : options.port);
        });
      });
      server = next;
      boundHost = host;
      url = `https://${host.includes(':') ? `[${host}]` : host}:${String(port)}`;
      problem = null;
    } catch (error) {
      next.close();
      problem = 'bind-failed';
      options.log?.warn({ err: error }, 'the worker gateway could not start');
    }
  }

  async function refresh(): Promise<WorkerGatewayStatus> {
    if (!options.accepting()) {
      await halt();
      problem = null;
      return status();
    }
    if (options.engineUrl() === null) {
      problem = 'engine-unavailable';
      return status();
    }
    const host = options.address();
    if (host === null) {
      await halt();
      problem = 'no-network';
      return status();
    }
    if (server === null || boundHost !== host) await run(host);
    return status();
  }

  const watch = (): void => {
    if (timer !== null) return;
    timer = setInterval(() => {
      void serial(refresh).catch((error: unknown) => {
        options.log?.warn({ err: error }, 'the worker gateway could not check the network');
      });
    }, options.checkEveryMs ?? 5_000);
    timer.unref();
  };

  return {
    status,
    refresh: () =>
      serial(async () => {
        watch();
        return refresh();
      }),
    stop: () =>
      serial(async () => {
        if (timer !== null) clearInterval(timer);
        timer = null;
        await halt();
      }),
  };
}
