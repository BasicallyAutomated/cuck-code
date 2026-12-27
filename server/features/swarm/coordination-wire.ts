/**
 * The swarm's coordination channel (L.23 part 1): a small call-and-event wire over one paired socket at
 * `/v1/swarm/connect` (the same device-key handshake as the worker wire; the `swarm.hello` frame names the channel).
 * Both ends may call the other and both may send events, so the instance that dialled (it uses the other) and the one
 * that serves (it lets the other use it) reach each other over the one socket:
 *
 *   { t: 'call',  id, m, p }                       a call; `m` names the method, `p` its params (validated by the handler)
 *   { t: 'reply', id, ok: true,  v }               its answer
 *   { t: 'reply', id, ok: false, code, message }   its refusal (`SwarmCallError`)
 *   { t: 'event', e, d }                           something that happened (a room post, an engine's event)
 *
 * A frame is at most 256 KiB of text; anything else (binary, malformed, oversized) closes the channel. A call is
 * answered within `timeoutMs` or refused `unavailable`; every call waiting when the socket closes is refused the same.
 */
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';

export const MAX_CHANNEL_FRAME = 256 * 1024;
export const CALL_TIMEOUT_MS = 15_000;

export type SwarmCallCode = 'refused' | 'not_found' | 'conflict' | 'invalid' | 'unavailable';

const CODES: readonly SwarmCallCode[] = ['refused', 'not_found', 'conflict', 'invalid', 'unavailable'];

/** A refusal one end answers the other with (its code crosses; never a stack, never a secret). */
export class SwarmCallError extends Error {
  override readonly name = 'SwarmCallError';
  readonly code: SwarmCallCode;
  constructor(code: SwarmCallCode, message: string) {
    super(message);
    this.code = code;
  }
}

export type CallHandler = (method: string, params: unknown) => Promise<unknown>;
export type EventHandler = (event: string, data: unknown) => void;

type Frame =
  | { readonly t: 'call'; readonly id: number; readonly m: string; readonly p: unknown }
  | { readonly t: 'reply'; readonly id: number; readonly ok: true; readonly v: unknown }
  | {
      readonly t: 'reply';
      readonly id: number;
      readonly ok: false;
      readonly code: SwarmCallCode;
      readonly message: string;
    }
  | { readonly t: 'event'; readonly e: string; readonly d: unknown };

function parseFrame(text: string): Frame | null {
  if (text.length > MAX_CHANNEL_FRAME) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const frame = parsed as Record<string, unknown>;
  const name = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9.]{0,40}$/.test(value);
  if (frame['t'] === 'call' && Number.isSafeInteger(frame['id']) && name(frame['m']))
    return { t: 'call', id: frame['id'] as number, m: frame['m'], p: frame['p'] };
  if (frame['t'] === 'event' && name(frame['e'])) return { t: 'event', e: frame['e'], d: frame['d'] };
  if (frame['t'] === 'reply' && Number.isSafeInteger(frame['id'])) {
    const id = frame['id'] as number;
    if (frame['ok'] === true) return { t: 'reply', id, ok: true, v: frame['v'] };
    const code = CODES.find((known) => known === frame['code']) ?? 'unavailable';
    const message = typeof frame['message'] === 'string' ? frame['message'].slice(0, 500) : 'refused';
    return { t: 'reply', id, ok: false, code, message };
  }
  return null;
}

interface Waiting {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: SwarmCallError) => void;
  readonly timer: NodeJS.Timeout;
}

export class SwarmChannel {
  readonly #socket: WorkerSocket;
  readonly #waiting = new Map<number, Waiting>();
  readonly #events: EventHandler[] = [];
  readonly #closers: (() => void)[] = [];
  #handler: CallHandler = () => Promise.reject(new SwarmCallError('not_found', 'nothing answers that here'));
  #next = 1;
  #closed = false;

  constructor(socket: WorkerSocket) {
    this.#socket = socket;
    socket.onText((text) => {
      this.#receive(text);
    });
    socket.onBinary(() => {
      this.close();
    });
    socket.onClose(() => {
      this.#shut();
    });
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Who answers the other end's calls. */
  serve(handler: CallHandler): void {
    this.#handler = handler;
  }

  onEvent(handler: EventHandler): void {
    this.#events.push(handler);
  }

  onClose(listener: () => void): void {
    if (this.#closed) listener();
    else this.#closers.push(listener);
  }

  /** Calls the other end; refused `unavailable` when it does not answer in time or the channel closes. */
  call(method: string, params: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown> {
    if (this.#closed) return Promise.reject(new SwarmCallError('unavailable', 'the other instance is not connected'));
    const id = this.#next;
    this.#next += 1;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new SwarmCallError('unavailable', 'the other instance did not answer in time'));
      }, timeoutMs);
      timer.unref();
      this.#waiting.set(id, { resolve, reject, timer });
      this.#send({ t: 'call', id, m: method, p: params });
    });
  }

  /** Tells the other end something happened (dropped when the channel is closed). */
  emit(event: string, data: unknown): void {
    if (!this.#closed) this.#send({ t: 'event', e: event, d: data });
  }

  close(): void {
    this.#socket.close();
    this.#shut();
  }

  #send(frame: Frame): void {
    const text = JSON.stringify(frame);
    if (text.length > MAX_CHANNEL_FRAME) {
      if (frame.t === 'call') {
        const waiting = this.#waiting.get(frame.id);
        this.#waiting.delete(frame.id);
        if (waiting !== undefined) clearTimeout(waiting.timer);
        waiting?.reject(new SwarmCallError('invalid', 'that is too large to send'));
      } else if (frame.t === 'reply') {
        this.#send({ t: 'reply', id: frame.id, ok: false, code: 'invalid', message: 'the answer is too large' });
      }
      return;
    }
    this.#socket.sendText(text).catch(() => {
      this.#shut();
    });
  }

  #receive(text: string): void {
    const frame = parseFrame(text);
    if (frame === null) {
      this.close();
      return;
    }
    if (frame.t === 'event') {
      for (const handler of this.#events) handler(frame.e, frame.d);
      return;
    }
    if (frame.t === 'reply') {
      const waiting = this.#waiting.get(frame.id);
      if (waiting === undefined) return;
      this.#waiting.delete(frame.id);
      clearTimeout(waiting.timer);
      if (frame.ok) waiting.resolve(frame.v);
      else waiting.reject(new SwarmCallError(frame.code, frame.message));
      return;
    }
    const id = frame.id;
    this.#handler(frame.m, frame.p).then(
      (value) => {
        this.#send({ t: 'reply', id, ok: true, v: value ?? null });
      },
      (error: unknown) => {
        // Only a SwarmCallError's words cross; anything else is a fault here and says nothing about this machine.
        const known = error instanceof SwarmCallError;
        this.#send({
          t: 'reply',
          id,
          ok: false,
          code: known ? error.code : 'unavailable',
          message: known ? error.message : 'the other instance could not do that',
        });
      },
    );
  }

  #shut(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const [id, waiting] of this.#waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(new SwarmCallError('unavailable', 'the other instance is not connected'));
      this.#waiting.delete(id);
    }
    for (const listener of this.#closers.splice(0)) listener();
  }
}
