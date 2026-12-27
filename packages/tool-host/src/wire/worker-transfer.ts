/**
 * Sync and collect on the wire (A3.5, protocol 1.2 `transfer` / `transfer.result`): the hub's side of the one
 * request/answer pair that is not a tool call. The hub sends a `transfer` naming the session and an id; the worker
 * moves the bytes over the hub's HTTPS (never this socket) and answers `transfer.result` with that id. An answer
 * that never comes (the worker went away, the session ended) settles as a refusal, never as a hang.
 */
import type { TransferOrder, TransferResult, TransferResultMessage, WorkerSessionId } from '../protocol/worker.ts';

/** Long enough for a large bundle over a slow link; the worker's own transfer gives up well before. */
export const TRANSFER_TIMEOUT_MS = 30 * 60 * 1000;

interface Pending {
  readonly s: WorkerSessionId;
  readonly settle: (result: TransferResult) => void;
}

/** The transfers a link is waiting on. */
export class TransferCalls {
  readonly #pending = new Map<string, Pending>();
  #next = 0;

  /** Sends `order` for session `s` through `send` (a control frame) and answers the worker's result. */
  send(
    s: WorkerSessionId,
    order: TransferOrder,
    send: (frame: string) => void,
    timeoutMs = TRANSFER_TIMEOUT_MS,
    /** Called with the order's id before it is sent (the frames road keys its bytes by it). */
    onId?: (id: string) => void,
  ): Promise<TransferResult> {
    this.#next += 1;
    const id = `t${String(this.#next)}`;
    onId?.(id);
    return new Promise<TransferResult>((resolve) => {
      const timer = setTimeout(() => {
        this.#finish(id, { ok: false, error: 'the worker did not answer the transfer in time' });
      }, timeoutMs);
      this.#pending.set(id, {
        s,
        settle: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
      });
      send(JSON.stringify({ ...order, type: 'transfer', s, id }));
    });
  }

  /** A `transfer.result` frame from the worker (an unknown id, a late or forged answer, is ignored). */
  settle(message: Partial<TransferResultMessage>): void {
    if (typeof message.id !== 'string') return;
    const pending = this.#pending.get(message.id);
    if (pending === undefined || pending.s !== message.s) return;
    if (message.ok === true && typeof message.head === 'string') {
      this.#finish(message.id, {
        ok: true,
        head: message.head,
        ...(typeof message.size === 'number' ? { size: message.size } : {}),
        ...(typeof message.sha256 === 'string' ? { sha256: message.sha256 } : {}),
      });
      return;
    }
    const error = message.ok === false && typeof message.error === 'string' ? message.error : 'bad transfer result';
    this.#finish(message.id, { ok: false, error: error.slice(0, 500) });
  }

  /** The session ended: whatever it was transferring will not be answered. */
  dropSession(s: WorkerSessionId): void {
    for (const [id, pending] of this.#pending)
      if (pending.s === s) this.#finish(id, { ok: false, error: 'the session ended' });
  }

  #finish(id: string, result: TransferResult): void {
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    pending.settle(result);
  }
}
