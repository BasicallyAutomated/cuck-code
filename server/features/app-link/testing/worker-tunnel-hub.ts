/**
 * The hub's end of the worker tunnels for verify-worker-tunnel (2.4, capability `hubWorkerTunnel`), the way AutoHUB's
 * plugin and host carry them: `open` sends `workerTunnel.open` down and resolves with the AGENT's end of the tunnel (a
 * Duplex) once the app answers `opened`; the app's items are checked with the SDK's own rules (`checkWorkerTunnelUpItem`,
 * `seq`, `WorkerTunnelAllowance`) and anything broken closes the tunnel `protocol`, as the hub does. Credit is end to
 * end: this agent end grants the app APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW and re-grants what it consumed; it sends no
 * more than the app granted (unless a test asks it to misbehave, `sendRaw`).
 *
 * `agentDoor` stands in for the AutoHUB agent's in-process tunnel stream: a loopback TCP listener whose every
 * connection becomes one tunnel (the real agent has no listener at all; a test needs one because the worker client it
 * drives dials a URL). Every byte that crosses the "hub" both ways is kept (`captured`) so a test can check no
 * plaintext of the worker's session was ever visible here.
 */
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { Duplex } from 'node:stream';
import {
  APP_LINK_WORKER_TUNNEL_CREDIT_STEP,
  APP_LINK_WORKER_TUNNEL_FRAME_BYTES,
  APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
  checkWorkerTunnelUpItem,
  newWorkerTunnelId,
  workerTunnelBytes,
  workerTunnelChunks,
  WorkerTunnelAllowance,
  type AppLinkWorkerTunnelCloseReason,
  type AppLinkWorkerTunnelDownFrame,
  type AppLinkWorkerTunnelKind,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';

/** A tunnel the app refused or closed (`reason`), or one this end closed. */
export class TunnelClosed extends Error {
  override readonly name = 'TunnelClosed';
  readonly reason: string;
  constructor(reason: string) {
    super(`the tunnel closed: ${reason}`);
    this.reason = reason;
  }
}

interface HubTunnel {
  readonly id: string;
  readonly agentId: string;
  readonly kind: AppLinkWorkerTunnelKind;
  /** What the agent end may still send down (the app's grant). */
  up: WorkerTunnelAllowance | null;
  /** What the app may still send up (this end's grant). */
  readonly down: WorkerTunnelAllowance;
  outSeq: number;
  inSeq: number;
  unacked: number;
  readonly pending: { bytes: Uint8Array; readonly done: (error?: Error | null) => void }[];
  stream: Duplex | null;
  answer: ((opened: boolean, reason: string) => void) | null;
  done: boolean;
}

export class WorkerTunnelHub {
  readonly #send: (frame: AppLinkWorkerTunnelDownFrame) => boolean;
  readonly #tunnels = new Map<string, HubTunnel>();
  /** Every close, with who closed it (`app` = the app's item, `hub` = this end). */
  readonly closes: { readonly tunnelId: string; readonly reason: string; readonly by: 'app' | 'hub' }[] = [];
  /** Every byte that crossed here, both ways (ciphertext, if the tunnel is what it should be). */
  readonly captured: Buffer[] = [];
  /** Each tunnel's first bytes from the agent's end (the worker's TLS ClientHello, if it spoke TLS). */
  readonly firstUp = new Map<string, Buffer>();
  /** Every item the app sent up, as received. */
  readonly items: unknown[] = [];

  constructor(send: (frame: AppLinkWorkerTunnelDownFrame) => boolean) {
    this.#send = send;
  }

  get openTunnels(): number {
    return [...this.#tunnels.values()].filter((tunnel) => tunnel.stream !== null && !tunnel.done).length;
  }

  /** Opens one tunnel for `agentId`; resolves with the agent's end once the app answered `opened`. */
  open(agentId: string, kind: AppLinkWorkerTunnelKind = 'socket', timeoutMs = 10_000): Promise<Duplex> {
    const id = newWorkerTunnelId();
    const tunnel: HubTunnel = {
      id,
      agentId,
      kind,
      up: null,
      down: new WorkerTunnelAllowance(APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW),
      outSeq: 0,
      inSeq: 0,
      unacked: 0,
      pending: [],
      stream: null,
      answer: null,
      done: false,
    };
    this.#tunnels.set(id, tunnel);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#close(tunnel, 'timeout', true);
        reject(new TunnelClosed('timeout'));
      }, timeoutMs);
      tunnel.answer = (opened, reason) => {
        clearTimeout(timer);
        tunnel.answer = null;
        if (opened) resolve(this.#streamOf(tunnel));
        else reject(new TunnelClosed(reason));
      };
      if (
        !this.#send({
          type: 'workerTunnel.open',
          tunnelId: id,
          agentId,
          kind,
          window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
        })
      ) {
        clearTimeout(timer);
        this.#tunnels.delete(id);
        reject(new TunnelClosed('app-offline'));
      }
    });
  }

  /** Sends a frame as it is, past every rule (a misbehaving hub). */
  sendRaw(frame: AppLinkWorkerTunnelDownFrame): void {
    this.#send(frame);
  }

  /** The id of the newest tunnel (for `sendRaw`). */
  get lastTunnelId(): string | null {
    return [...this.#tunnels.keys()].at(-1) ?? null;
  }

  /** The link dropped: every tunnel ends (`link`), as the plugin does. */
  linkLost(): void {
    for (const tunnel of [...this.#tunnels.values()]) this.#close(tunnel, 'link', false);
  }

  /** One `workerTunnel.*` item of an accepted batch. */
  onItem(raw: unknown): void {
    this.items.push(raw);
    const item = checkWorkerTunnelUpItem(raw);
    const id = (raw as { tunnelId?: unknown } | null)?.tunnelId;
    const tunnel = typeof id === 'string' ? this.#tunnels.get(id) : undefined;
    if (tunnel === undefined || tunnel.done) return;
    if (item === null) {
      this.#close(tunnel, 'protocol', true);
      return;
    }
    switch (item.type) {
      case 'workerTunnel.opened':
        tunnel.up = new WorkerTunnelAllowance(item.window);
        tunnel.answer?.(true, '');
        return;
      case 'workerTunnel.data': {
        const bytes = workerTunnelBytes(item.data);
        if (tunnel.stream === null || item.seq !== tunnel.inSeq + 1 || !tunnel.down.spend(bytes.byteLength)) {
          this.#close(tunnel, 'protocol', true);
          return;
        }
        tunnel.inSeq = item.seq;
        this.captured.push(Buffer.from(bytes));
        tunnel.unacked += bytes.byteLength;
        if (tunnel.stream.push(Buffer.from(bytes))) this.#credit(tunnel);
        return;
      }
      case 'workerTunnel.credit':
        if (tunnel.up?.credit(item.bytes) !== true) {
          this.#close(tunnel, 'protocol', true);
          return;
        }
        this.#pump(tunnel);
        return;
      case 'workerTunnel.end':
        tunnel.stream?.push(null);
        return;
      case 'workerTunnel.close':
        this.closes.push({ tunnelId: tunnel.id, reason: item.reason, by: 'app' });
        tunnel.done = true;
        this.#tunnels.delete(tunnel.id);
        tunnel.answer?.(false, item.reason);
        tunnel.stream?.destroy();
        return;
    }
  }

  #streamOf(tunnel: HubTunnel): Duplex {
    const stream = new Duplex({
      allowHalfOpen: true,
      read: () => {
        this.#credit(tunnel);
      },
      write: (chunk: Buffer, _encoding, done) => {
        if (tunnel.done) {
          done(new TunnelClosed('closed'));
          return;
        }
        tunnel.pending.push({ bytes: new Uint8Array(chunk), done });
        this.#pump(tunnel);
      },
      final: (done) => {
        if (!tunnel.done) this.#send({ type: 'workerTunnel.end', tunnelId: tunnel.id });
        done();
      },
      destroy: (error, done) => {
        if (!tunnel.done) this.#close(tunnel, 'agent', true);
        done(error);
      },
    });
    tunnel.stream = stream;
    return stream;
  }

  #pump(tunnel: HubTunnel): void {
    while (!tunnel.done && tunnel.up !== null && tunnel.pending.length > 0) {
      const head = tunnel.pending[0];
      const room = tunnel.up.remaining;
      if (head === undefined || room === 0) return;
      const take = Math.min(room, head.bytes.byteLength, APP_LINK_WORKER_TUNNEL_FRAME_BYTES);
      const piece = head.bytes.subarray(0, take);
      tunnel.up.spend(take);
      this.captured.push(Buffer.from(piece));
      if (!this.firstUp.has(tunnel.id)) this.firstUp.set(tunnel.id, Buffer.from(piece));
      for (const data of workerTunnelChunks(piece)) {
        tunnel.outSeq += 1;
        this.#send({ type: 'workerTunnel.data', tunnelId: tunnel.id, seq: tunnel.outSeq, data });
      }
      head.bytes = head.bytes.subarray(take);
      if (head.bytes.byteLength === 0) {
        tunnel.pending.shift();
        head.done();
      }
    }
  }

  #credit(tunnel: HubTunnel): void {
    if (tunnel.done || tunnel.unacked < APP_LINK_WORKER_TUNNEL_CREDIT_STEP) return;
    const bytes = tunnel.unacked;
    if (!tunnel.down.credit(bytes)) return;
    tunnel.unacked = 0;
    this.#send({ type: 'workerTunnel.credit', tunnelId: tunnel.id, bytes });
  }

  #close(tunnel: HubTunnel, reason: AppLinkWorkerTunnelCloseReason, tell: boolean): void {
    if (tunnel.done) return;
    tunnel.done = true;
    this.#tunnels.delete(tunnel.id);
    this.closes.push({ tunnelId: tunnel.id, reason, by: 'hub' });
    if (tell) this.#send({ type: 'workerTunnel.close', tunnelId: tunnel.id, reason });
    for (const write of tunnel.pending.splice(0)) write.done(new TunnelClosed(reason));
    tunnel.answer?.(false, reason);
    tunnel.stream?.destroy();
  }
}

/**
 * A loopback door standing in for one agent's tunnel stream: each TCP connection becomes one tunnel of `kind` through
 * `hub` (refused ones are counted in `refusals` and the connection is reset).
 */
export async function agentDoor(
  hub: WorkerTunnelHub,
  agentId: string,
  kind: AppLinkWorkerTunnelKind,
): Promise<{ readonly url: string; readonly refusals: string[]; close(): Promise<void> }> {
  const refusals: string[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.pause();
    hub.open(agentId, kind).then(
      (tunnel) => {
        socket.on('error', () => tunnel.destroy());
        tunnel.on('error', () => socket.destroy());
        tunnel.on('close', () => socket.destroy());
        socket.pipe(tunnel).pipe(socket);
        socket.resume();
      },
      (error: unknown) => {
        refusals.push(error instanceof TunnelClosed ? error.reason : String(error));
        socket.resetAndDestroy();
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `https://127.0.0.1:${String(port)}`,
    refusals,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}
