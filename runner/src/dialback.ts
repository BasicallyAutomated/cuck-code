/**
 * The runner's end of the link (./protocol.ts): it dials the hub, proves it holds the secret, checks the hub proves
 * it too, then answers sealed requests with sealed responses and pushes its events. The link drops and comes back
 * with a capped backoff; events raised while it is down wait in a short queue (the newest 200).
 *
 * Body shapes inside sealed frames:
 *   hub → runner   { id, request }                          (request: ./vocabulary.ts, parsed strictly here)
 *   runner → hub   { id, ok: true, result } | { id, ok: false, error: { code, message } } | { event } | { stream }
 *
 * `stream` frames (terminal output, ./terminals.ts) are live only: dropped while the link is down (a terminal does
 * not outlive its link; the hub ends it).
 */
import {
  acceptWelcome,
  answerChallenge,
  LinkError,
  parseChallenge,
  type Challenge,
  type Hello,
  type SecureChannel,
} from './protocol.ts';
import type { EgressLogEntry } from './egress/log.ts';
import type { Runner, RunnerEvent } from './runner.ts';
import type { RunnerStream } from './terminals.ts';
import { RequestError } from './strict.ts';
import { parseRequest, type RunnerRequest } from './vocabulary.ts';

export interface DialbackOptions {
  readonly url: string;
  readonly runnerId: string;
  readonly secret: string;
  readonly runner: Runner;
  readonly log: (line: string) => void;
}

const MAX_QUEUED_EVENTS = 200;
/** Egress log lines waiting for the link (the newest kept; a dropped one is counted in the next frame). */
const MAX_QUEUED_EGRESS = 2000;
const MAX_BACKOFF_MS = 30_000;

export class Dialback {
  readonly #options: DialbackOptions;
  readonly #queue: RunnerEvent[] = [];
  readonly #egress: EgressLogEntry[] = [];
  #egressDropped = 0;
  #socket: WebSocket | null = null;
  #channel: SecureChannel | null = null;
  #closed = false;
  #backoffMs = 500;

  constructor(options: DialbackOptions) {
    this.#options = options;
  }

  /** Called by the runner for each event (wire it as the Runner's `emit`). */
  push(event: RunnerEvent): void {
    if (this.#channel !== null && this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(this.#channel.seal({ event }));
      return;
    }
    this.#queue.push(event);
    if (this.#queue.length > MAX_QUEUED_EVENTS) this.#queue.shift();
  }

  /**
   * One egress log line (A4b.3, wire it as the proxy's `record`). Kept while the link is down, unlike terminal
   * output: the log is the record of what left the sandbox, so a line dropped from a full queue is counted.
   */
  pushEgress(entry: EgressLogEntry): void {
    if (this.#channel !== null && this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(this.#channel.seal({ egress: [entry], dropped: this.#takeDropped() }));
      return;
    }
    this.#egress.push(entry);
    if (this.#egress.length > MAX_QUEUED_EGRESS) {
      this.#egress.shift();
      this.#egressDropped += 1;
    }
  }

  #takeDropped(): number {
    const dropped = this.#egressDropped;
    this.#egressDropped = 0;
    return dropped;
  }

  /** Terminal output and exits (wire it as the Runner's `emitStream`). */
  pushStream(stream: RunnerStream): void {
    if (this.#channel !== null && this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(this.#channel.seal({ stream }));
    }
  }

  connect(): void {
    if (this.#closed) return;
    const { url, runnerId, secret, runner, log } = this.#options;
    const socket = new WebSocket(url);
    this.#socket = socket;
    let challenge: Challenge | null = null;
    let hello: Hello | null = null;
    socket.addEventListener('message', (message) => {
      void (async () => {
        const text = typeof message.data === 'string' ? message.data : '';
        try {
          if (challenge === null) {
            challenge = parseChallenge(text);
            hello = answerChallenge(secret, runnerId, challenge);
            socket.send(JSON.stringify(hello));
            return;
          }
          if (this.#channel === null) {
            if (hello === null) throw new LinkError('welcome before hello');
            this.#channel = acceptWelcome(text, secret, challenge, hello);
            this.#backoffMs = 500;
            log('link: connected and authenticated');
            for (const event of this.#queue.splice(0)) socket.send(this.#channel.seal({ event }));
            const egress = this.#egress.splice(0);
            for (let at = 0; at < egress.length; at += 200) {
              const dropped = at === 0 ? this.#takeDropped() : 0;
              socket.send(this.#channel.seal({ egress: egress.slice(at, at + 200), dropped }));
            }
            return;
          }
          const channel = this.#channel;
          const body = channel.open(text);
          const id = typeof body === 'object' && body !== null && 'id' in body ? body.id : null;
          if (typeof id !== 'number' || !Number.isInteger(id)) throw new LinkError('request without an id');
          const answer = await dispatch(runner, (body as { request?: unknown }).request, parseRequest, log);
          socket.send(channel.seal({ id, ...answer }));
        } catch (error) {
          // A protocol failure is never skipped: the link closes and is dialled again.
          log(`link: closing (${error instanceof Error ? error.message : String(error)})`);
          socket.close(1008, 'protocol error');
        }
      })();
    });
    socket.addEventListener('close', () => {
      this.#channel = null;
      this.#socket = null;
      if (this.#closed) return;
      const wait = this.#backoffMs;
      this.#backoffMs = Math.min(MAX_BACKOFF_MS, this.#backoffMs * 2);
      setTimeout(() => {
        this.connect();
      }, wait);
    });
    socket.addEventListener('error', () => {
      // 'close' follows and redials.
    });
  }

  close(): void {
    this.#closed = true;
    this.#socket?.close(1000, 'runner stopping');
  }
}

export type DispatchAnswer =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } };

/**
 * One request from the hub, end to end: parsed strictly (`parse`, the vocabulary's reader; the sandbox verify passes
 * a lenient one as a mutant and checks it is caught), run, and answered. Never throws: a refusal is an answer.
 */
export async function dispatch(
  runner: Runner,
  raw: unknown,
  parse: (value: unknown) => RunnerRequest,
  log: (line: string) => void = () => undefined,
): Promise<DispatchAnswer> {
  try {
    return { ok: true, result: await runner.handle(parse(raw)) };
  } catch (error) {
    if (error instanceof RequestError) return { ok: false, error: { code: error.code, message: error.message } };
    log(`request failed: ${String(error)}`);
    return { ok: false, error: { code: 'unavailable', message: 'The runner could not do that.' } };
  }
}
