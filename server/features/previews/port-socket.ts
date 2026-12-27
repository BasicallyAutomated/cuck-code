/**
 * A runner port forward (runner/src/preview/forward.ts) as a Node stream, so the hub's HTTP client and the WebSocket
 * splice treat a port inside a network-`none` sandbox like any socket. Writes go to the runner as `portWrite` calls
 * (one at a time, in order, at most MAX_PORT_WRITE bytes each: a write resolves once the runner handed the bytes to
 * the engine); the port's answer arrives as `port.data` frames the `PortRouter` pushes in; one `port.end` ends it.
 *
 * Node's HTTP client takes it through `createConnection`, so it carries the few net.Socket methods that client
 * calls (no-ops: there is no TCP here).
 */
import { Duplex } from 'node:stream';
import { MAX_PORT_WRITE, type PortStream } from '../../../runner/src/preview/forward.ts';
import type { SandboxService } from '../sandboxes/service.ts';

/** How long a `portOpen` may take (the bridge's connect inside the sandbox). */
const OPEN_TIMEOUT_MS = 15_000;

export class PortSocket extends Duplex {
  readonly runnerId: string;
  readonly connId: string;
  readonly #sandboxes: SandboxService;
  readonly #router: PortRouter;
  #remoteEnded = false;
  /** net.Socket's flag: never connecting (the forward is open when this exists). */
  readonly connecting = false;

  constructor(sandboxes: SandboxService, router: PortRouter, runnerId: string, connId: string) {
    super({ allowHalfOpen: true });
    this.#sandboxes = sandboxes;
    this.#router = router;
    this.runnerId = runnerId;
    this.connId = connId;
  }

  /** A `port.data` frame (base64). */
  received(data: string): void {
    if (!this.destroyed) this.push(Buffer.from(data, 'base64'));
  }

  /** The `port.end` frame: the bridge exited (the port closed, or the bridge could not connect: `error`). */
  ended(error: string | null): void {
    this.#remoteEnded = true;
    this.#router.forget(this.runnerId, this.connId);
    if (error !== null && !this.destroyed) {
      this.destroy(new Error(error));
      return;
    }
    this.push(null);
  }

  override _read(): void {
    // Frames are pushed as they arrive (./module.ts routes them here).
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    void this.#send(chunk).then(
      () => {
        callback();
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : new Error(String(error)));
      },
    );
  }

  async #send(chunk: Buffer): Promise<void> {
    for (let at = 0; at < chunk.length; at += MAX_PORT_WRITE) {
      const piece = chunk.subarray(at, at + MAX_PORT_WRITE);
      await this.#sandboxes.call(this.runnerId, 'portWrite', { connId: this.connId, data: piece.toString('base64') });
    }
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (this.#remoteEnded) {
      callback();
      return;
    }
    this.#sandboxes.call(this.runnerId, 'portEnd', { connId: this.connId }).then(
      () => {
        callback();
      },
      () => {
        // The forward is already gone: nothing more to send.
        callback();
      },
    );
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    this.#router.forget(this.runnerId, this.connId);
    if (!this.#remoteEnded) {
      this.#remoteEnded = true;
      void this.#sandboxes.call(this.runnerId, 'portClose', { connId: this.connId }).catch(() => undefined);
    }
    callback(error);
  }

  // The net.Socket surface Node's HTTP client touches.
  setTimeout(_ms: number, callback?: () => void): this {
    if (callback !== undefined) this.once('timeout', callback);
    return this;
  }
  setNoDelay(): this {
    return this;
  }
  setKeepAlive(): this {
    return this;
  }
  ref(): this {
    return this;
  }
  unref(): this {
    return this;
  }
}

/** Routes the runners' `port.*` frames to their sockets; opens forwards. */
export class PortRouter {
  readonly #sandboxes: SandboxService;
  readonly #open = new Map<string, PortSocket>();
  /** Frames for a forward whose `portOpen` answer has not been read yet (bounded; ./module.ts never waits long). */
  readonly #early = new Map<string, PortStream[]>();
  /** Opens in flight: frames for unknown forwards are kept only meanwhile (a closed forward's late frames are not). */
  #pending = 0;

  constructor(sandboxes: SandboxService) {
    this.#sandboxes = sandboxes;
    sandboxes.onPorts((runnerId, frame) => {
      this.#frame(runnerId, frame);
    });
  }

  /** A forward to `port` on the sandbox's own loopback. */
  async open(runnerId: string, sandboxId: string, port: number): Promise<PortSocket> {
    this.#pending += 1;
    let opened: { readonly connId: string };
    try {
      opened = (await this.#sandboxes.call(runnerId, 'portOpen', { sandboxId, port }, OPEN_TIMEOUT_MS)) as {
        readonly connId: string;
      };
    } finally {
      this.#pending -= 1;
    }
    const { connId } = opened;
    const socket = new PortSocket(this.#sandboxes, this, runnerId, connId);
    this.#open.set(key(runnerId, connId), socket);
    const early = this.#early.get(key(runnerId, connId)) ?? [];
    this.#early.delete(key(runnerId, connId));
    for (const frame of early) this.#frame(runnerId, frame);
    if (this.#pending === 0) this.#early.clear();
    return socket;
  }

  forget(runnerId: string, connId: string): void {
    this.#open.delete(key(runnerId, connId));
  }

  /** Forwards open now (the idle check: a preview with a live socket is in use). */
  get size(): number {
    return this.#open.size;
  }

  close(): void {
    this.#sandboxes.onPorts(null);
    for (const socket of this.#open.values()) socket.destroy();
    this.#open.clear();
    this.#early.clear();
  }

  #frame(runnerId: string, frame: PortStream | null): void {
    if (frame === null) {
      // The runner's link dropped: its forwards are gone.
      for (const socket of [...this.#open.values()]) {
        if (socket.runnerId === runnerId) socket.ended('the runner disconnected');
      }
      return;
    }
    const socket = this.#open.get(key(runnerId, frame.connId));
    if (socket === undefined) {
      const waiting = this.#early.get(key(runnerId, frame.connId)) ?? [];
      if (this.#pending > 0 && waiting.length < EARLY_FRAMES && this.#early.size < EARLY_FORWARDS) {
        waiting.push(frame);
        this.#early.set(key(runnerId, frame.connId), waiting);
      }
      return;
    }
    if (frame.kind === 'port.data') socket.received(frame.data);
    else socket.ended(frame.error);
  }
}

const EARLY_FRAMES = 64;
const EARLY_FORWARDS = 256;

const key = (runnerId: string, connId: string): string => `${runnerId}\u0000${connId}`;
