/**
 * The hub's end of the runner link (runner/src/protocol.ts): runners dial `GET /v1/runner/link` (a WebSocket; no
 * contract endpoint, like the realtime socket's upgrade), prove they hold their secret (RUNNER_SECRETS), get proof
 * the hub holds it too, and then carry sealed requests and answers. A frame that fails its MAC or its sequence
 * closes the link. A second connection for the same runner replaces the first.
 */
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { acceptHello, LinkError, newChallenge, type SecureChannel } from '../../../runner/src/protocol.ts';
import type { RunnerEvent } from '../../../runner/src/runner.ts';
import type { RunnerStream } from '../../../runner/src/terminals.ts';
import { parseEgressFrame, type EgressFrame } from './egress-frame.ts';

export const RUNNER_LINK_PATH = '/v1/runner/link';
const HELLO_TIMEOUT_MS = 10_000;
const CALL_TIMEOUT_MS = 60_000;
const MAX_FRAME_BYTES = 2 * 1024 * 1024;

export class RunnerCallError extends Error {
  override readonly name = 'RunnerCallError';
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** One authenticated runner. */
export class RunnerConnection {
  readonly runnerId: string;
  readonly #socket: WebSocket;
  readonly #channel: SecureChannel;
  readonly #pending = new Map<number, Pending>();
  #next = 0;
  #closed = false;

  constructor(runnerId: string, socket: WebSocket, channel: SecureChannel) {
    this.runnerId = runnerId;
    this.#socket = socket;
    this.#channel = channel;
  }

  /** One vocabulary request (`{ op, args }`); resolves with its result, rejects with the runner's refusal. */
  call(request: { readonly op: string; readonly args?: unknown }, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown> {
    if (this.#closed) return Promise.reject(new RunnerCallError('unavailable', 'The runner is not connected.'));
    this.#next += 1;
    const id = this.#next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new RunnerCallError('timeout', `The runner did not answer ${request.op} in time.`));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.#socket.send(this.#channel.seal({ id, request }));
    });
  }

  /**
   * A sealed frame from the runner: an answer, an event, a stream frame (terminal output) or egress log lines.
   * Throws on anything else
   * (the link then closes).
   */
  receive(
    text: string,
    onEvent: (event: RunnerEvent) => void,
    onStream: (stream: RunnerStream) => void = () => undefined,
    onEgress: (frame: EgressFrame) => void = () => undefined,
  ): void {
    const body = this.#channel.open(text);
    if (typeof body !== 'object' || body === null) throw new LinkError('frame body is not an object');
    const record = body as Record<string, unknown>;
    if ('event' in record) {
      onEvent(record['event'] as RunnerEvent);
      return;
    }
    if ('egress' in record) {
      const frame = parseEgressFrame(record);
      if (frame === null) throw new LinkError('malformed egress frame');
      onEgress(frame);
      return;
    }
    if ('stream' in record) {
      const stream = record['stream'];
      if (!isStream(stream)) throw new LinkError('malformed stream frame');
      onStream(stream);
      return;
    }
    const id = record['id'];
    if (typeof id !== 'number') throw new LinkError('answer without an id');
    const pending = this.#pending.get(id);
    if (pending === undefined) return; // Answered after its timeout.
    this.#pending.delete(id);
    clearTimeout(pending.timer);
    if (record['ok'] === true) pending.resolve(record['result']);
    else {
      const error = (record['error'] ?? {}) as { code?: unknown; message?: unknown };
      pending.reject(
        new RunnerCallError(
          typeof error.code === 'string' ? error.code : 'unavailable',
          typeof error.message === 'string' ? error.message : 'The runner refused.',
        ),
      );
    }
  }

  close(code = 1000, reason = 'closing'): void {
    if (!this.#closed) this.#socket.close(code, reason);
    this.closed();
  }

  /** The socket ended: every call still waiting fails. */
  closed(): void {
    this.#closed = true;
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new RunnerCallError('unavailable', 'The runner disconnected.'));
      this.#pending.delete(id);
    }
  }
}

function isStream(value: unknown): value is RunnerStream {
  if (typeof value !== 'object' || value === null) return false;
  const frame = value as Record<string, unknown>;
  // Preview port forwards (runner/src/preview/forward.ts).
  if (frame['kind'] === 'port.data') return typeof frame['connId'] === 'string' && typeof frame['data'] === 'string';
  if (frame['kind'] === 'port.end') {
    return typeof frame['connId'] === 'string' && (frame['error'] === null || typeof frame['error'] === 'string');
  }
  if (typeof frame['ptyId'] !== 'string') return false;
  if (frame['kind'] === 'pty.data') return typeof frame['data'] === 'string';
  if (frame['kind'] === 'pty.exit') return frame['exitCode'] === null || typeof frame['exitCode'] === 'number';
  return false;
}

export interface LinkHandlers {
  readonly secretFor: (runnerId: string) => string | undefined;
  readonly connected: (connection: RunnerConnection) => void;
  readonly disconnected: (connection: RunnerConnection) => void;
  readonly event: (connection: RunnerConnection, event: RunnerEvent) => void;
  /** Terminal output and exits (optional: without it they are dropped). */
  readonly stream?: (connection: RunnerConnection, stream: RunnerStream) => void;
  /** Egress log lines (A4b.3; optional: without it they are dropped). */
  readonly egress?: (connection: RunnerConnection, frame: EgressFrame) => void;
  readonly log: FastifyBaseLogger;
}

/** Wires the runner link's upgrade on `app.server`. */
export function attachRunnerLink(app: FastifyInstance, handlers: LinkHandlers): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  app.server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = (request.url ?? '').split('?')[0];
    if (pathname !== RUNNER_LINK_PATH) {
      // Another module may own this path; with no other listener nobody will answer it.
      if (app.server.listenerCount('upgrade') === 1) socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      handshake(ws, handlers);
    });
  });
  app.addHook('preClose', async () => {
    for (const client of wss.clients) client.close(1001, 'server stopping');
    await new Promise<void>((resolve) => {
      wss.close(() => {
        resolve();
      });
    });
  });
}

function handshake(ws: WebSocket, handlers: LinkHandlers): void {
  const challenge = newChallenge();
  let connection: RunnerConnection | null = null;
  const timer = setTimeout(() => {
    if (connection === null) ws.close(1008, 'no hello');
  }, HELLO_TIMEOUT_MS);
  ws.send(JSON.stringify(challenge));
  ws.on('message', (data: RawData, binary: boolean) => {
    try {
      if (binary) throw new LinkError('binary frame');
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data as ArrayBuffer).toString('utf8');
      if (connection === null) {
        const accepted = acceptHello(text, challenge, handlers.secretFor);
        clearTimeout(timer);
        ws.send(JSON.stringify(accepted.welcome));
        connection = new RunnerConnection(accepted.runnerId, ws, accepted.channel);
        handlers.connected(connection);
        return;
      }
      const current = connection;
      current.receive(
        text,
        (event) => {
          handlers.event(current, event);
        },
        (stream) => {
          handlers.stream?.(current, stream);
        },
        (frame) => {
          handlers.egress?.(current, frame);
        },
      );
    } catch (error) {
      handlers.log.warn({ err: error }, 'runner link: refused a frame; closing');
      ws.close(1008, 'protocol error');
    }
  });
  ws.on('close', () => {
    clearTimeout(timer);
    if (connection !== null) {
      connection.closed();
      handlers.disconnected(connection);
    }
  });
}
