/** The realtime tests' WebSocket client (both dialects: ../realtime.test.ts, ../realtime-local.test.ts). */
import { expect } from 'vitest';
import { WebSocket as WsSocket } from 'ws';
import type { RealtimeEvent, RealtimeServerFrame } from '../../../../src/api/contract/index.ts';
import { parseServerFrame } from '../../../../src/api/worker/http/realtime.ts';

export const WAIT_MS = 3_000;

export const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

/** A test client: every frame it got, and waits for the next one matching. */
export class Client {
  readonly frames: RealtimeServerFrame[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  readonly #socket: WebSocket;
  #wake: (() => void) | null = null;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener('message', (message: MessageEvent) => {
      const frame = parseServerFrame(message.data);
      if (frame === null) throw new Error(`invalid frame: ${String(message.data)}`);
      this.frames.push(frame);
      this.#wake?.();
    });
    this.closed = new Promise((resolve) => {
      socket.addEventListener('close', (event: CloseEvent) => {
        resolve({ code: event.code, reason: event.reason });
        this.#wake?.();
      });
    });
  }

  /**
   * Opens a socket to `url`. With `headers` (a Host, an Authorization the LAN gateway adds), the `ws` client makes
   * the upgrade: it sends them as given, which the platform WebSocket does not. Both speak the same events.
   */
  static async open(url: string, headers?: Readonly<Record<string, string>>): Promise<Client> {
    const socket =
      headers === undefined ? new WebSocket(url) : (new WsSocket(url, { headers }) as unknown as WebSocket);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => {
        resolve();
      });
      socket.addEventListener('error', () => {
        reject(new Error('the socket failed to open'));
      });
    });
    return new Client(socket);
  }

  send(frame: unknown): void {
    this.#socket.send(JSON.stringify(frame));
  }

  /** Removes and answers the first frame matching (waiting for it). */
  async take(match: (frame: RealtimeServerFrame) => boolean, what = 'a frame'): Promise<RealtimeServerFrame> {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      const index = this.frames.findIndex(match);
      if (index >= 0) return this.frames.splice(index, 1)[0] as RealtimeServerFrame;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timed out waiting for ${what}; got ${JSON.stringify(this.frames)}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  /** The next event of `type` (other frames stay). */
  async event<T extends RealtimeEvent['type']>(type: T): Promise<Extract<RealtimeEvent, { type: T }>> {
    const frame = await this.take((f) => f.kind === 'event' && f.event.type === type, `a ${type} event`);
    return (frame as Extract<RealtimeServerFrame, { kind: 'event' }>).event as Extract<RealtimeEvent, { type: T }>;
  }

  /** No event of `type` arrives within `ms` (a ping round trip first, so the server has handled what was sent). */
  async none(type: RealtimeEvent['type'], ms = 150): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
    this.send({ kind: 'ping' });
    await this.take((f) => f.kind === 'pong', 'pong');
    expect(this.frames.filter((f) => f.kind === 'event' && f.event.type === type)).toEqual([]);
  }

  close(): void {
    this.#socket.close();
  }
}
