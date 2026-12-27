/**
 * Protocol 1.3's request/answer pairs on the hub's end of a worker link (../protocol/worker-frames.ts): `lane.clone`
 * and `lane.push` answered by `lane.result` (lanes on workers, A3.13), and `screen.capture` answered by
 * `screen.capture.result` plus the image's bytes as binary frames under the same `s` and `id` (A3.23).
 *
 * Like 1.2's transfers (./worker-transfer.ts), an answer that never comes (the worker went away, the session ended,
 * the time ran out) settles as a refusal, never as a hang; an answer for an id nobody waits for, or naming another
 * session, is ignored. A screenshot is handed over only once its bytes arrived whole: exactly the size the result
 * named, with the SHA-256 it named.
 */
import {
  SCREEN_REFUSALS,
  type LaneCloneMessage,
  type LanePushMessage,
  type LaneResult,
  type LaneResultMessage,
  type ScreenCaptureMessage,
  type ScreenCaptureResult,
  type ScreenCaptureResultMessage,
  type ScreenRefusal,
} from '../protocol/worker-frames.ts';
import type { WorkerSessionId } from '../protocol/worker.ts';

/** A lane clone or push may move a large bundle over a slow link; the worker gives up before this. */
export const LANE_TIMEOUT_MS = 30 * 60 * 1000;
/** A screenshot is one image. */
export const SCREEN_TIMEOUT_MS = 30 * 1000;
/** The largest image accepted (a 8K screen as PNG fits well inside). */
export const SCREEN_MAX_BYTES = 48 * 1024 * 1024;

/** What the hub asks for a lane: the frame without its envelope and id (the link adds them). */
export type LaneOrder = Omit<LaneCloneMessage, 's' | 'id'> | Omit<LanePushMessage, 's' | 'id'>;
/** What the hub asks for a screenshot. */
export type ScreenOrder = Omit<ScreenCaptureMessage, 'type' | 's' | 'id'>;

/** A screenshot as the hub hands it on: the result, and on success the image's bytes. */
export type ScreenShot =
  | (Extract<ScreenCaptureResult, { ok: true }> & { readonly data: Uint8Array })
  | Extract<ScreenCaptureResult, { ok: false }>;

interface PendingLane {
  readonly kind: 'lane';
  readonly s: WorkerSessionId;
  readonly laneId: string;
  readonly op: 'clone' | 'push';
  readonly settle: (result: LaneResult) => void;
}

interface PendingScreen {
  readonly kind: 'screen';
  readonly s: WorkerSessionId;
  readonly settle: (result: ScreenShot) => void;
  /** Set once the result said ok: the bytes still to come. */
  expect: {
    readonly result: Extract<ScreenCaptureResult, { ok: true }>;
    readonly chunks: Uint8Array[];
    got: number;
  } | null;
}

type Pending = PendingLane | PendingScreen;

const isRefusal = (value: unknown): value is ScreenRefusal =>
  typeof value === 'string' && (SCREEN_REFUSALS as readonly string[]).includes(value);

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The 1.3 calls a link is waiting on. */
export class Frame13Calls {
  readonly #pending = new Map<string, Pending>();
  #next = 0;

  #id(prefix: string): string {
    this.#next += 1;
    return `${prefix}${String(this.#next)}`;
  }

  /** Sends a lane order for session `s` through `send` and answers the worker's `lane.result`. */
  lane(
    s: WorkerSessionId,
    order: LaneOrder,
    send: (frame: string) => void,
    timeoutMs = LANE_TIMEOUT_MS,
    /** Called with the order's id before it is sent (the frames road keys its bytes by it). */
    onId?: (id: string) => void,
  ): Promise<LaneResult> {
    const id = this.#id('l');
    onId?.(id);
    const op = order.type === 'lane.clone' ? 'clone' : 'push';
    return new Promise<LaneResult>((resolve) => {
      const timer = setTimeout(() => {
        this.#finishLane(id, { ok: false, error: 'the worker did not answer the lane order in time' });
      }, timeoutMs);
      this.#pending.set(id, {
        kind: 'lane',
        s,
        laneId: order.laneId,
        op,
        settle: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
      });
      send(JSON.stringify({ ...order, s, id }));
    });
  }

  /** Sends `screen.capture` for session `s` and answers the screenshot once its bytes are here (or why not). */
  screen(
    s: WorkerSessionId,
    order: ScreenOrder,
    send: (frame: string) => void,
    timeoutMs = SCREEN_TIMEOUT_MS,
  ): Promise<ScreenShot> {
    const id = this.#id('c');
    return new Promise<ScreenShot>((resolve) => {
      const timer = setTimeout(() => {
        this.#finishScreen(id, {
          ok: false,
          reason: 'unsupported',
          error: 'the worker did not answer the screenshot in time',
        });
      }, timeoutMs);
      this.#pending.set(id, {
        kind: 'screen',
        s,
        expect: null,
        settle: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
      });
      send(JSON.stringify({ ...order, type: 'screen.capture', s, id }));
    });
  }

  /** A `lane.result` from the worker. */
  settleLane(message: Partial<LaneResultMessage>): void {
    if (typeof message.id !== 'string') return;
    const pending = this.#pending.get(message.id);
    if (pending?.kind !== 'lane' || pending.s !== message.s) return;
    if (message.laneId !== pending.laneId || message.op !== pending.op) {
      this.#finishLane(message.id, { ok: false, error: 'the worker answered for another lane or step' });
      return;
    }
    if (message.ok === true && typeof message.head === 'string') {
      this.#finishLane(message.id, {
        ok: true,
        head: message.head,
        ...(typeof message.size === 'number' ? { size: message.size } : {}),
        ...(typeof message.sha256 === 'string' ? { sha256: message.sha256 } : {}),
      });
      return;
    }
    const error = message.ok === false && typeof message.error === 'string' ? message.error : 'bad lane result';
    this.#finishLane(message.id, { ok: false, error: error.slice(0, 500) });
  }

  /** A `screen.capture.result` from the worker: a refusal settles now, an image waits for its bytes. */
  settleScreen(message: Partial<ScreenCaptureResultMessage>): void {
    if (typeof message.id !== 'string') return;
    const pending = this.#pending.get(message.id);
    if (pending?.kind !== 'screen' || pending.s !== message.s || pending.expect !== null) return;
    if (message.ok === false) {
      const reason = isRefusal(message.reason) ? message.reason : 'unsupported';
      const error = typeof message.error === 'string' ? message.error.slice(0, 500) : 'refused';
      this.#finishScreen(message.id, { ok: false, reason, error });
      return;
    }
    const { mediaType, width, height, bytes, sha256, capturedAt } = message as Partial<
      Extract<ScreenCaptureResultMessage, { ok: true }>
    >;
    const whole = (value: unknown): value is number =>
      typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
    if (
      message.ok !== true ||
      (mediaType !== 'image/png' && mediaType !== 'image/jpeg') ||
      !whole(width) ||
      !whole(height) ||
      !whole(bytes) ||
      bytes > SCREEN_MAX_BYTES ||
      typeof sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(sha256) ||
      typeof capturedAt !== 'number'
    ) {
      this.#finishScreen(message.id, { ok: false, reason: 'unsupported', error: 'bad screenshot result' });
      return;
    }
    pending.expect = { result: { ok: true, mediaType, width, height, bytes, sha256, capturedAt }, chunks: [], got: 0 };
  }

  /** Whether binary frames for (`s`, `id`) are a screenshot's bytes this link waits for. */
  wantsBytes(s: string, id: string): boolean {
    const pending = this.#pending.get(id);
    return pending?.kind === 'screen' && pending.s === s && pending.expect !== null;
  }

  /** One binary chunk of a screenshot (`wantsBytes` said yes). */
  bytes(id: string, offset: number, chunk: Uint8Array, final: boolean): void {
    const pending = this.#pending.get(id);
    if (pending?.kind !== 'screen' || pending.expect === null) return;
    const expect = pending.expect;
    if (offset !== expect.got || expect.got + chunk.byteLength > expect.result.bytes) {
      this.#finishScreen(id, { ok: false, reason: 'unsupported', error: 'the screenshot did not arrive intact' });
      return;
    }
    expect.chunks.push(chunk.slice());
    expect.got += chunk.byteLength;
    if (!final) return;
    const data = new Uint8Array(expect.got);
    let at = 0;
    for (const part of expect.chunks) {
      data.set(part, at);
      at += part.byteLength;
    }
    void sha256Hex(data).then((hash) => {
      if (data.byteLength !== expect.result.bytes || hash !== expect.result.sha256)
        this.#finishScreen(id, { ok: false, reason: 'unsupported', error: 'the screenshot did not arrive intact' });
      else this.#finishScreen(id, { ...expect.result, data });
    });
  }

  /** The session ended: nothing it waits for will be answered. */
  dropSession(s: WorkerSessionId): void {
    for (const [id, pending] of this.#pending) {
      if (pending.s !== s) continue;
      if (pending.kind === 'lane') this.#finishLane(id, { ok: false, error: 'the session ended' });
      else this.#finishScreen(id, { ok: false, reason: 'unsupported', error: 'the session ended' });
    }
  }

  #finishLane(id: string, result: LaneResult): void {
    const pending = this.#pending.get(id);
    if (pending?.kind !== 'lane') return;
    this.#pending.delete(id);
    pending.settle(result);
  }

  #finishScreen(id: string, result: ScreenShot): void {
    const pending = this.#pending.get(id);
    if (pending?.kind !== 'screen') return;
    this.#pending.delete(id);
    pending.settle(result);
  }
}
