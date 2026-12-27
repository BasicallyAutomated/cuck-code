/**
 * Port forwards into a sandbox (A2c.1, A2c.4): how the hub reaches a dev server or a game server that listens on the
 * sandbox's own loopback, WITHOUT giving the sandbox a network. Each forward is one exec of the bridge (./bridge.ts)
 * with stdin attached (./raw-session.ts): what the hub writes goes to the port, what the port answers comes back as
 * `port.data` stream frames, and one `port.end` closes it. The hub names a sandbox and a port, nothing else.
 *
 *  - Only this runner's own sandboxes (the same label-and-name check as every other op), only a running one, only an
 *    unprivileged port.
 *  - An open forward holds the sandbox from the idle stop (a page being viewed, a game being played), exactly as a
 *    command in flight does; when the last one closes the sandbox's idle clock starts again (A1.9's lifecycle).
 *  - Bounded: at most MAX_FORWARDS_PER_SANDBOX per sandbox and MAX_FORWARDS on the runner; a write is at most
 *    MAX_PORT_WRITE bytes and is answered only once the bytes are handed to the engine (the hub's writes wait on it).
 */
import { randomUUID } from 'node:crypto';
import type { ContainerInspect, EngineClient } from '../engine.ts';
import { RequestError } from '../strict.ts';
import { bridgeArgv } from './bridge.ts';
import type { RawSession } from './raw-session.ts';

/** What the runner streams for a forward. `data` is base64. */
export type PortStream =
  | { readonly kind: 'port.data'; readonly connId: string; readonly data: string }
  | { readonly kind: 'port.end'; readonly connId: string; readonly error: string | null };

/** Bytes per `port.data` frame (A0.4: frames of 64 KiB or less keep the link free of head-of-line blocking). */
export const PORT_CHUNK = 48 * 1024;
/** Bytes per `portWrite` from the hub. */
export const MAX_PORT_WRITE = 48 * 1024;
export const MAX_FORWARDS_PER_SANDBOX = 64;
export const MAX_FORWARDS = 512;
const STDERR_KEEP = 512;

export interface ForwardDeps {
  readonly engine: EngineClient;
  /** The runner's own-container check (label AND name prefix); throws `not_found` otherwise. */
  readonly owned: (sandboxId: string) => Promise<ContainerInspect>;
  /** Keeps the sandbox from the idle stop until the returned release is called. */
  readonly hold: (containerId: string) => () => void;
  readonly user: string;
  readonly emit: (frame: PortStream) => void;
}

interface Forward {
  readonly containerId: string;
  readonly session: RawSession;
  readonly release: () => void;
}

export class PortForwards {
  readonly #deps: ForwardDeps;
  readonly #open = new Map<string, Forward>();

  constructor(deps: ForwardDeps) {
    this.#deps = deps;
  }

  async open(sandboxId: string, port: number): Promise<{ readonly connId: string }> {
    const target = await this.#deps.owned(sandboxId);
    if (!target.State.Running) throw new RequestError('refused', 'The sandbox is stopped; ensure it first.');
    if (this.#open.size >= MAX_FORWARDS) throw new RequestError('refused', 'Too many open forwards on this runner.');
    const mine = [...this.#open.values()].filter((forward) => forward.containerId === target.Id).length;
    if (mine >= MAX_FORWARDS_PER_SANDBOX) {
      throw new RequestError('refused', 'Too many open forwards into this sandbox.');
    }
    const release = this.#deps.hold(target.Id);
    let session: RawSession;
    try {
      session = await this.#deps.engine.openRaw(target.Id, {
        argv: bridgeArgv(port),
        cwd: '/work',
        user: this.#deps.user,
        env: ['LANG=C.UTF-8'],
      });
    } catch (error) {
      release();
      throw error;
    }
    const connId = randomUUID();
    this.#open.set(connId, { containerId: target.Id, session, release });
    let stderr = '';
    session.onStderr((bytes) => {
      if (stderr.length < STDERR_KEEP) stderr += bytes.toString('utf8').slice(0, STDERR_KEEP - stderr.length);
    });
    session.onData((bytes) => {
      for (let at = 0; at < bytes.length; at += PORT_CHUNK) {
        this.#deps.emit({
          kind: 'port.data',
          connId,
          data: bytes.subarray(at, at + PORT_CHUNK).toString('base64'),
        });
      }
    });
    session.onEnd(() => {
      const forward = this.#open.get(connId);
      this.#open.delete(connId);
      forward?.release();
      void this.#deps.engine
        .execState(session.execId)
        .catch(() => ({ running: false, exitCode: null }))
        .then((state) => {
          const failed = state.exitCode !== null && state.exitCode !== 0;
          const reason = stderr.trim().split('\n')[0]?.slice(0, 200) ?? '';
          this.#deps.emit({
            kind: 'port.end',
            connId,
            error: failed ? reason || `the bridge exited with ${String(state.exitCode)}` : null,
          });
        });
    });
    return { connId };
  }

  /** Hands `bytes` to the port; resolves once the engine took them (backpressure for the hub's next write). */
  async write(connId: string, bytes: Buffer): Promise<void> {
    if (bytes.length > MAX_PORT_WRITE) throw new RequestError('invalid', 'data: too large for one write');
    const forward = this.#get(connId);
    if (forward.session.write(bytes)) return;
    await new Promise<void>((resolve) => {
      forward.session.onDrain(resolve);
      forward.session.onEnd(resolve);
    });
  }

  /** The hub has nothing more to send (an HTTP request fully written): the port reads end-of-file. */
  endInput(connId: string): void {
    this.#get(connId).session.endInput();
  }

  /** Closes the forward now (the viewer left); `port.end` follows. */
  close(connId: string): void {
    this.#get(connId).session.end();
  }

  /** Forwards still open (tests). */
  get size(): number {
    return this.#open.size;
  }

  #get(connId: string): Forward {
    const forward = this.#open.get(connId);
    // Only a forward this runner opened, and still open.
    if (forward === undefined) throw new RequestError('not_found', 'No such forward on this runner.');
    return forward;
  }
}
