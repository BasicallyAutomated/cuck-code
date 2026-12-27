/**
 * The hub's end of a port forward into a worker's sandbox (protocol 1.3 `port.open`, A2c.4;
 * packages/tool-host/src/wire/worker-ports.ts): a forward on an open lease's worker session, as a Node stream, so the
 * page proxy (server/features/previews/proxy.ts) treats a game server on a worker exactly like one in the hub's
 * sandbox (server/features/previews/port-socket.ts). Only through a lease the hub holds (its session is the forward's
 * `s`), and only on a worker that announced the port frames.
 *
 * Node's HTTP client takes it through `createConnection`, so it carries the few net.Socket methods that client calls
 * (no-ops: there is no TCP here).
 */
import { Duplex } from 'node:stream';
import { forwardPortRefusal, type WorkerPort } from '../../../packages/tool-host/src/wire/worker-ports.ts';
import { MachineRefusal, type MachinesService } from './service.ts';

export class WorkerPortSocket extends Duplex {
  readonly #port: WorkerPort;
  /** The forward ended from the worker's side (or the session's, or the connection's). */
  #remoteEnded = false;
  /** net.Socket's flag: never connecting (the forward is open when this exists). */
  readonly connecting = false;

  constructor(port: WorkerPort) {
    super({ allowHalfOpen: true });
    this.#port = port;
    port.onData((bytes) => {
      if (!this.destroyed) this.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    });
    port.onEnd((error) => {
      this.#remoteEnded = true;
      if (error !== null && !this.destroyed) {
        this.destroy(new Error(error));
        return;
      }
      this.push(null);
    });
  }

  /** The forward's name on the link (tests, the audit). */
  get forwardId(): string {
    return this.#port.id;
  }

  override _read(): void {
    // Bytes are pushed as they arrive.
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.#port.write(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)).then(
      () => {
        callback();
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : new Error(String(error)));
      },
    );
  }

  override _final(callback: (error?: Error | null) => void): void {
    // No half-close on the worker wire: the hub having nothing more to send ends the forward.
    this.#endForward();
    callback();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    this.#endForward();
    callback(error);
  }

  /** Tells the worker the forward is over (once; never after the worker ended it). */
  protected endsForward(): boolean {
    return true;
  }

  #endForward(): void {
    if (this.#remoteEnded || this.#port.ended || !this.endsForward()) return;
    this.#port.end();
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

/**
 * Opens a forward to `port` in the sandbox of the lease's worker session; refused (MachineRefusal) when the port is
 * out of PORT_MIN..PORT_MAX (before anything is sent), the lease is not open on a connected link, or the worker does
 * not serve port forwards. `Socket` lets a verify mutant swap the
 * stream (one that never ends its forward).
 */
export function openLeasePort(
  machines: MachinesService,
  leaseId: string,
  port: number,
  Socket: new (port: WorkerPort) => WorkerPortSocket = WorkerPortSocket,
): WorkerPortSocket {
  // Before anything is sent: a port the worker cannot parse would fail its whole connection (every session on it).
  const outOfRange = forwardPortRefusal(port);
  if (outOfRange !== null)
    throw new MachineRefusal('unsupported', `The machine cannot forward that port: ${outOfRange}.`);
  const live = machines.liveLease(leaseId);
  if (live?.link.connected !== true) throw new MachineRefusal('offline', 'The machine is not connected.');
  const opened = live.link.openPort(leaseId, port);
  if (opened.port === null)
    throw new MachineRefusal('unsupported', `The machine opens no port forwards: ${opened.refused}`);
  return new Socket(opened.port);
}
