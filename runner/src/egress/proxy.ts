/**
 * The egress proxy (A4b.3): one HTTP proxy listener per sandbox, on a Unix socket only that sandbox's relay
 * container can reach (./relay.ts). It answers CONNECT (HTTPS and any other TCP) and absolute-form plain HTTP; every
 * request is decided (./decide.ts), scanned for canaries (./canary.ts) and logged (./log.ts) exactly once, however
 * it ends. Connections go to the address that was checked, never to a second lookup, so a name that resolves to a
 * public address for the check and a private one for the connect (DNS rebinding) cannot slip through.
 *
 * The three checks the egress verify weakens, one each (scripts/verify/lib/egress-mutants.ts): `decideFor` (a
 * blocked or unlisted host gets through), `addressesAllowed` (a private range becomes reachable) and `write` (a
 * request goes unlogged).
 */
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { chmod, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { isPublicAddress } from './addresses.ts';
import { plainCanaryHook, type CanaryHook, type CanaryWhere } from './canary.ts';
import {
  decide,
  type Decision,
  type EgressReason,
  type EgressSettings,
  type NamedRoute,
  type Refusal,
} from './decide.ts';
import { forwardPlainHttp } from './forward-http.ts';
import { REFUSAL_TEXT, type EgressClient, type EgressLogEntry } from './log.ts';
import { PREVIEW_PROXY_USER } from './relay.ts';
import type { EgressPolicy } from './policy.ts';

export interface ProxyContext {
  readonly sandboxId: string;
  readonly projectId: string;
}

export interface ProxyDeps {
  readonly settings: EgressSettings;
  readonly record: (entry: EgressLogEntry) => void;
  /** A canary was seen (the sandbox's egress is closed already); A3.19 decides the rest. */
  readonly onCanary?: (context: ProxyContext, where: CanaryWhere) => void;
  readonly canary?: CanaryHook;
  /** Every address a name resolves to (tests replace it). */
  readonly resolve?: (host: string) => Promise<readonly string[]>;
  readonly connectTimeoutMs?: number;
  readonly now?: () => number;
  /** Extra trust for the TLS the proxy opens itself (an absolute `https://` request): a test's own CA, never in use. */
  readonly tlsCa?: string;
}

interface Listener {
  readonly server: Server;
  readonly socketPath: string;
  context: ProxyContext;
  policy: EgressPolicy | null;
  closed: boolean;
  readonly live: Set<Duplex>;
}

/** One request's log line, written once whichever way it ends. */
export class Exchange {
  readonly #proxy: EgressProxy;
  readonly #listener: Listener;
  readonly #started: number;
  readonly #id = randomUUID();
  method: string;
  host = '';
  port = 0;
  route: string | null = null;
  status: number | null = null;
  bytesUp = 0;
  bytesDown = 0;
  canary: CanaryWhere | null = null;
  readonly client: EgressClient | null;
  #done = false;

  constructor(proxy: EgressProxy, listener: Listener, method: string, started: number, client: EgressClient | null) {
    this.#proxy = proxy;
    this.#listener = listener;
    this.method = method.slice(0, 16);
    this.#started = started;
    this.client = client;
  }

  finish(reason: EgressReason): void {
    if (this.#done) return;
    this.#done = true;
    this.#proxy.write({
      requestId: this.#id,
      sandboxId: this.#listener.context.sandboxId,
      projectId: this.#listener.context.projectId,
      method: this.method,
      host: this.host.slice(0, 260),
      port: this.port,
      route: this.route,
      decision: reason === 'allowed' ? 'allowed' : 'refused',
      reason,
      status: this.status,
      bytesUp: this.bytesUp,
      bytesDown: this.bytesDown,
      canary: this.canary,
      startedAt: new Date(this.#started).toISOString(),
      durationMs: Math.max(0, this.#proxy.now() - this.#started),
      client: this.client,
    });
  }
}

/**
 * Who named itself in a request's `Proxy-Authorization` (Basic, the user part of the proxy URL): `preview` for the
 * hub's preview user, null for anything else (absent, another scheme, another user).
 */
export function clientOf(header: string | undefined): EgressClient | null {
  const match = /^basic\s+([a-z0-9+/=]{1,200})$/i.exec(header?.trim() ?? '');
  if (match?.[1] === undefined) return null;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const user = decoded.slice(0, decoded.includes(':') ? decoded.indexOf(':') : undefined);
  return user === PREVIEW_PROXY_USER ? 'preview' : null;
}

/** `host:port` of a CONNECT target (brackets for IPv6), lower-cased; null when unreadable. */
export function parseAuthority(text: string | undefined): { readonly host: string; readonly port: number } | null {
  const match = /^(\[[0-9a-fA-F:.]+\]|[^:[\]/\s]+):(\d{1,5})$/.exec(text ?? '');
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return { host: match[1].toLowerCase(), port: Number(match[2]) };
}

export class EgressProxy {
  readonly #deps: ProxyDeps;
  readonly #listeners = new Map<string, Listener>();
  readonly canary: CanaryHook;
  readonly #resolve: (host: string) => Promise<readonly string[]>;

  constructor(deps: ProxyDeps) {
    this.#deps = deps;
    this.canary = deps.canary ?? plainCanaryHook;
    this.#resolve =
      deps.resolve ??
      (async (host) => (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address));
  }

  now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /** Starts (or re-points) the listener for `key` on `socketPath`, readable by the relay (mode 0666 in its own dir). */
  async open(key: string, socketPath: string, context: ProxyContext, policy: EgressPolicy | null): Promise<void> {
    const existing = this.#listeners.get(key);
    if (existing?.socketPath === socketPath) {
      existing.context = context;
      this.setPolicy(key, policy);
      return;
    }
    if (existing !== undefined) await this.close(key);
    await rm(socketPath, { force: true });
    const listener: Listener = {
      server: createServer(),
      socketPath,
      context,
      policy,
      closed: false,
      live: new Set(),
    };
    listener.server.on('connect', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      this.#track(listener, socket);
      void this.#tunnel(listener, req, socket, head);
    });
    listener.server.on('request', (req, res) => {
      this.#track(listener, req.socket);
      void forwardPlainHttp(this, listener, req, res);
    });
    listener.server.on('clientError', (_error, socket) => {
      socket.destroy();
    });
    await new Promise<void>((resolve, reject) => {
      listener.server.once('error', reject);
      listener.server.listen(socketPath, () => {
        listener.server.off('error', reject);
        resolve();
      });
    });
    await chmod(socketPath, 0o666);
    this.#listeners.set(key, listener);
  }

  /** A new policy for a running sandbox (a live install opening a registry); it also reopens a canary-closed one. */
  setPolicy(key: string, policy: EgressPolicy | null): boolean {
    const listener = this.#listeners.get(key);
    if (listener === undefined) return false;
    listener.policy = policy;
    listener.closed = false;
    return true;
  }

  has(key: string): boolean {
    return this.#listeners.has(key);
  }

  async close(key: string): Promise<void> {
    const listener = this.#listeners.get(key);
    if (listener === undefined) return;
    this.#listeners.delete(key);
    for (const socket of listener.live) socket.destroy();
    await new Promise<void>((resolve) =>
      listener.server.close(() => {
        resolve();
      }),
    );
    await rm(listener.socketPath, { force: true });
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.#listeners.keys()].map((key) => this.close(key)));
  }

  // ── The checks a mutant weakens ───────────────────────────────────────────────────────────────────────────

  protected decideFor(listener: Listener, host: string, port: number, method = 'CONNECT'): Decision {
    return decide(listener.policy, listener.closed, this.#deps.settings, host, port, method);
  }

  protected addressesAllowed(addresses: readonly string[]): boolean {
    return addresses.length > 0 && addresses.every((address) => isPublicAddress(address));
  }

  write(entry: EgressLogEntry): void {
    this.#deps.record(entry);
  }

  // ── Shared by the tunnel and plain HTTP ───────────────────────────────────────────────────────────────────

  exchange(listener: Listener, method: string, proxyAuthorization?: string): Exchange {
    return new Exchange(this, listener, method, this.now(), clientOf(proxyAuthorization));
  }

  /** Scans `text` with the sandbox's canaries; a hit closes its egress, logs, and tells A3.19's hook. */
  scan(
    listener: Listener,
    exchange: Exchange,
    scanner: { feed(chunk: Buffer | string): number | null },
    chunk: Buffer | string,
    where: CanaryWhere,
  ): boolean {
    if (scanner.feed(chunk) === null) return false;
    listener.closed = true;
    exchange.canary = where;
    exchange.finish('canary');
    for (const socket of listener.live) socket.destroy();
    this.#deps.onCanary?.(listener.context, where);
    return true;
  }

  /** Where `host:port` may be reached, or why not: a named route's target, or one checked public address. */
  async destination(
    listener: Listener,
    exchange: Exchange,
  ): Promise<{ readonly address: string; readonly port: number } | { readonly refused: Refusal }> {
    const decision = this.decideFor(listener, exchange.host, exchange.port, exchange.method);
    if (decision.kind === 'refuse') return { refused: decision.reason };
    if (decision.kind === 'route') {
      exchange.route = decision.route;
      return routeTarget(decision.target);
    }
    let addresses: readonly string[];
    try {
      addresses = await this.#resolve(exchange.host);
    } catch {
      return { refused: 'dns_failed' };
    }
    if (!this.addressesAllowed(addresses)) return { refused: 'private_address' };
    return { address: addresses[0] ?? '', port: exchange.port };
  }

  /** What the TLS the proxy opens itself trusts beyond the system's roots (none outside a test). */
  tlsOptions(): { readonly ca?: string } {
    return this.#deps.tlsCa === undefined ? {} : { ca: this.#deps.tlsCa };
  }

  connectTo(address: string, port: number): Socket {
    const socket = connect({ host: address, port });
    socket.setTimeout(this.#deps.connectTimeoutMs ?? 15_000, () => socket.destroy(new Error('connect timeout')));
    socket.once('connect', () => socket.setTimeout(0));
    return socket;
  }

  #track(listener: Listener, socket: Duplex): void {
    if (listener.live.has(socket)) return;
    listener.live.add(socket);
    socket.once('close', () => listener.live.delete(socket));
  }

  async #tunnel(listener: Listener, req: IncomingMessage, client: Duplex, head: Buffer): Promise<void> {
    const exchange = this.exchange(listener, 'CONNECT', req.headers['proxy-authorization']);
    client.on('error', () => undefined);
    const target = parseAuthority(req.url);
    if (target === null) {
      refuse(client, exchange, 'bad_request');
      return;
    }
    exchange.host = target.host;
    exchange.port = target.port;
    const scanner = this.canary.scanner(listener.policy?.canaries ?? []);
    if (this.scan(listener, exchange, scanner, req.url ?? '', 'target')) return;
    if (this.scan(listener, exchange, scanner, req.rawHeaders.join('\n'), 'headers')) return;
    const where = await this.destination(listener, exchange);
    if ('refused' in where) {
      refuse(client, exchange, where.refused);
      return;
    }
    const upstream = this.connectTo(where.address, where.port);
    let opened = false;
    upstream.once('connect', () => {
      opened = true;
      exchange.status = 200;
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      const send = (chunk: Buffer) => {
        if (this.scan(listener, exchange, scanner, chunk, 'tunnel')) return;
        exchange.bytesUp += chunk.length;
        upstream.write(chunk);
      };
      if (head.length > 0) send(head);
      client.on('data', send);
      client.on('end', () => upstream.end());
      upstream.on('data', (chunk: Buffer) => {
        exchange.bytesDown += chunk.length;
        client.write(chunk);
      });
      upstream.on('end', () => client.end());
    });
    upstream.on('error', () => {
      if (!opened) refuse(client, exchange, 'connect_failed', 502);
      else client.destroy();
    });
    // A client that leaves before the upstream answers is logged too (as a failed connect).
    const done = () => {
      exchange.finish(opened ? 'allowed' : 'connect_failed');
    };
    upstream.once('close', () => {
      client.destroy();
      done();
    });
    client.once('close', () => {
      upstream.destroy();
      done();
    });
  }
}

function routeTarget(target: NamedRoute): { readonly address: string; readonly port: number } {
  return { address: target.host, port: target.port };
}

/** A 403 (or 502) the tool in the sandbox can read, with the reason in a header; logged as refused. */
export function refuse(client: Duplex, exchange: Exchange, reason: Refusal, status = 403): void {
  exchange.status = status;
  exchange.finish(reason);
  const text = `Refused by the sandbox's egress proxy: ${REFUSAL_TEXT[reason]}.\n`;
  if (!client.writable) return;
  client.end(
    `HTTP/1.1 ${String(status)} ${status === 403 ? 'Forbidden' : 'Bad Gateway'}\r\n` +
      `X-Egress-Refused: ${reason}\r\nContent-Type: text/plain; charset=utf-8\r\n` +
      `Content-Length: ${String(Buffer.byteLength(text))}\r\nConnection: close\r\n\r\n${text}`,
  );
}

export type { Listener as ProxyListener };
