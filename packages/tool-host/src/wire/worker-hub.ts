/**
 * The hub's end of a worker connection (protocol 1.2, ../protocol/worker.ts): one `WorkerLink` per paired machine,
 * holding its current socket (a reconnect replaces it) and any number of sessions. Each session is an ordinary
 * `RemoteToolHost` (./client.ts) over a virtual channel, so a session on a worker is used exactly like a host behind
 * any other wire, and every v1 case of the conformance suite passes through the envelope unchanged.
 *
 * What the link adds: the envelope, `ack` for every result it receives, frames queued while the worker is offline
 * (bounded; sent in order on reattach), and `resume`. After each (re)connect the worker's first frame is its journal:
 *  - a call it lists as `running` or `done` is waited for (a `done` result is resent by the worker);
 *  - a call it lists as `lost` was running when the worker process restarted: the session gets
 *    `internal: host restarted` and the call is never sent again;
 *  - a call it does not list never reached it (it journals before running), so it is sent again.
 * Authentication (pairing, the device key's challenge) happens before `attach`: it is the machines feature's.
 */
import { toolError } from '../protocol/errors.ts';
import { checkPeerFrame, type PeerProtocol } from '../protocol/negotiate.ts';
import { parseWorkerFrame13 } from '../protocol/validate-worker.ts';
import {
  checkUpFrame,
  parseResume,
  parseSessionClose,
  parseTransferResult,
  parseTreeInventoryFrame,
  parseTreeResultFrame,
} from '../protocol/validate-worker-up.ts';
import type { LaneResult } from '../protocol/worker-frames.ts';
import type { PermissionMode } from '../protocol/permissions.ts';
import { WORKER_LIMITS } from '../protocol/limits.ts';
import type {
  ResumeEntry,
  SessionCloseReason,
  SessionOpenMessage,
  TransferOrder,
  TransferResult,
  WorkerJobLimits,
  WorkerPlacement,
  WorkerSessionId,
} from '../protocol/worker.ts';
import type { FrameChannel } from './channel.ts';
import { connectToolHost, type ConnectOptions, type RemoteToolHost } from './client.ts';
import { Frame13Calls, type LaneOrder, type ScreenOrder, type ScreenShot } from './worker-calls13.ts';
import { decodeBinaryFrame, FrameAssembler, FrameScheduler, type WorkerSocket } from './worker-mux.ts';
import { forwardPortRefusal, HubPortForwards, type WorkerPort } from './worker-ports.ts';
import { HubTerminals, type WorkerTerminal } from './worker-terminals.ts';
import { TransferCalls } from './worker-transfer.ts';
import { TreeCalls, type TreeOrder } from './worker-trees.ts';
import type { TreeInventoryMessage, TreeResult } from '../protocol/worker-trees.ts';
import { XferFailed, XferStreams, type XferIncoming } from './worker-xfer.ts';

/**
 * What the hub does with a frames-road order's bytes (1.3 transfer in frames, ./worker-xfer.ts): a clone SENDS the
 * bundle; a collect or a lane push RECEIVES it, the reader writing it where it goes.
 */
export type XferBytes =
  | { readonly send: AsyncIterable<Uint8Array> | Iterable<Uint8Array> }
  | { readonly receive: (incoming: XferIncoming) => Promise<void>; readonly maxBytes: number };

export interface WorkerLinkOptions {
  readonly maxFrameBytes?: number;
  /** Frames held while the worker is offline; past it new calls fail at once (`cancelled`). Default 1000. */
  readonly maxQueued?: number;
  /** The largest reassembled frame accepted (default 32 MiB). */
  readonly maxMessageBytes?: number;
  /** A frame the link could not read (the socket is then closed). */
  readonly onProtocolError?: (message: string) => void;
}

export interface WorkerSession extends RemoteToolHost {
  readonly s: WorkerSessionId;
  /** Resolves when the session ends, with why (the worker's or ours). */
  readonly ended: Promise<SessionCloseReason>;
  /** Ends the session: the worker disposes its host, which stops every process it started (the kill switch). */
  end(reason: SessionCloseReason): void;
}

interface HubSession {
  readonly frames: ((frame: string) => void)[];
  readonly closes: (() => void)[];
  /** Calls sent and not answered: their frame, and whether a socket has carried it yet. */
  readonly inflight: Map<string, { readonly frame: string; sent: boolean }>;
  readonly finish: (reason: SessionCloseReason) => void;
  done: boolean;
}

interface Parsed {
  readonly type?: unknown;
  readonly id?: unknown;
  readonly requestId?: unknown;
  readonly s?: unknown;
}

export class WorkerLink {
  readonly #scheduler: FrameScheduler;
  readonly #assembler: FrameAssembler;
  readonly #maxQueued: number;
  readonly #onProtocolError: (message: string) => void;
  readonly #sessions = new Map<WorkerSessionId, HubSession>();
  readonly #transfers = new TransferCalls();
  readonly #calls13 = new Frame13Calls();
  /** Protocol 1.5 working-tree orders (device-level: no session). */
  readonly #trees = new TreeCalls();
  readonly #inventoryListeners: ((inventory: TreeInventoryMessage) => void)[] = [];
  readonly #detachListeners: (() => void)[] = [];
  readonly #connectListeners: (() => void)[] = [];
  readonly #ports = new HubPortForwards();
  /** Terminals (A3.6): unlike forwards they outlive a dropped socket (./worker-terminals.ts). */
  readonly #terminals = new HubTerminals();
  /** 1.3 transfer in frames: bundles riding this connection (a lease relayed through AutoHUB, L.20). */
  readonly #xfer = new XferStreams((s, id, frame) => {
    this.#scheduler.enqueue(s, id, frame);
  });
  /** What the worker said it speaks (its self-report); a 1.3 frame goes only to a peer that speaks and announces it. */
  #peer: PeerProtocol = { protocol: '1.2' };
  #socket: WorkerSocket | null = null;
  /** The current socket has delivered the worker's `resume`. */
  #resumed = false;

  constructor(options: WorkerLinkOptions = {}) {
    this.#scheduler = new FrameScheduler(
      options.maxFrameBytes === undefined ? {} : { maxFrameBytes: options.maxFrameBytes },
    );
    this.#assembler = new FrameAssembler(options.maxMessageBytes ?? 32 * 1024 * 1024);
    this.#maxQueued = options.maxQueued ?? 1000;
    this.#onProtocolError = options.onProtocolError ?? (() => undefined);
  }

  get connected(): boolean {
    return this.#socket !== null && this.#resumed;
  }

  get sessionIds(): readonly WorkerSessionId[] {
    return [...this.#sessions.keys()];
  }

  /** A newly authenticated socket for this worker; replaces the previous one. Nothing is sent before its `resume`. */
  attach(socket: WorkerSocket, peer?: PeerProtocol): void {
    if (peer !== undefined) this.#peer = peer;
    const previous = this.#socket;
    this.#detach();
    previous?.close();
    this.#socket = socket;
    this.#assembler.reset();
    socket.onText((frame) => {
      if (this.#socket === socket) this.#receive(frame);
    });
    socket.onBinary((bytes) => {
      if (this.#socket !== socket) return;
      try {
        const { header, bytes: chunk } = decodeBinaryFrame(bytes);
        if (this.#calls13.wantsBytes(header.s, header.id)) {
          this.#calls13.bytes(header.id, header.offset, chunk, header.final);
          return;
        }
        const text = this.#assembler.push(bytes);
        if (text !== null) this.#receive(text);
      } catch (error) {
        this.#fail(error instanceof Error ? error.message : 'bad binary frame');
      }
    });
    socket.onClose(() => {
      if (this.#socket === socket) this.#detach();
    });
  }

  /** Opens a session on the worker and greets its host (queued if the worker is offline). */
  openSession(
    s: WorkerSessionId,
    root: string,
    permissionMode: PermissionMode,
    options: ConnectOptions & { readonly placement?: WorkerPlacement; readonly limits?: WorkerJobLimits } = {},
  ): Promise<WorkerSession> {
    if (this.#sessions.has(s)) return Promise.reject(new Error(`session ${s} is already open`));
    let finish: (reason: SessionCloseReason) => void = () => undefined;
    const ended = new Promise<SessionCloseReason>((resolve) => {
      finish = resolve;
    });
    const session: HubSession = { frames: [], closes: [], inflight: new Map(), finish, done: false };
    this.#sessions.set(s, session);
    const { placement, limits, ...connect } = options;
    const open: SessionOpenMessage = {
      type: 'session.open',
      s,
      root,
      permissionMode,
      ...(placement === undefined || placement === 'direct' ? {} : { placement }),
      ...(limits === undefined ? {} : { limits }),
    };
    this.#scheduler.enqueue(s, '-', JSON.stringify(open));
    const channel: FrameChannel = {
      send: (frame) => {
        this.#sendFromSession(s, session, frame);
      },
      onFrame: (listener) => void session.frames.push(listener),
      onClose: (listener) => void session.closes.push(listener),
      close: () => {
        this.#endSession(s, 'done', true);
      },
    };
    return connectToolHost(channel, connect).then((remote) => ({
      ...remote,
      s,
      ended,
      end: (reason: SessionCloseReason) => {
        this.#endSession(s, reason, true);
      },
    }));
  }

  /**
   * Ends session `s` here and tells the worker, whether or not its host said hello: for a caller that gave up on its
   * opening (a hello that never came). Its waiters are answered as for any ended session.
   */
  endSession(s: WorkerSessionId, reason: SessionCloseReason): void {
    this.#endSession(s, reason, true);
  }

  /** Sync or collect a session's folder (A3.5, ./worker-transfer.ts): the worker's answer, or a refusal. */
  transfer(s: WorkerSessionId, order: TransferOrder, timeoutMs?: number): Promise<TransferResult> {
    if (!this.#sessions.has(s)) return Promise.resolve({ ok: false, error: 'no such session' });
    const send = (frame: string): void => {
      this.#scheduler.enqueue(null, '-', frame);
    };
    return this.#transfers.send(s, order, send, timeoutMs);
  }

  /**
   * Sync or collect with the bundle riding THIS connection (1.3 transfer in frames, ./worker-xfer.ts): `bytes.send`
   * for a clone, `bytes.receive` for a collect. Refused unless the worker announces the `xfer.*` frames. The answer is
   * the worker's, unless the bytes themselves failed on this side (then that refusal).
   */
  transferInFrames(
    s: WorkerSessionId,
    order: TransferOrder,
    bytes: XferBytes,
    timeoutMs?: number,
  ): Promise<TransferResult> {
    if (!this.#sessions.has(s)) return Promise.resolve({ ok: false, error: 'no such session' });
    const refused = this.xferRefusal();
    if (refused !== null) return Promise.resolve({ ok: false, error: refused });
    const framed = { ...order, road: 'frames' as const, path: '', token: '' };
    return this.#withBytes(s, bytes, (onId) => this.#transfers.send(s, framed, this.#control, timeoutMs, onId));
  }

  /** A lane clone or push with its bundle riding this connection (1.3 transfer in frames). */
  laneInFrames(s: WorkerSessionId, order: LaneOrder, bytes: XferBytes, timeoutMs?: number): Promise<LaneResult> {
    if (!this.#sessions.has(s)) return Promise.resolve({ ok: false, error: 'no such session' });
    const refused = checkPeerFrame(order.type, this.#peer)?.message ?? this.xferRefusal();
    if (refused !== null) return Promise.resolve({ ok: false, error: refused });
    const framed = { ...order, road: 'frames' as const, path: '', token: '' };
    return this.#withBytes(s, bytes, (onId) => this.#calls13.lane(s, framed, this.#control, timeoutMs, onId));
  }

  /** Why this worker may not be sent a frames-road order (it does not announce `xfer.*`), or null when it may. */
  xferRefusal(): string | null {
    return checkPeerFrame('xfer.chunk', this.#peer)?.message ?? null;
  }

  async #withBytes<R extends { readonly ok: boolean }>(
    s: WorkerSessionId,
    bytes: XferBytes,
    ask: (onId: (id: string) => void) => Promise<R>,
  ): Promise<R | { readonly ok: false; readonly error: string }> {
    let moving: Promise<unknown> = Promise.resolve();
    let transferId = '';
    const answer = ask((id) => {
      transferId = id;
      if ('send' in bytes) moving = this.#xfer.send(s, id, bytes.send);
      else {
        const incoming = this.#xfer.receive(s, id, { maxBytes: bytes.maxBytes });
        moving = bytes.receive(incoming).then(() => incoming.done);
        // The reader gave up: the worker is told, and its answer then says so.
        moving.catch((error: unknown) => {
          incoming.fail(error instanceof Error ? error.message.slice(0, 300) : 'the bundle could not be kept');
        });
      }
    });
    const outcome = moving.then(
      () => null,
      (error: unknown) => error,
    );
    const result = await answer;
    // A refusal (or no answer) ends the bytes too, whichever way they were going.
    if (!result.ok) this.#xfer.cancel(s, transferId, 'error' in result ? String(result.error) : 'refused');
    const moved = await outcome;
    if (result.ok && moved !== null)
      return { ok: false, error: moved instanceof XferFailed ? moved.message : 'the bundle did not arrive intact' };
    return result;
  }

  /** A lane clone or push on a session's worker (protocol 1.3, A3.13): refused unless the worker speaks it. */
  lane(s: WorkerSessionId, order: LaneOrder, timeoutMs?: number): Promise<LaneResult> {
    if (!this.#sessions.has(s)) return Promise.resolve({ ok: false, error: 'no such session' });
    const refused = checkPeerFrame(order.type, this.#peer);
    if (refused !== null) return Promise.resolve({ ok: false, error: refused.message });
    return this.#calls13.lane(s, order, this.#control, timeoutMs);
  }

  /**
   * A working-tree order on the device (protocol 1.5, ../protocol/worker-trees.ts): refused unless it speaks 1.5,
   * announces the frame and is connected (a tree order is never queued here: the hub's durable queue holds a wipe).
   */
  tree(order: TreeOrder, timeoutMs?: number): Promise<TreeResult> {
    const refused = this.treeRefusal(order.type);
    if (refused !== null) return Promise.resolve({ ok: false, reason: 'error', error: refused });
    return this.#trees.send(order, this.#control, timeoutMs);
  }

  /** Why `frame` may not go to this device now (too old, not announced, not connected), or null when it may. */
  treeRefusal(frame: TreeOrder['type']): string | null {
    if (!this.connected) return 'The device is not connected.';
    return checkPeerFrame(frame, this.#peer)?.message ?? null;
  }

  /** Hears every `tree.inventory` the device sends (on each connect and after each change). */
  onTreeInventory(listener: (inventory: TreeInventoryMessage) => void): void {
    this.#inventoryListeners.push(listener);
  }

  /** Hears each time the worker's `resume` arrives: from then on the link is `connected` and takes orders. */
  onConnected(listener: () => void): void {
    this.#connectListeners.push(listener);
  }

  /** Hears each time the link loses its socket (the device went offline; it may come back). */
  onDetach(listener: () => void): void {
    this.#detachListeners.push(listener);
  }

  /** A screenshot of the session's worker's own screen (protocol 1.3, A3.23): refused unless the worker serves it. */
  screenCapture(s: WorkerSessionId, order: ScreenOrder = {}, timeoutMs?: number): Promise<ScreenShot> {
    if (!this.#sessions.has(s)) return Promise.resolve({ ok: false, reason: 'unsupported', error: 'no such session' });
    const refused = checkPeerFrame('screen.capture', this.#peer);
    if (refused !== null) return Promise.resolve({ ok: false, reason: 'unsupported', error: refused.message });
    return this.#calls13.screen(s, order, this.#control, timeoutMs);
  }

  /**
   * A port forward into the session's sandbox on the worker (protocol 1.3 `port.open`, A2c.4): refused (null, and
   * why) unless the worker speaks 1.3 and announces it, and the port is one a forward may name (PORT_MIN..PORT_MAX);
   * then the worker answers with the port's bytes, or `port.end`.
   */
  openPort(
    s: WorkerSessionId,
    port: number,
  ): { readonly port: WorkerPort; readonly refused: null } | { readonly port: null; readonly refused: string } {
    if (!this.#sessions.has(s)) return { port: null, refused: 'no such session' };
    const refused = this.portRefusal() ?? this.portRangeRefusal(port);
    if (refused !== null) return { port: null, refused };
    const forward = this.#ports.open(s, port, (session, id, frame, onSent) => {
      this.#scheduler.enqueue(session, id, frame, onSent);
    });
    return { port: forward, refused: null };
  }

  /** Why this worker may not be sent `port.open` (it does not speak or announce it), or null when it may. */
  portRefusal(): string | null {
    return checkPeerFrame('port.open', this.#peer)?.message ?? null;
  }

  /**
   * Why `port` may not be named in a `port.open` (out of PORT_MIN..PORT_MAX), or null: refused here, before sending,
   * because the worker fails the whole connection on a frame it cannot parse, dropping every session on the link.
   */
  portRangeRefusal(port: number): string | null {
    return forwardPortRefusal(port);
  }

  /** Forwards open on this link now. */
  get openPorts(): number {
    return this.#ports.size;
  }

  /**
   * A terminal in the session's place on the worker (protocol 1.3 `tty.open`, A3.6: its sandbox, or the machine inside
   * a Direct lease's scope): refused (null, and why) unless the worker speaks 1.3 and announces it. Its output is
   * numbered, and it outlives a dropped connection: after the worker reconnects the link asks for the output from where
   * it is, so nothing is lost or delivered twice.
   */
  openTerminal(
    s: WorkerSessionId,
    size: { readonly cols: number; readonly rows: number; readonly cwd?: string },
  ):
    | { readonly terminal: WorkerTerminal; readonly refused: null }
    | { readonly terminal: null; readonly refused: string } {
    if (!this.#sessions.has(s)) return { terminal: null, refused: 'no such session' };
    const refused = this.terminalRefusal();
    if (refused !== null) return { terminal: null, refused };
    return { terminal: this.#terminals.open(s, size, this.#sessionFrame), refused: null };
  }

  /** Why this worker may not be sent `tty.open` (it does not speak or announce it), or null when it may. */
  terminalRefusal(): string | null {
    return checkPeerFrame('tty.open', this.#peer)?.message ?? null;
  }

  /** Terminals open on this link now. */
  get openTerminals(): number {
    return this.#terminals.size;
  }

  /**
   * Drops the current socket the way a failed network does (sessions, their calls and terminals stay; the worker
   * reconnects and resumes). The machines feature uses it for a connection it judged dead; tests to cut the link.
   */
  drop(): void {
    const socket = this.#socket;
    this.#detach();
    socket?.close();
  }

  /** Sends a frame on a session's own lane (in order with its other frames). */
  readonly #sessionFrame = (session: WorkerSessionId, id: string, frame: string): void => {
    this.#scheduler.enqueue(session, id, frame);
  };

  /** Sends a control frame of the connection's own (it goes before any session's). */
  readonly #control = (frame: string): void => {
    this.#scheduler.enqueue(null, '-', frame);
  };

  /** Ends every session and the socket. */
  close(): void {
    for (const s of [...this.#sessions.keys()]) this.#endSession(s, 'worker_shutdown', true);
    this.#terminals.dropAll('the link closed');
    this.#socket?.close();
    this.#detach();
  }

  #sendFromSession(s: WorkerSessionId, session: HubSession, frame: string): void {
    if (session.done) return;
    const message = JSON.parse(frame) as Parsed;
    const id =
      typeof message.id === 'string' ? message.id : typeof message.requestId === 'string' ? message.requestId : '-';
    if (message.type === 'shutdown') {
      this.#endSession(s, 'done', true);
      return;
    }
    const enveloped = JSON.stringify({ ...message, s });
    if (message.type === 'call') {
      if (!this.connected && this.#scheduler.pending >= this.#maxQueued) {
        this.#deliver(session, {
          type: 'result',
          id,
          ok: false,
          error: toolError('cancelled', 'the worker is offline and its queue is full'),
        });
        return;
      }
      const entry = { frame: enveloped, sent: false };
      session.inflight.set(id, entry);
      this.#scheduler.enqueue(s, id, enveloped, () => {
        entry.sent = true;
      });
      return;
    }
    this.#scheduler.enqueue(s, id, enveloped);
  }

  /**
   * One text frame from the worker. Everything a worker sends is untrusted: the envelope and every connection and
   * device frame are checked for shape and size before anything acts on them (../protocol/validate-worker-up.ts,
   * ../protocol/validate-worker.ts), and nothing a frame holds can throw past this method: a frame that does not
   * check out closes the socket (the worker reconnects and resumes), never the process.
   */
  #receive(text: string): void {
    try {
      this.#receiveChecked(text);
    } catch (error) {
      this.#fail(error instanceof Error ? error.message.slice(0, 300) : 'a malformed frame');
    }
  }

  #receiveChecked(text: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.#fail('a frame is not JSON');
      return;
    }
    const message = checkUpFrame(parsed);
    if (message.type === 'resume') {
      this.#resume(parseResume(message));
      return;
    }
    if (!this.#resumed) {
      this.#fail('the worker spoke before its resume');
      return;
    }
    // Protocol 1.5: working-tree frames belong to the device, not a session (no `s`).
    if (message.type === 'tree.inventory') {
      const inventory = parseTreeInventoryFrame(message);
      for (const listener of this.#inventoryListeners) listener(inventory);
      return;
    }
    if (message.type === 'tree.result') {
      this.#trees.settle(parseTreeResultFrame(message));
      return;
    }
    const s = message['s'];
    if (typeof s !== 'string') {
      this.#fail('a frame without its session');
      return;
    }
    const session = this.#sessions.get(s);
    if (message.type === 'session.close') {
      this.#endSession(s, parseSessionClose(message).reason, false);
      return;
    }
    if (message.type === 'transfer.result') {
      this.#transfers.settle(parseTransferResult(message));
      return;
    }
    if (this.#xfer.frame(message, text.length)) return;
    if (message.type === 'port.data' || message.type === 'port.end') {
      const frame = parseWorkerFrame13(message);
      if (frame.type === 'port.data' || frame.type === 'port.end') this.#ports.frame(frame);
      return;
    }
    if (message.type === 'tty.output' || message.type === 'tty.exit') {
      const frame = parseWorkerFrame13(message);
      if (frame.type === 'tty.output' || frame.type === 'tty.exit') this.#terminals.frame(frame);
      return;
    }
    if (message.type === 'lane.result' || message.type === 'screen.capture.result') {
      const frame = parseWorkerFrame13(message);
      if (frame.type === 'lane.result') this.#calls13.settleLane(frame);
      else if (frame.type === 'screen.capture.result') this.#calls13.settleScreen(frame);
      return;
    }
    const { s: _s, ...inner } = message as Record<string, unknown>;
    if (inner['type'] === 'result' && typeof inner['id'] === 'string') {
      this.#scheduler.enqueue(null, inner['id'], JSON.stringify({ type: 'ack', s, id: inner['id'] }));
      if (!session?.inflight.delete(inner['id'])) return; // A resent duplicate.
    }
    if (session !== undefined) this.#deliver(session, inner);
  }

  #resume(entries: readonly ResumeEntry[]): void {
    const listed = new Map(entries.map((entry) => [`${entry.s}\u0000${entry.id}`, entry.state]));
    for (const entry of entries) {
      const session = this.#sessions.get(entry.s);
      if (!session?.inflight.has(entry.id)) {
        // Nobody waits for it any more: let the worker forget it.
        this.#scheduler.enqueue(null, entry.id, JSON.stringify({ type: 'ack', s: entry.s, id: entry.id }));
      }
    }
    for (const [s, session] of this.#sessions) {
      for (const [id, call] of session.inflight) {
        const state = listed.get(`${s}\u0000${id}`);
        if (state === 'lost') {
          session.inflight.delete(id);
          this.#scheduler.enqueue(null, id, JSON.stringify({ type: 'ack', s, id }));
          this.#deliver(session, { type: 'result', id, ok: false, error: toolError('internal', 'host restarted') });
        } else if (state === undefined && call.sent) {
          call.sent = false;
          this.#scheduler.enqueue(s, id, call.frame, () => {
            call.sent = true;
          });
        }
      }
    }
    this.#resumed = true;
    if (this.#socket !== null) this.#scheduler.attach(this.#socket);
    for (const listener of this.#connectListeners) listener();
    // Terminals outlive the socket: each asks for its output from where the hub's copy ends.
    this.#terminals.resume(this.#sessionFrame);
    // So do transfers in frames: each side says how far it got, the sender goes on from there.
    this.#xfer.resume();
  }

  #deliver(session: HubSession, message: object): void {
    const frame = JSON.stringify(message);
    for (const listener of session.frames) listener(frame);
  }

  #endSession(s: WorkerSessionId, reason: SessionCloseReason, tellWorker: boolean): void {
    const session = this.#sessions.get(s);
    if (session === undefined || session.done) return;
    session.done = true;
    this.#sessions.delete(s);
    this.#scheduler.dropSession(s);
    this.#transfers.dropSession(s);
    this.#calls13.dropSession(s);
    this.#xfer.dropSession(s);
    this.#ports.dropSession(s, 'the session ended');
    this.#terminals.dropSession(s, 'the session ended');
    if (tellWorker) this.#scheduler.enqueue(null, '-', JSON.stringify({ type: 'session.close', s, reason }));
    for (const listener of session.closes) listener();
    session.finish(reason);
  }

  #detach(): void {
    // A forward never outlives its connection (./worker-ports.ts): bytes in flight may have died with the socket.
    this.#ports.dropAll('the worker disconnected');
    const had = this.#socket !== null;
    this.#socket = null;
    this.#resumed = false;
    this.#scheduler.detach();
    // A tree order's answer would come on the dropped socket: the caller re-queues it (the inventory says what ran).
    this.#trees.dropAll();
    if (had) for (const listener of this.#detachListeners) listener();
  }

  #fail(message: string): void {
    this.#onProtocolError(message);
    const socket = this.#socket;
    this.#detach();
    socket?.close();
  }
}

/** Exported for the worker side: the reconnect delay for attempt `n` (0-based), with jitter in [0, 1). */
export function reconnectDelay(attempt: number, jitter: number): number {
  const base = Math.min(WORKER_LIMITS.reconnectMaxMs, WORKER_LIMITS.reconnectInitialMs * 2 ** attempt);
  return Math.round(base * (0.75 + jitter * 0.5));
}
