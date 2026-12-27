/**
 * The worker's end of its connection (protocol 1.2, ../protocol/worker.ts): it serves one ToolHost per session
 * (`session.open` → `createHost`, then ./server.ts over a virtual channel, so the host sees an ordinary v1 client),
 * journals every call before it runs (./worker-journal.ts), holds each result until the hub acknowledges it, and
 * opens every (re)connect with `resume`. A session the hub closes has its host disposed, which stops every process
 * it started: that is how a lease's kill switch reaches a worker.
 *
 * `WorkerSide.start` after a process restart turns what the journal still holds into `lost` entries and tells the
 * hub, once, that the sessions of the previous process are gone (`session.close`, `worker_shutdown`).
 */
import type { ToolHost } from '../host/types.ts';
import type {
  SessionCloseReason,
  SessionOpenMessage,
  TransferMessage,
  TransferResult,
  WorkerSessionId,
} from '../protocol/worker.ts';
import { parseWorkerFrame13 } from '../protocol/validate-worker.ts';
import type {
  LaneCloneMessage,
  LanePushMessage,
  LaneResult,
  PortOpenMessage,
  ScreenCaptureMessage,
  ScreenCaptureResult,
  TtyOpenMessage,
} from '../protocol/worker-frames.ts';
import {
  TREE_INVENTORY_MIN_INTERVAL_MS,
  type TreeInventoryMessage,
  type TreeOp,
  type TreeResult,
} from '../protocol/worker-trees.ts';
import type { FrameChannel } from './channel.ts';
import type { TreeOrder } from './worker-trees.ts';
import { serveToolHost } from './server.ts';
import type { WorkerJournal } from './worker-journal.ts';
import { FrameAssembler, FrameScheduler, type WorkerSocket } from './worker-mux.ts';
import { WorkerPortForwards, type PortConnection, type PortEvents } from './worker-ports.ts';
import { WorkerTerminals, type TerminalEvents, type TerminalProcess } from './worker-terminals.ts';
import { xferRoad, XferStreams, type XferRoad } from './worker-xfer.ts';

export interface WorkerSideOptions {
  readonly journal: WorkerJournal;
  /** A host for a new session; throw to refuse it (a root this worker does not allow). */
  readonly createHost: (open: SessionOpenMessage) => Promise<ToolHost>;
  readonly maxFrameBytes?: number;
  readonly maxMessageBytes?: number;
  readonly onProtocolError?: (message: string) => void;
  /**
   * Sync or collect a session's folder (A3.5): the order and the session it names (open, its host made). Absent:
   * every transfer is refused.
   */
  readonly onTransfer?: (
    order: TransferMessage,
    open: SessionOpenMessage,
    /** 1.3 transfer in frames: present when the order says `road: 'frames'` (its bytes ride this connection). */
    road?: XferRoad,
  ) => Promise<TransferResult>;
  /**
   * Protocol 1.3 (A3.13): clone a lane's folder from the hub, or push its branch back. Absent: refused (and the
   * worker should not announce `lane.clone` / `lane.push`).
   */
  readonly onLane?: (
    order: LaneCloneMessage | LanePushMessage,
    open: SessionOpenMessage,
    /** 1.3 transfer in frames: present when the order says `road: 'frames'`. */
    road?: XferRoad,
  ) => Promise<LaneResult>;
  /**
   * Protocol 1.3 (A3.23): a screenshot of this machine's screen, its bytes beside the result. Absent: `unsupported`.
   */
  readonly onScreen?: (order: ScreenCaptureMessage, open: SessionOpenMessage) => Promise<WorkerScreenShot>;
  /**
   * Protocol 1.3 (A2c.4): a forward to `order.port` in the session's sandbox; report the port's bytes and end through
   * `events`, throw to refuse. Absent: every `port.open` gets `port.end` with an error (and the worker should not
   * announce the port frames).
   */
  readonly onPort?: (order: PortOpenMessage, open: SessionOpenMessage, events: PortEvents) => Promise<PortConnection>;
  /**
   * Protocol 1.3 (A3.6): a terminal in the session's place (its sandbox; for a Direct session the machine, in the
   * lease's scope); report its output and exit through `events`, throw to refuse. Absent: every `tty.open` gets
   * `tty.exit` with an error (and the worker should not announce the terminal frames).
   */
  readonly onTerminal?: (
    order: TtyOpenMessage,
    open: SessionOpenMessage,
    events: TerminalEvents,
  ) => Promise<TerminalProcess>;
  /**
   * Protocol 1.5 (../protocol/worker-trees.ts): this device's working trees. `inventory` lists them (sent after each
   * `resume` and after each change), `run` does one hub order. Absent: every tree order is refused (and the worker
   * should not announce the tree frames).
   */
  readonly trees?: {
    inventory(): Promise<Omit<TreeInventoryMessage, 'type'>>;
    run(order: TreeOrder): Promise<TreeResult>;
  };
  /** A session started or ended (the CLI's status line). */
  readonly onSession?: (event: { readonly s: WorkerSessionId; readonly open: boolean }) => void;
}

/** What a screen handler answers: the result the hub reads, and on success the image's bytes. */
export type WorkerScreenShot =
  | (Extract<ScreenCaptureResult, { ok: true }> & { readonly data: Uint8Array })
  | Extract<ScreenCaptureResult, { ok: false }>;

interface Session {
  readonly open: SessionOpenMessage;
  host: ToolHost | null;
  /** Incoming frames are handled strictly in order: each waits for the one before. */
  chain: Promise<void>;
  readonly frames: ((frame: string) => void)[];
  readonly closes: (() => void)[];
  closed: boolean;
}

type Parsed = Record<string, unknown> & { readonly type?: unknown; readonly s?: unknown; readonly id?: unknown };

export class WorkerSide {
  readonly #options: WorkerSideOptions;
  readonly #scheduler: FrameScheduler;
  readonly #assembler: FrameAssembler;
  readonly #sessions = new Map<WorkerSessionId, Session>();
  /** Results the hub has not acknowledged, by `s\0id`. */
  readonly #held = new Map<string, { readonly s: WorkerSessionId; readonly id: string; readonly frame: string }>();
  /** Sessions of the previous process, to report gone on the first connect. */
  #restored: WorkerSessionId[] = [];
  #socket: WorkerSocket | null = null;
  /** Sessions already told they are unknown (so a burst of frames gets one `session.close`). */
  readonly #refused = new Set<WorkerSessionId>();
  readonly #ports: WorkerPortForwards;
  readonly #terminals: WorkerTerminals;
  /** 1.3 transfer in frames (./worker-xfer.ts): bundles riding this connection. */
  readonly #xfer: XferStreams;
  /** 1.5: when the last inventory went, and whether a changed one waits for the interval. */
  #inventoryAt = 0;
  #inventoryTimer: ReturnType<typeof setTimeout> | null = null;

  private constructor(options: WorkerSideOptions) {
    this.#options = options;
    this.#scheduler = new FrameScheduler(
      options.maxFrameBytes === undefined ? {} : { maxFrameBytes: options.maxFrameBytes },
    );
    this.#ports = new WorkerPortForwards((s, id, frame) => {
      this.#scheduler.enqueue(s, id, frame);
    });
    this.#terminals = new WorkerTerminals((s, id, frame) => {
      this.#scheduler.enqueue(s, id, frame);
    });
    this.#assembler = new FrameAssembler(options.maxMessageBytes ?? 32 * 1024 * 1024);
    this.#xfer = new XferStreams((s, id, frame) => {
      this.#scheduler.enqueue(s, id, frame);
    });
  }

  /** A worker process starting: what the journal still holds was lost with the previous process. */
  static async start(options: WorkerSideOptions): Promise<WorkerSide> {
    const side = new WorkerSide(options);
    await options.journal.markLost();
    const state = await options.journal.load();
    side.#restored = state.sessions.map((open) => open.s);
    return side;
  }

  get sessionCount(): number {
    return this.#sessions.size;
  }

  /** Port forwards open now (tests, and the last-leave proof: none may be left). */
  get openPorts(): number {
    return this.#ports.size;
  }

  /** Terminals open now (tests, and the last-leave proof: none may be left). */
  get openTerminals(): number {
    return this.#terminals.size;
  }

  /** A new authenticated socket to the hub: `resume` first, then what was held and queued. */
  attach(socket: WorkerSocket): void {
    this.#socket = socket;
    this.#assembler.reset();
    socket.onText((frame) => {
      if (this.#socket === socket) this.#receive(frame);
    });
    socket.onBinary((bytes) => {
      if (this.#socket !== socket) return;
      try {
        const text = this.#assembler.push(bytes);
        if (text !== null) this.#receive(text);
      } catch (error) {
        this.#fail(error instanceof Error ? error.message : 'bad binary frame');
      }
    });
    socket.onClose(() => {
      if (this.#socket === socket) {
        this.#socket = null;
        this.#scheduler.detach();
        // A forward never outlives its connection (./worker-ports.ts); a terminal does, and waits for the hub.
        this.#ports.closeAll();
        this.#terminals.pause();
      }
    });
    void this.#greet(socket);
  }

  /** The worker is stopping: every session's host is disposed (its processes stop). */
  async close(): Promise<void> {
    if (this.#inventoryTimer !== null) clearTimeout(this.#inventoryTimer);
    await Promise.all([...this.#sessions.keys()].map((s) => this.#closeSession(s, 'worker_shutdown', true)));
    this.#socket?.close();
  }

  async #greet(socket: WorkerSocket): Promise<void> {
    const { entries } = await this.#options.journal.load();
    if (this.#socket !== socket) return;
    this.#scheduler.enqueue(null, '-', JSON.stringify({ type: 'resume', entries }));
    for (const s of this.#restored.splice(0)) {
      this.#scheduler.enqueue(null, '-', JSON.stringify({ type: 'session.close', s, reason: 'worker_shutdown' }));
      await this.#options.journal.closeSession(s);
    }
    for (const held of this.#held.values()) this.#scheduler.enqueue(held.s, held.id, held.frame);
    // Transfers in frames outlive a socket: each side says how far it got, and the sender goes on from there.
    this.#xfer.resume();
    this.#scheduler.attach(socket);
    // 1.5: the device's trees, first thing after the resume on every connect (never delayed by the interval).
    void this.#sendInventory(socket);
  }

  /**
   * This device's trees changed (made, synced, pushed, wiped, or found changed): a new `tree.inventory`, at most once
   * every TREE_INVENTORY_MIN_INTERVAL_MS. Offline, nothing is sent: the next connect sends a fresh one anyway.
   */
  treesChanged(): void {
    if (this.#options.trees === undefined || this.#inventoryTimer !== null) return;
    const wait = Math.max(0, this.#inventoryAt + TREE_INVENTORY_MIN_INTERVAL_MS - Date.now());
    this.#inventoryTimer = setTimeout(() => {
      this.#inventoryTimer = null;
      if (this.#socket !== null) void this.#sendInventory(this.#socket);
    }, wait);
    this.#inventoryTimer.unref();
  }

  async #sendInventory(socket: WorkerSocket): Promise<void> {
    const trees = this.#options.trees;
    if (trees === undefined) return;
    this.#inventoryAt = Date.now();
    let inventory: Omit<TreeInventoryMessage, 'type'>;
    try {
      inventory = await trees.inventory();
    } catch (error) {
      this.#options.onProtocolError?.(error instanceof Error ? error.message : 'the trees could not be listed');
      return;
    }
    if (this.#socket !== socket) return;
    this.#scheduler.enqueue(null, '-', JSON.stringify({ ...inventory, type: 'tree.inventory' }));
  }

  /** A 1.5 tree order (device-level, no session): run, answered under its id, then a new inventory. */
  #tree(message: Parsed): void {
    const id = typeof message.id === 'string' ? message.id : null;
    const treeId = typeof message['treeId'] === 'string' ? message['treeId'] : null;
    const type = typeof message.type === 'string' ? message.type : '';
    if (id === null || treeId === null || !['tree.create', 'tree.sync', 'tree.push', 'tree.wipe'].includes(type)) {
      this.#fail('a malformed tree order');
      return;
    }
    const op = type.slice('tree.'.length) as TreeOp;
    const reply = (result: TreeResult): void => {
      this.#scheduler.enqueue(null, '-', JSON.stringify({ ...result, type: 'tree.result', id, treeId, op }));
    };
    const run = this.#options.trees;
    if (run === undefined) {
      reply({ ok: false, reason: 'error', error: 'this worker keeps no working trees' });
      return;
    }
    void (async () => {
      try {
        reply(await run.run(message as unknown as TreeOrder));
      } catch (error) {
        reply({ ok: false, reason: 'error', error: error instanceof Error ? error.message.slice(0, 500) : 'failed' });
      } finally {
        this.treesChanged();
      }
    })();
  }

  #receive(text: string): void {
    let message: Parsed;
    try {
      message = JSON.parse(text) as Parsed;
    } catch {
      this.#fail('a frame is not JSON');
      return;
    }
    // Protocol 1.5: tree orders belong to the device, not a session (no `s`).
    if (typeof message.type === 'string' && message.type.startsWith('tree.')) {
      this.#tree(message);
      return;
    }
    const s = message.s;
    if (typeof s !== 'string') {
      this.#fail('a frame without its session');
      return;
    }
    switch (message.type) {
      case 'session.open':
        this.#open(message as unknown as SessionOpenMessage);
        return;
      case 'session.close':
        void this.#closeSession(s, 'done', false);
        return;
      case 'transfer':
        this.#transfer(message as unknown as TransferMessage);
        return;
      case 'lane.clone':
      case 'lane.push':
      case 'screen.capture':
        this.#frame13(message);
        return;
      case 'port.open':
      case 'port.data':
      case 'port.end':
        this.#port(message);
        return;
      case 'tty.open':
      case 'tty.input':
      case 'tty.resize':
      case 'tty.exit':
        this.#tty(message);
        return;
      case 'xfer.chunk':
      case 'xfer.ack':
      case 'xfer.end':
      case 'xfer.fail':
        this.#xfer.frame(message, text.length);
        return;
      case 'ack': {
        if (typeof message.id !== 'string') return;
        this.#held.delete(`${s}\u0000${message.id}`);
        void this.#options.journal.ack(s, message.id);
        return;
      }
    }
    const session = this.#sessions.get(s);
    if (session === undefined) {
      if (!this.#refused.has(s)) {
        this.#refused.add(s);
        this.#scheduler.enqueue(null, '-', JSON.stringify({ type: 'session.close', s, reason: 'error' }));
      }
      return;
    }
    const { s: _s, ...inner } = message;
    session.chain = session.chain.then(async () => {
      if (inner.type === 'call' && typeof inner.id === 'string') await this.#options.journal.take(s, inner.id);
      if (session.closed) return;
      const frame = JSON.stringify(inner);
      for (const listener of session.frames) listener(frame);
    });
  }

  #open(open: SessionOpenMessage): void {
    if (this.#sessions.has(open.s)) return;
    const session: Session = { open, host: null, chain: Promise.resolve(), frames: [], closes: [], closed: false };
    this.#sessions.set(open.s, session);
    session.chain = (async () => {
      try {
        const host = await this.#options.createHost(open);
        if (session.closed) {
          await host.dispose();
          return;
        }
        session.host = host;
        await this.#options.journal.openSession(open);
        serveToolHost(host, this.#channel(open.s, session));
        this.#options.onSession?.({ s: open.s, open: true });
      } catch {
        this.#sessions.delete(open.s);
        session.closed = true;
        this.#scheduler.enqueue(null, '-', JSON.stringify({ type: 'session.close', s: open.s, reason: 'error' }));
      }
    })();
  }

  /** Runs a transfer for an open session and answers it; a transfer never stops the session's other calls. */
  #transfer(order: TransferMessage): void {
    const reply = (result: TransferResult): void => {
      this.#scheduler.enqueue(
        null,
        '-',
        JSON.stringify({ ...result, type: 'transfer.result', s: order.s, id: order.id }),
      );
    };
    const session = this.#sessions.get(order.s);
    const run = this.#options.onTransfer;
    if (typeof order.id !== 'string') return;
    if (session === undefined || session.closed) {
      reply({ ok: false, error: 'no such session' });
      return;
    }
    if (run === undefined) {
      reply({ ok: false, error: 'this worker does not sync' });
      return;
    }
    // The road is set up before anything awaits: the order's first chunks follow it on this connection.
    const road = order.road === 'frames' ? this.#roadOf(order.s, order.id, order) : undefined;
    void (async () => {
      await session.chain.catch(() => undefined); // its host is made first
      try {
        if (session.closed || session.host === null) throw new Error('the session ended');
        reply(await run(order, session.open, road));
      } catch (error) {
        reply({ ok: false, error: error instanceof Error ? error.message.slice(0, 500) : 'transfer failed' });
      } finally {
        if (road !== undefined) this.#xfer.cancel(order.s, order.id, 'the transfer ended');
      }
    })();
  }

  /** A 1.3 order (lane or screenshot) for an open session: checked, run after its host is made, answered. */
  #frame13(message: Parsed): void {
    const s = message.s as string;
    const id = typeof message.id === 'string' ? message.id : '-';
    const laneReply = (result: LaneResult): void => {
      const laneId = typeof message['laneId'] === 'string' ? message['laneId'] : '';
      const op = message.type === 'lane.clone' ? 'clone' : 'push';
      this.#scheduler.enqueue(s, id, JSON.stringify({ ...result, type: 'lane.result', s, id, laneId, op }));
    };
    const screenReply = (shot: WorkerScreenShot): void => {
      if (!shot.ok) {
        this.#scheduler.enqueue(s, id, JSON.stringify({ ...shot, type: 'screen.capture.result', s, id }));
        return;
      }
      const { data, ...result } = shot;
      this.#scheduler.enqueue(s, id, JSON.stringify({ ...result, type: 'screen.capture.result', s, id }));
      this.#scheduler.enqueueBytes(s, id, data);
    };
    const refuse = (error: string): void => {
      if (message.type === 'screen.capture') screenReply({ ok: false, reason: 'unsupported', error });
      else laneReply({ ok: false, error });
    };
    let order: ReturnType<typeof parseWorkerFrame13>;
    try {
      order = parseWorkerFrame13(message);
    } catch (error) {
      refuse(error instanceof Error ? error.message.slice(0, 300) : 'bad order');
      return;
    }
    const session = this.#sessions.get(s);
    if (session === undefined || session.closed) {
      refuse('no such session');
      return;
    }
    const road =
      (order.type === 'lane.clone' || order.type === 'lane.push') && order.road === 'frames'
        ? this.#roadOf(s, id, order.type === 'lane.clone' ? { kind: 'clone', ...order } : { kind: 'collect', ...order })
        : undefined;
    void (async () => {
      await session.chain.catch(() => undefined); // its host is made first
      try {
        if (session.closed || session.host === null) throw new Error('the session ended');
        if (order.type === 'screen.capture') {
          const run = this.#options.onScreen;
          screenReply(
            run === undefined
              ? { ok: false, reason: 'unsupported', error: 'this worker takes no screenshots' }
              : await run(order, session.open),
          );
        } else if (order.type === 'lane.clone' || order.type === 'lane.push') {
          const run = this.#options.onLane;
          laneReply(
            run === undefined
              ? { ok: false, error: 'this worker runs no lanes' }
              : await run(order, session.open, road),
          );
        }
      } catch (error) {
        refuse(error instanceof Error ? error.message.slice(0, 500) : 'failed');
      } finally {
        if (road !== undefined) this.#xfer.cancel(s, id, 'the transfer ended');
      }
    })();
  }

  /** The frames road of order `id`: a clone's bundle is expected at once, so its first chunks have somewhere to go. */
  #roadOf(
    s: WorkerSessionId,
    id: string,
    order:
      | { readonly kind: 'clone'; readonly size: number; readonly sha256: string }
      | { readonly kind: 'collect'; readonly maxBytes: number },
  ): XferRoad {
    return xferRoad(
      this.#xfer,
      s,
      id,
      order.kind === 'clone' ? { maxBytes: order.size, size: order.size, sha256: order.sha256 } : null,
    );
  }

  /** A port frame (A2c.4): checked, then the forward opens (after the session's host is made), takes bytes, or ends. */
  #port(message: Parsed): void {
    let frame: ReturnType<typeof parseWorkerFrame13>;
    try {
      frame = parseWorkerFrame13(message);
    } catch (error) {
      this.#fail(error instanceof Error ? error.message : 'a malformed port frame');
      return;
    }
    if (frame.type === 'port.data') {
      this.#ports.data(frame.s, frame.id, frame.data);
      return;
    }
    if (frame.type === 'port.end') {
      this.#ports.end(frame.s, frame.id);
      return;
    }
    if (frame.type !== 'port.open') return;
    const order = frame;
    const session = this.#sessions.get(order.s);
    const run = this.#options.onPort;
    this.#ports.open(
      order,
      session === undefined || session.closed || run === undefined
        ? run === undefined
          ? null
          : () => Promise.reject(new Error('no such session'))
        : async (events) => {
            await session.chain.catch(() => undefined); // its host (and its sandbox) is made first
            if (session.closed || session.host === null) throw new Error('the session ended');
            return run(order, session.open, events);
          },
    );
  }

  /** A terminal frame (A3.6): checked, then the terminal opens (after the session's host is made), takes keys, or ends. */
  #tty(message: Parsed): void {
    let frame: ReturnType<typeof parseWorkerFrame13>;
    try {
      frame = parseWorkerFrame13(message);
    } catch (error) {
      this.#fail(error instanceof Error ? error.message : 'a malformed terminal frame');
      return;
    }
    switch (frame.type) {
      case 'tty.input':
        this.#terminals.input(frame.s, frame.id, frame.data);
        return;
      case 'tty.resize':
        this.#terminals.resize(frame.s, frame.id, frame.cols, frame.rows);
        return;
      case 'tty.exit':
        this.#terminals.close(frame.s, frame.id);
        return;
      case 'tty.open': {
        const order = frame;
        const session = this.#sessions.get(order.s);
        const run = this.#options.onTerminal;
        this.#terminals.open(
          order,
          run === undefined
            ? null
            : async (opened, events) => {
                if (session === undefined) throw new Error('no such session');
                await session.chain.catch(() => undefined); // its host (and its sandbox) is made first
                if (session.closed || session.host === null) throw new Error('the session ended');
                return run(opened, session.open, events);
              },
          session !== undefined && !session.closed,
        );
        return;
      }
      default:
        return;
    }
  }

  /** The virtual channel `serveToolHost` speaks over: what the host sends goes into the envelope. */
  #channel(s: WorkerSessionId, session: Session): FrameChannel {
    return {
      send: (frame) => {
        if (session.closed) return;
        const message = JSON.parse(frame) as Parsed;
        const enveloped = JSON.stringify({ ...message, s });
        const id = typeof message.id === 'string' ? message.id : '-';
        if (message.type === 'result' && id !== '-') {
          this.#held.set(`${s}\u0000${id}`, { s, id, frame: enveloped });
          void this.#options.journal.done(s, id).then(() => {
            this.#scheduler.enqueue(s, id, enveloped);
          });
          return;
        }
        this.#scheduler.enqueue(s, id, enveloped);
      },
      onFrame: (listener) => void session.frames.push(listener),
      onClose: (listener) => void session.closes.push(listener),
      close: () => {
        void this.#closeSession(s, 'done', true);
      },
    };
  }

  async #closeSession(s: WorkerSessionId, reason: SessionCloseReason, tellHub: boolean): Promise<void> {
    const session = this.#sessions.get(s);
    if (session === undefined || session.closed) return;
    session.closed = true;
    this.#sessions.delete(s);
    this.#ports.closeAll(s);
    this.#terminals.closeAll(s);
    this.#xfer.dropSession(s);
    for (const listener of session.closes) listener();
    await session.chain.catch(() => undefined);
    await session.host?.dispose();
    for (const [k, held] of this.#held) if (held.s === s) this.#held.delete(k);
    await this.#options.journal.closeSession(s);
    if (tellHub) this.#scheduler.enqueue(null, '-', JSON.stringify({ type: 'session.close', s, reason }));
    this.#options.onSession?.({ s, open: false });
  }

  #fail(message: string): void {
    this.#options.onProtocolError?.(message);
    const socket = this.#socket;
    this.#socket = null;
    this.#scheduler.detach();
    socket?.close();
  }
}
