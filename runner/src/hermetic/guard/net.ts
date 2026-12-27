/**
 * The network guard (A3.29): a Node process in a hermetic run reaches loopback (the run's own stubs), the run's
 * egress proxy, and the hosts the run declared; nothing else. `fetch`, `http(s).request` and every TCP or local
 * socket (`net.Socket#connect`, which `tls`, `http` and undici all end in) are checked before they connect. The proxy
 * is what holds every OTHER program to the same list (./../run.ts); this guard is what names the test.
 */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { matchesAny } from '../../egress/policy.ts';
import type { BreachKind } from '../types.ts';
import { refusal, within, type GuardConfig } from './state.ts';

type Recorder = (kind: BreachKind, target: string) => void;

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|::ffff:127(\.\d{1,3}){3}|\[::1\])$/i;

/** Whether a TCP destination is open to the run. */
export function hostAllowed(config: GuardConfig, host: string, port: number): boolean {
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (bare === '' || LOOPBACK.test(bare)) return true;
  if (config.proxy !== null && config.proxy === `${bare}:${String(port)}`) return true;
  return matchesAny(config.hosts, bare.toLowerCase(), port);
}

interface Destination {
  readonly host: string;
  readonly port: number;
  readonly ipc: string | null;
}

/** `connect(options)`, `connect(path)`, `connect(port, host)` and Node's own pre-normalized array. */
function destinationOf(args: readonly unknown[]): Destination | null {
  const first: unknown = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
  if (typeof first === 'object' && first !== null) {
    const options = first as { path?: unknown; port?: unknown; host?: unknown };
    if (typeof options.path === 'string') return { host: '', port: 0, ipc: options.path };
    const port = Number(options.port ?? 0);
    return { host: typeof options.host === 'string' ? options.host : 'localhost', port, ipc: null };
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) return { host: '', port: 0, ipc: first };
  if (typeof first === 'number' || typeof first === 'string') {
    const host = typeof args[1] === 'string' ? args[1] : 'localhost';
    return { host, port: Number(first), ipc: null };
  }
  return null;
}

function urlOf(input: unknown): URL | null {
  try {
    if (input instanceof URL) return input;
    if (typeof input === 'string') return new URL(input);
    if (typeof input === 'object' && input !== null && 'url' in input && typeof input.url === 'string') {
      return new URL(input.url);
    }
  } catch {
    return null;
  }
  return null;
}

const portOf = (url: URL): number => (url.port !== '' ? Number(url.port) : url.protocol === 'https:' ? 443 : 80);

/** The host and port an `http.request` call names (a URL, a string, or options). */
function requestTarget(args: readonly unknown[], secure: boolean): { host: string; port: number } | null {
  const url = urlOf(args[0]);
  if (url !== null) return { host: url.hostname, port: portOf(url) };
  const options = (typeof args[0] === 'object' && args[0] !== null ? args[0] : args[1]) as
    { hostname?: unknown; host?: unknown; port?: unknown } | undefined;
  if (options === undefined) return null;
  const raw = typeof options.hostname === 'string' ? options.hostname : options.host;
  const host = typeof raw === 'string' ? raw.replace(/:\d+$/, '') : 'localhost';
  return { host, port: Number(options.port ?? (secure ? 443 : 80)) };
}

export function guardNetwork(config: GuardConfig, record: Recorder): void {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- kept to be called with the socket as `this`
  const connect = net.Socket.prototype.connect;
  const guardedConnect = function (this: net.Socket, ...args: unknown[]): net.Socket {
    const where = destinationOf(args);
    let breach: { kind: BreachKind; target: string } | null = null;
    if (where?.ipc != null) {
      const socket = path.resolve(where.ipc);
      if (!where.ipc.startsWith('\\\\.\\pipe\\') && !config.roots.some((root) => within(socket, root))) {
        breach = { kind: 'socket', target: socket };
      }
    } else if (where !== null && !hostAllowed(config, where.host, where.port)) {
      breach = { kind: 'network', target: `${where.host}:${String(where.port)}` };
    }
    if (breach === null) return Reflect.apply(connect, this, args) as net.Socket;
    record(breach.kind, breach.target);
    const error = refusal('ECONNREFUSED', `${breach.target} is not declared by this hermetic run`, 'connect');
    process.nextTick(() => this.destroy(error));
    return this;
  };
  net.Socket.prototype.connect = guardedConnect;

  for (const [module, secure] of [
    [http, false],
    [https, true],
  ] as const) {
    for (const key of ['request', 'get'] as const) {
      const original = module[key];
      const guarded = function (this: unknown, ...args: unknown[]): unknown {
        const target = requestTarget(args, secure);
        if (target !== null && !hostAllowed(config, target.host, target.port)) {
          record('network', `${target.host}:${String(target.port)}`);
          throw refusal('ECONNREFUSED', `${target.host} is not declared by this hermetic run`, key);
        }
        return Reflect.apply(original, this, args);
      };
      (module as Record<string, unknown>)[key] = guarded;
    }
  }

  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async function guardedFetch(input: Parameters<typeof fetch>[0], init?: RequestInit) {
    const url = urlOf(input);
    if (url !== null && /^https?:$/.test(url.protocol) && !hostAllowed(config, url.hostname, portOf(url))) {
      record('network', `${url.hostname}:${String(portOf(url))}`);
      throw new TypeError('fetch failed', {
        cause: refusal('ECONNREFUSED', `${url.hostname} is not declared by this hermetic run`, 'fetch'),
      });
    }
    return fetchOriginal(input, init);
  };
}
