/**
 * The app's end of the worker tunnels (link 2.4, capability `hubWorkerTunnel`; ledger A5.38; the wire:
 * packages/sdk/src/hub/app-link/worker-tunnel.ts). An off-LAN AutoHUB agent's worker opens a tunnel at the hub; the
 * hub's plugin sends `workerTunnel.open` down the link; this turns it into a Duplex served by the tunnel door
 * (./tunnel-door.ts: TLS with the gateway's certificate, then the device routes), and the Duplex's bytes into
 * `workerTunnel.*` items up. The bytes are TLS ciphertext: nothing here reads them.
 *
 * Rules, each silent when broken:
 *  - Nothing happens unless the link agreed `hubWorkerTunnel` (`connect`'s `agreed`): a 2.3 hub's frames, or frames on a
 *    link that did not agree, are ignored and nothing goes up.
 *  - Accept workers off refuses every open (`not-accepting`) and closes the open ones (`closeAll`).
 *  - Credit is end to end: up data never exceeds what the agent granted (`window` on open, then its credits); down data
 *    past what this app granted, a grant that would leave more than the window outstanding, a gap or repeat in `seq`,
 *    or a malformed frame of a known tunnel close it `protocol`.
 *  - A new stream, or the stream dropping, closes every tunnel `link` without waiting for the hub (`connect`).
 *  - Items go up through one coalescing queue (the game-server pattern): at most MAX_ITEMS_PER_BATCH items and
 *    MAX_DATA_PER_BATCH data bytes per batch (one item over it still goes, alone), items queued meanwhile ride the next
 *    batch, never one POST per chunk. A tunnel's writes made while its last data item
 *    still waits in the queue join that item (up to one frame, 64 KiB), so an HTTP answer written in many small
 *    pieces (a chunk header, the chunk, its CRLF) goes up as one item, never one item per write; the first write
 *    after an idle queue goes at once.
 *  - (2.8) The same class serves the PAGE tunnels (`kind: 'page'`, capability `hostedUi`) as a second instance with
 *    its own door (../app-link/page-door.ts) and its own pool (`limits`): each instance accepts only its own `kinds`
 *    and refuses the others `no-route`, so a page tunnel never reaches the tunnel door and a worker never the page
 *    door.
 *  - The queue is bounded in bytes, whatever the hub grants: a tunnel queues at most QUEUED_PER_TUNNEL data bytes not
 *    yet posted, all tunnels together at most QUEUED_TOTAL; a write waits (its callback held) until a batch has gone up.
 *    A hub crediting over and over can slow a tunnel, never fill this process's memory.
 *  - A batch that did not go up closes every tunnel it named (`app`, told in the next batch): a lost `opened`, `credit`
 *    or `close` would otherwise leave that tunnel hanging at both ends.
 *  - The hub's `agentId` is advisory: limits, logs, the road the endpoint records. Who the worker is, its handshake says.
 */
import { Duplex } from 'node:stream';
import {
  APP_LINK_WORKER_TUNNEL_CREDIT_STEP,
  isWorkerKind,
  APP_LINK_WORKER_TUNNEL_FRAME_BYTES,
  APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
  APP_LINK_WORKER_TUNNEL_MAX_PER_AGENT,
  APP_LINK_WORKER_TUNNEL_MAX_PER_LINK,
  checkWorkerTunnelDownFrame,
  isWorkerTunnelId,
  workerTunnelBytes,
  WorkerTunnelAllowance,
  type AppLinkWorkerTunnelCloseReason,
  type AppLinkWorkerTunnelKind,
  type AppLinkWorkerTunnelOpen,
  type AppLinkWorkerTunnelUpItem,
} from '../../../packages/sdk/src/hub/app-link/worker-tunnel.ts';
import type { TunnelDoor } from './tunnel-door.ts';

/** How many times a batch the hub refused with 429 is sent again (backing off 0.25 s → 4 s, about 15 s in all). */
const TOO_MANY_RETRIES = 6;
/** The most items in one batch up. */
export const MAX_ITEMS_PER_BATCH = 256;
/** The most data bytes in one batch up (32 full 64 KiB items, about 2.8 MB as base64: well under the 4 MiB ceiling). */
export const MAX_DATA_PER_BATCH = 32 * APP_LINK_WORKER_TUNNEL_FRAME_BYTES;
/** Data bytes one tunnel may have queued up and not yet posted (the initial window: one window in flight). */
export const QUEUED_PER_TUNNEL = APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW;
/** Data bytes every tunnel together may have queued up and not yet posted. */
export const QUEUED_TOTAL = 16 * 1024 * 1024;

/**
 * One queued item and the data bytes it carries (0 for a control item). A data item keeps its bytes as `parts` until
 * it is sent (its `data` is encoded then), so later writes of the same tunnel can join it while it waits.
 */
interface Queued {
  readonly item: AppLinkWorkerTunnelUpItem;
  readonly tunnel: Tunnel | null;
  bytes: number;
  readonly parts?: Buffer[];
}

type Send = (items: readonly AppLinkWorkerTunnelUpItem[]) => Promise<unknown>;

/** The door a tunnel is handed to: the tunnel door (TLS, the device routes) or the page door (plain HTTP, `/v1`). */
export type TunnelDoorPort = Pick<TunnelDoor, 'accept'>;

export interface HubTunnelsOptions {
  /** Whether tunnels are accepted now (workers: the "Accept workers" switch; pages: "Open this app inside AutoHUB"). */
  readonly accepting: () => boolean;
  /** The door that serves a tunnel (null: the engine is not ready, nothing is served). */
  readonly door: () => TunnelDoorPort | null;
  /** Which kinds this instance serves (default `worker`: `socket` and `transfer`); any other kind is `no-route`. */
  readonly kinds?: 'worker' | 'page';
  /** Its pool (default: the workers' APP_LINK_WORKER_TUNNEL_MAX_PER_LINK and _MAX_PER_AGENT). */
  readonly limits?: { readonly perLink: number; readonly perAgent: number | null };
  /**
   * Its batches up (default: MAX_ITEMS_PER_BATCH, MAX_DATA_PER_BATCH, writes joined). The bench sets the 2.7 shape
   * (32 items, a data item per write) to measure against.
   */
  readonly batches?: { readonly maxItems: number; readonly maxData: number; readonly joinWrites: boolean };
  readonly log: {
    debug(details: object, message: string): void;
    warn(details: object, message: string): void;
  };
  /** Accounts phase 4b: the hub link this instance serves (it rides every tunnel's tag to the door). */
  readonly linkId?: string;
}

interface Tunnel {
  readonly id: string;
  readonly agentId: string;
  readonly kind: AppLinkWorkerTunnelKind;
  readonly stream: Duplex;
  readonly openedAt: number;
  /** What this app may still send up (the agent's grant). */
  readonly up: WorkerTunnelAllowance;
  /** What the hub may still send down (this app's grant). */
  readonly down: WorkerTunnelAllowance;
  upSeq: number;
  downSeq: number;
  /** Bytes received and handed on since the last credit up. */
  unacked: number;
  /** Writes waiting for room. */
  readonly pending: { bytes: Uint8Array; readonly done: (error?: Error | null) => void }[];
  bytesUp: number;
  bytesDown: number;
  /** Data bytes queued up and not yet posted. */
  queued: number;
  endedUp: boolean;
  endedDown: boolean;
  done: boolean;
}

/** A queued item as it goes up: a data item's parts become its `data`. */
const encoded = (entry: Queued): AppLinkWorkerTunnelUpItem =>
  entry.parts === undefined || entry.item.type !== 'workerTunnel.data'
    ? entry.item
    : { ...entry.item, data: Buffer.concat(entry.parts).toString('base64') };

export class HubTunnels {
  readonly #options: HubTunnelsOptions;
  readonly #tunnels = new Map<string, Tunnel>();
  readonly #queue: Queued[] = [];
  /** Data bytes queued up and not yet posted, every tunnel together. */
  #queuedTotal = 0;
  #send: Send | null = null;
  #agreed = false;
  #flushing: Promise<void> | null = null;

  constructor(options: HubTunnelsOptions) {
    this.#options = options;
  }

  /** Whether the open stream agreed `hubWorkerTunnel` (a worker may reach the tunnel door through the hub now). */
  get agreed(): boolean {
    return this.#agreed;
  }

  /** Tunnels open now (the proof reads it). */
  get open(): number {
    return this.#tunnels.size;
  }

  /** Whether this instance holds the tunnel `tunnelId` (the runner routes a frame to the instance that does). */
  has(tunnelId: unknown): boolean {
    return typeof tunnelId === 'string' && this.#tunnels.has(tunnelId);
  }

  /** Data bytes queued up and not yet posted (the proof reads it: it stays under QUEUED_TOTAL). */
  get queuedBytes(): number {
    return this.#queuedTotal;
  }

  /**
   * The link's sender while a stream is open (and whether it agreed `hubWorkerTunnel`); null when it drops. Either
   * way every tunnel of the stream before ends `link`, without waiting for the hub.
   */
  connect(send: Send | null, agreed = false): void {
    this.#closeAll('link', false);
    this.#queue.length = 0;
    this.#queuedTotal = 0;
    this.#send = send;
    this.#agreed = send !== null && agreed;
  }

  /** Every tunnel ends (Accept workers off: `not-accepting`, told to the hub). */
  closeAll(reason: AppLinkWorkerTunnelCloseReason): void {
    this.#closeAll(reason, true);
  }

  /** One `workerTunnel.*` frame of the stream down. */
  onFrame(raw: unknown): void {
    // Without the capability agreed this app neither acts on nor answers a tunnel frame (a 2.3 link sends none).
    if (!this.#agreed || this.#send === null) return;
    const frame = checkWorkerTunnelDownFrame(raw);
    if (frame === null) {
      const id = (raw as { tunnelId?: unknown } | null)?.tunnelId;
      const known = isWorkerTunnelId(id) ? this.#tunnels.get(id) : undefined;
      this.#options.log.warn({ tunnelId: known?.id ?? null }, 'machines: a malformed worker tunnel frame');
      if (known !== undefined) this.#close(known, 'protocol', true);
      return;
    }
    if (frame.type === 'workerTunnel.open') {
      this.#open(frame);
      return;
    }
    const tunnel = this.#tunnels.get(frame.tunnelId);
    if (tunnel === undefined || tunnel.done) return;
    switch (frame.type) {
      case 'workerTunnel.data': {
        const bytes = workerTunnelBytes(frame.data);
        if (frame.seq !== tunnel.downSeq + 1 || tunnel.endedDown || !tunnel.down.spend(bytes.byteLength)) {
          this.#options.log.warn(
            { tunnelId: tunnel.id, seq: frame.seq },
            'machines: a worker tunnel broke its order or allowance',
          );
          this.#close(tunnel, 'protocol', true);
          return;
        }
        tunnel.downSeq = frame.seq;
        tunnel.bytesDown += bytes.byteLength;
        tunnel.unacked += bytes.byteLength;
        if (tunnel.stream.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))) this.#credit(tunnel);
        return;
      }
      case 'workerTunnel.credit':
        if (!tunnel.up.credit(frame.bytes)) {
          this.#options.log.warn({ tunnelId: tunnel.id }, 'machines: a worker tunnel granted past its window');
          this.#close(tunnel, 'protocol', true);
          return;
        }
        this.#pump(tunnel);
        return;
      case 'workerTunnel.end':
        if (tunnel.endedDown) return;
        tunnel.endedDown = true;
        tunnel.stream.push(null);
        this.#settle(tunnel);
        return;
      case 'workerTunnel.close':
        this.#close(tunnel, frame.reason, false);
        return;
    }
  }

  #open(frame: AppLinkWorkerTunnelOpen): void {
    const refuse = (reason: AppLinkWorkerTunnelCloseReason): void => {
      this.#options.log.debug(
        { tunnelId: frame.tunnelId, agentId: frame.agentId, reason },
        'machines: a worker tunnel was refused',
      );
      this.#enqueue({ type: 'workerTunnel.close', tunnelId: frame.tunnelId, reason });
    };
    const held = this.#tunnels.get(frame.tunnelId);
    if (held !== undefined) {
      // An id opened twice: neither is trusted.
      this.#close(held, 'protocol', true);
      return;
    }
    const pages = this.#options.kinds === 'page';
    if (isWorkerKind(frame.kind) === pages) {
      refuse('no-route');
      return;
    }
    if (!this.#options.accepting()) {
      refuse('not-accepting');
      return;
    }
    const door = this.#options.door();
    if (door === null) {
      refuse('app');
      return;
    }
    const limits = this.#options.limits ?? {
      perLink: APP_LINK_WORKER_TUNNEL_MAX_PER_LINK,
      perAgent: APP_LINK_WORKER_TUNNEL_MAX_PER_AGENT,
    };
    let perAgent = 0;
    for (const tunnel of this.#tunnels.values()) if (tunnel.agentId === frame.agentId) perAgent += 1;
    if (this.#tunnels.size >= limits.perLink || (limits.perAgent !== null && perAgent >= limits.perAgent)) {
      refuse('limit');
      return;
    }
    const tunnel = this.#make(frame);
    this.#tunnels.set(tunnel.id, tunnel);
    this.#enqueue({ type: 'workerTunnel.opened', tunnelId: tunnel.id, window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW });
    // 2.11: a page's viewer (the checker refuses one on any other kind) goes with the tunnel to its door.
    const viewer = frame.kind === 'page' ? frame.viewer : undefined;
    door.accept(tunnel.stream, {
      tunnelId: tunnel.id,
      agentId: tunnel.agentId,
      kind: tunnel.kind,
      ...(viewer === undefined ? {} : { viewer }),
      ...(this.#options.linkId === undefined ? {} : { linkId: this.#options.linkId }),
    });
  }

  #make(frame: AppLinkWorkerTunnelOpen): Tunnel {
    // Filled in just below: the Duplex's callbacks need the record they belong to.
    const self = {} as { tunnel: Tunnel };
    const stream = new Duplex({
      allowHalfOpen: true,
      read: () => {
        this.#credit(self.tunnel);
      },
      write: (chunk: Buffer, _encoding, done) => {
        const tunnel = self.tunnel;
        if (tunnel.done || tunnel.endedUp) {
          done(new Error('the worker tunnel is closed'));
          return;
        }
        tunnel.pending.push({ bytes: new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), done });
        this.#pump(tunnel);
      },
      final: (done) => {
        const tunnel = self.tunnel;
        if (!tunnel.done && !tunnel.endedUp) {
          tunnel.endedUp = true;
          this.#enqueue({ type: 'workerTunnel.end', tunnelId: tunnel.id });
          this.#settle(tunnel);
        }
        done();
      },
      destroy: (error, done) => {
        // The door closed it (TLS done, or a failure): the hub hears it once, unless both ends already ended.
        const tunnel = self.tunnel;
        if (!tunnel.done) this.#close(tunnel, 'app', !(tunnel.endedUp && tunnel.endedDown));
        done(error);
      },
    });
    self.tunnel = {
      id: frame.tunnelId,
      agentId: frame.agentId,
      kind: frame.kind,
      stream,
      openedAt: Date.now(),
      up: new WorkerTunnelAllowance(frame.window),
      down: new WorkerTunnelAllowance(APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW),
      upSeq: 0,
      downSeq: 0,
      unacked: 0,
      pending: [],
      bytesUp: 0,
      bytesDown: 0,
      queued: 0,
      endedUp: false,
      endedDown: false,
      done: false,
    };
    return self.tunnel;
  }

  /**
   * Sends what the agent's grant leaves room for, in 64 KiB pieces, in order, while the queue has room (this tunnel's
   * QUEUED_PER_TUNNEL and everyone's QUEUED_TOTAL); the rest waits for `#flush` to pump it after a batch. Bytes join
   * this tunnel's data item when it is the last one still waiting in the queue (nothing of this tunnel after it), up
   * to a frame: the order on the wire is unchanged, only fewer items carry it.
   */
  #pump(tunnel: Tunnel): void {
    while (!tunnel.done && tunnel.pending.length > 0) {
      const head = tunnel.pending[0];
      const room = Math.min(tunnel.up.remaining, QUEUED_PER_TUNNEL - tunnel.queued, QUEUED_TOTAL - this.#queuedTotal);
      if (head === undefined || room <= 0) return;
      const tail = this.#joinable(tunnel);
      const frameRoom = APP_LINK_WORKER_TUNNEL_FRAME_BYTES - (tail?.bytes ?? 0);
      const take = Math.min(room, head.bytes.byteLength, frameRoom);
      // A copy: the writer may reuse its buffer once its callback ran, and this item is encoded later.
      const piece = Buffer.from(head.bytes.subarray(0, take));
      tunnel.up.spend(take);
      tunnel.bytesUp += take;
      if (tail?.parts !== undefined) {
        tail.parts.push(piece);
        tail.bytes += take;
        tunnel.queued += take;
        this.#queuedTotal += take;
      } else {
        tunnel.upSeq += 1;
        this.#enqueue({ type: 'workerTunnel.data', tunnelId: tunnel.id, seq: tunnel.upSeq, data: '' }, tunnel, take, [
          piece,
        ]);
      }
      head.bytes = head.bytes.subarray(take);
      if (head.bytes.byteLength === 0) {
        tunnel.pending.shift();
        head.done();
      }
    }
  }

  /** Grants the hub room again once enough was handed on (CREDIT_STEP), never past the window. */
  #credit(tunnel: Tunnel): void {
    if (tunnel.done || tunnel.endedDown || tunnel.unacked < APP_LINK_WORKER_TUNNEL_CREDIT_STEP) return;
    const bytes = tunnel.unacked;
    if (!tunnel.down.credit(bytes)) return;
    tunnel.unacked = 0;
    this.#enqueue({ type: 'workerTunnel.credit', tunnelId: tunnel.id, bytes });
  }

  /** Both ends ended: the tunnel is forgotten (no close is owed). */
  #settle(tunnel: Tunnel): void {
    if (!tunnel.endedUp || !tunnel.endedDown || tunnel.done) return;
    tunnel.done = true;
    this.#tunnels.delete(tunnel.id);
    this.#logClosed(tunnel, 'ended');
  }

  #close(tunnel: Tunnel, reason: AppLinkWorkerTunnelCloseReason, tell: boolean): void {
    if (tunnel.done) return;
    tunnel.done = true;
    this.#tunnels.delete(tunnel.id);
    if (tell) this.#enqueue({ type: 'workerTunnel.close', tunnelId: tunnel.id, reason });
    for (const write of tunnel.pending.splice(0)) write.done(new Error('the worker tunnel closed'));
    this.#logClosed(tunnel, reason);
    tunnel.stream.destroy();
  }

  #closeAll(reason: AppLinkWorkerTunnelCloseReason, tell: boolean): void {
    for (const tunnel of [...this.#tunnels.values()]) this.#close(tunnel, reason, tell);
  }

  /** The tunnels a lost batch named, still open, end `app` (the hub hears it in the next batch). */
  #closeNamed(batch: readonly Queued[]): void {
    const ids = new Set(batch.map((entry) => entry.item.tunnelId));
    for (const id of ids) {
      const tunnel = this.#tunnels.get(id);
      if (tunnel !== undefined) this.#close(tunnel, 'app', true);
    }
  }

  #logClosed(tunnel: Tunnel, reason: string): void {
    this.#options.log.debug(
      {
        tunnelId: tunnel.id,
        agentId: tunnel.agentId,
        kind: tunnel.kind,
        reason,
        bytesUp: tunnel.bytesUp,
        bytesDown: tunnel.bytesDown,
        ms: Date.now() - tunnel.openedAt,
      },
      'machines: a worker tunnel closed',
    );
  }

  /** How many of the queue's first items the next batch takes (at least one). */
  #batchLength(): number {
    const maxItems = this.#options.batches?.maxItems ?? MAX_ITEMS_PER_BATCH;
    const maxData = this.#options.batches?.maxData ?? MAX_DATA_PER_BATCH;
    let data = 0;
    let count = 0;
    for (const entry of this.#queue) {
      if (count >= maxItems || (count > 0 && data + entry.bytes > maxData)) break;
      data += entry.bytes;
      count += 1;
    }
    return count;
  }

  /** The queue's last item when it is a data item of `tunnel` with room left in its frame (it is not sent yet). */
  #joinable(tunnel: Tunnel): Queued | null {
    if (this.#options.batches?.joinWrites === false) return null;
    const tail = this.#queue.at(-1);
    return tail?.tunnel === tunnel && tail.parts !== undefined && tail.bytes < APP_LINK_WORKER_TUNNEL_FRAME_BYTES
      ? tail
      : null;
  }

  #enqueue(item: AppLinkWorkerTunnelUpItem, tunnel: Tunnel | null = null, bytes = 0, parts?: Buffer[]): void {
    if (this.#send === null || !this.#agreed) return;
    this.#queue.push(parts === undefined ? { item, tunnel, bytes } : { item, tunnel, bytes, parts });
    if (tunnel !== null) tunnel.queued += bytes;
    this.#queuedTotal += bytes;
    this.#flush();
  }

  /**
   * Sends what is queued, in order, a batch at a time (items queued meanwhile ride the next batch). After each batch
   * its bytes leave the queue's count and waiting tunnels are pumped again; a batch that failed closes the tunnels it
   * named.
   */
  #flush(): void {
    if (this.#flushing !== null) return;
    this.#flushing = (async () => {
      while (this.#queue.length > 0 && this.#send !== null) {
        const send = this.#send;
        const batch = this.#queue.splice(0, this.#batchLength());
        let lost = false;
        // A hub that answers 429 (its per-install budget) is waited out and the SAME batch sent again, in order: losing
        // it closed the tunnels it named and left whatever waited on them waiting (2026-11-26). Other failures lose it.
        for (let attempt = 0; ; attempt += 1) {
          try {
            await send(batch.map(encoded));
            break;
          } catch (error) {
            const status = (error as { readonly status?: unknown }).status;
            if (status === 429 && attempt < TOO_MANY_RETRIES && this.#send === send) {
              await new Promise((resolve) => setTimeout(resolve, Math.min(4_000, 250 * 2 ** attempt)));
              continue;
            }
            lost = true;
            this.#options.log.warn(
              { err: error, attempts: attempt + 1 },
              'machines: a worker tunnel batch did not go up',
            );
            break;
          }
        }
        // A new stream meanwhile reset the count and closed these tunnels: nothing more to do for this batch.
        if (this.#send !== send) continue;
        for (const entry of batch) {
          if (entry.tunnel !== null) entry.tunnel.queued -= entry.bytes;
          this.#queuedTotal -= entry.bytes;
        }
        if (lost) this.#closeNamed(batch);
        for (const tunnel of [...this.#tunnels.values()]) if (tunnel.pending.length > 0) this.#pump(tunnel);
      }
    })().finally(() => {
      this.#flushing = null;
      if (this.#queue.length > 0 && this.#send !== null) this.#flush();
    });
  }
}
