/**
 * The relay half of L.20: one lease's tool-host traffic carried through the hub as `toolHost` frames (hub API 2.1,
 * packages/sdk/src/hub/app-link/leases.ts) instead of a socket the agent dialled. A `RelaySocket` IS a WorkerSocket,
 * so the lease runs on an ordinary `WorkerLink` (sessions, the journal's resume, chunking) exactly as on a paired
 * worker; only the bytes take another road.
 *
 *  - Each worker-wire frame (at most 64 KiB: the link cuts anything bigger into binary frames) is one `toolHost`
 *    frame, base64. A text frame is its UTF-8 JSON; a binary frame says `binary: true` (the hub carries the flag to
 *    the agent's code-worker, which needs it to tell the two apart). A frame without the flag (an older hub) is told
 *    by its first byte: `{` for a text frame, 0 for a binary one (its 4-byte header length).
 *  - Frames are numbered per lease and direction, 1, 2, …; one out of order, seen twice, malformed or over 64 KiB
 *    closes the relay (`checkToolHostFrame`), which ends the lease's session.
 */
import {
  APP_LINK_MAX_TOOL_HOST_FRAME_BYTES,
  checkToolHostFrame,
  type AppLinkToolHostFrame,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { PeerProtocol } from '../../../packages/tool-host/src/protocol/negotiate.ts';
import { XFER_FRAMES } from '../../../packages/tool-host/src/protocol/worker-xfer.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';

/**
 * What a relayed agent speaks (cc232). A relayed lease has no handshake of its own (the hub vouched for the agent),
 * so no self-report names its frames: the agent's embedded tool-host at the rev AutoHUB pins (ah121) serves lanes and
 * transfer in frames, which is what sync, collect and lanes over the relay need. A worker that does not refuses the
 * order (it is answered as a refusal, never a hang).
 */
export const RELAYED_AGENT_PEER: PeerProtocol = {
  protocol: '1.3',
  frames: ['lane.clone', 'lane.push', ...XFER_FRAMES],
};

const OPEN_BRACE = 0x7b;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Encodes one worker-wire frame for the relay. */
export function relayFrameOf(frame: string | Uint8Array): string {
  const bytes = typeof frame === 'string' ? encoder.encode(frame) : frame;
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

/** Decodes a relayed frame: its text (a JSON frame) or its bytes (a binary frame); `binary` when the hub said. */
export function relayFrameFrom(
  base64: string,
  binary?: boolean,
): { readonly text: string } | { readonly bytes: Uint8Array } {
  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  const text = binary === undefined ? bytes[0] === OPEN_BRACE : !binary;
  return text ? { text: decoder.decode(bytes) } : { bytes };
}

/**
 * One relayed lease as a WorkerSocket. `send` hands a `toolHost` frame to the link up (resolving once it went);
 * `receive` takes the hub's frames down for this lease. `close` (either side) ends it for good.
 */
export class RelaySocket implements WorkerSocket {
  readonly leaseId: string;
  readonly #send: (frame: AppLinkToolHostFrame) => Promise<void>;
  readonly #text: ((frame: string) => void)[] = [];
  readonly #binary: ((bytes: Uint8Array) => void)[] = [];
  readonly #closes: (() => void)[] = [];
  #outSeq = 0;
  #inSeq = 0;
  #closed = false;
  /** Why it closed when the relay itself refused a frame (for the log), else null. */
  problem: string | null = null;

  constructor(leaseId: string, send: (frame: AppLinkToolHostFrame) => Promise<void>) {
    this.leaseId = leaseId;
    this.#send = send;
  }

  get closed(): boolean {
    return this.#closed;
  }

  sendText(frame: string): Promise<void> {
    return this.#out(frame);
  }

  sendBinary(bytes: Uint8Array): Promise<void> {
    return this.#out(bytes);
  }

  #out(frame: string | Uint8Array): Promise<void> {
    if (this.#closed) return Promise.reject(new Error('the relay is closed'));
    const base64 = relayFrameOf(frame);
    if (Buffer.byteLength(base64, 'base64') > APP_LINK_MAX_TOOL_HOST_FRAME_BYTES) {
      return Promise.reject(new Error('a relayed tool-host frame carries at most 64 KiB'));
    }
    this.#outSeq += 1;
    return this.#send({
      type: 'toolHost',
      leaseId: this.leaseId,
      seq: this.#outSeq,
      frame: base64,
      ...(typeof frame === 'string' ? {} : { binary: true }),
    });
  }

  /** A frame the hub relayed for this lease. A frame the checks refuse closes the relay. */
  receive(frame: AppLinkToolHostFrame): void {
    if (this.#closed) return;
    const check = checkToolHostFrame(frame, this.#inSeq);
    if (!check.ok) {
      this.problem = `${check.code}: ${check.message}`;
      this.close();
      return;
    }
    this.#inSeq = frame.seq;
    const decoded = relayFrameFrom(frame.frame, frame.binary);
    if ('text' in decoded) for (const listener of this.#text) listener(decoded.text);
    else for (const listener of this.#binary) listener(decoded.bytes);
  }

  onText(listener: (frame: string) => void): void {
    this.#text.push(listener);
  }

  onBinary(listener: (bytes: Uint8Array) => void): void {
    this.#binary.push(listener);
  }

  onClose(listener: () => void): void {
    this.#closes.push(listener);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const listener of this.#closes) listener();
  }
}
