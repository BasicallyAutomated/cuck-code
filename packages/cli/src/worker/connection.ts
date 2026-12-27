/**
 * The worker's one outbound connection (A3.1; A0.4): dial `wss://<hub>/v1/machines/connect`, answer the challenge
 * with the device key (or, once, a pairing code), then hand the socket to the worker wire. When it drops, dial
 * again: 200 ms doubling to 5 s, with jitter, forever — unless the hub refuses the machine (revoked, unknown, bad
 * signature), which no retry can fix. The hub pings every 15 s; with no ping for two intervals the socket is
 * terminated here too, so a link that died without a close is noticed from both ends.
 */
import { WebSocket, type RawData } from 'ws';
import { WORKER_LIMITS } from '../../../tool-host/src/protocol/limits.ts';
import {
  signedPayload,
  WORKER_CONNECT_PATH,
  type AuthRefusal,
  type WorkerSelfReport,
} from '../../../tool-host/src/wire/worker-auth.ts';
import { reconnectDelay } from '../../../tool-host/src/wire/worker-hub.ts';
import type { WorkerSocket } from '../../../tool-host/src/wire/worker-mux.ts';
import type { Identity } from './identity.ts';
import { pinMatches } from './pin.ts';

const REFUSALS: readonly AuthRefusal[] = [
  'bad_frame',
  'bad_code',
  'unknown_machine',
  'revoked',
  'bad_signature',
  'timeout',
  'not_accepting',
];

export class WorkerRefused extends Error {
  override readonly name = 'WorkerRefused';
  readonly reason: AuthRefusal | 'unreachable' | 'pin_mismatch';
  constructor(reason: AuthRefusal | 'unreachable' | 'pin_mismatch') {
    super(`the hub refused this machine: ${reason}`);
    this.reason = reason;
  }
}

/** `https://hub.example` → `wss://hub.example/v1/machines/connect` (http → ws for a LAN hub). */
export function connectUrl(hubUrl: string): string {
  const url = new URL(hubUrl);
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
  url.pathname = WORKER_CONNECT_PATH;
  url.search = '';
  return url.toString();
}

const toBytes = (data: RawData): Uint8Array =>
  Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : new Uint8Array(data);

function socketOf(ws: WebSocket, pingIntervalMs: number): WorkerSocket {
  const texts: ((frame: string) => void)[] = [];
  const binaries: ((bytes: Uint8Array) => void)[] = [];
  const closes: (() => void)[] = [];
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  const arm = (): void => {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = setTimeout(
      () => {
        ws.terminate();
      },
      pingIntervalMs * (WORKER_LIMITS.pingMissedLimit + 1),
    );
  };
  arm();
  ws.on('ping', arm);
  ws.on('message', (data: RawData, isBinary: boolean) => {
    arm();
    if (isBinary) for (const listener of binaries) listener(toBytes(data));
    else {
      const text = Buffer.from(toBytes(data)).toString('utf8');
      for (const listener of texts) listener(text);
    }
  });
  ws.on('close', () => {
    if (watchdog !== null) clearTimeout(watchdog);
    for (const listener of closes) listener();
  });
  const send = (data: string | Uint8Array, binary: boolean): Promise<void> =>
    new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) {
        reject(new Error('socket closed'));
        return;
      }
      ws.send(data, { binary }, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  return {
    sendText: (frame) => send(frame, false),
    sendBinary: (bytes) => send(bytes, true),
    onText: (listener) => void texts.push(listener),
    onBinary: (listener) => void binaries.push(listener),
    onClose: (listener) => void closes.push(listener),
    close: () => {
      ws.close(1000, 'closing');
    },
  };
}

export interface DialOptions {
  readonly url: string;
  readonly identity: Identity;
  readonly report: WorkerSelfReport;
  /** Pair with this code (first connection) instead of connecting as the stored machine. */
  readonly pairingCode?: string;
  readonly pingIntervalMs?: number;
  readonly timeoutMs?: number;
  /**
   * The app's certificate fingerprint (L.18, ./pin.ts): the hub must present exactly that certificate, checked on
   * the upgrade before the challenge is answered; a `ws:` URL never matches. Undefined: the usual TLS checks.
   */
  readonly pin?: string;
}

/** One connection: resolves with the machine id and the socket once the hub said `auth.ok`. */
export function dial(options: DialOptions): Promise<{ readonly machineId: string; readonly socket: WorkerSocket }> {
  return new Promise((resolve, reject) => {
    const pin = options.pin;
    // A pinned hub's certificate is self-signed: no authority vouches for it, the pin does (checked on the upgrade).
    const ws = new WebSocket(options.url, {
      maxPayload: 64 * 1024 * 1024,
      ...(pin === undefined ? {} : { rejectUnauthorized: false }),
    });
    let phase: 'challenge' | 'answer' | 'open' = 'challenge';
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new WorkerRefused('timeout'));
    }, options.timeoutMs ?? 15_000);
    const fail = (error: Error): void => {
      clearTimeout(timer);
      ws.removeAllListeners('message');
      ws.terminate();
      reject(error);
    };
    let refused: WorkerRefused | null = null;
    if (pin !== undefined) {
      ws.on('upgrade', (response) => {
        if (!pinMatches(response.socket, pin)) {
          refused = new WorkerRefused('pin_mismatch');
          fail(refused);
        }
      });
    }
    ws.on('error', () => {
      if (phase !== 'open') fail(refused ?? new WorkerRefused('unreachable'));
    });
    ws.on('close', () => {
      if (phase !== 'open') fail(new WorkerRefused('unreachable'));
    });
    const onMessage = (data: RawData, isBinary: boolean): void => {
      if (isBinary) {
        fail(new WorkerRefused('bad_frame'));
        return;
      }
      let message: { type?: unknown; nonce?: unknown };
      try {
        message = JSON.parse(Buffer.from(toBytes(data)).toString('utf8')) as { type?: unknown; nonce?: unknown };
      } catch {
        fail(new WorkerRefused('bad_frame'));
        return;
      }
      if (phase === 'challenge' && message.type === 'auth.challenge' && typeof message.nonce === 'string') {
        phase = 'answer';
        void answer(message.nonce).then(
          (frame) => {
            ws.send(frame);
          },
          (error: unknown) => {
            fail(error instanceof Error ? error : new Error(String(error)));
          },
        );
        return;
      }
      if (phase !== 'answer') return;
      const reply = message as { type?: unknown; machineId?: unknown; reason?: unknown };
      if (reply.type === 'auth.ok' && typeof reply.machineId === 'string') {
        phase = 'open';
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve({
          machineId: reply.machineId,
          socket: socketOf(ws, options.pingIntervalMs ?? WORKER_LIMITS.pingIntervalMs),
        });
        return;
      }
      const reason = reply.type === 'auth.refused' ? REFUSALS.find((known) => known === reply.reason) : undefined;
      fail(new WorkerRefused(reason ?? 'bad_frame'));
    };
    const answer = async (nonce: string): Promise<string> => {
      const { identity, report } = options;
      if (options.pairingCode !== undefined) {
        const subject = { code: options.pairingCode, publicKey: identity.stored.publicKey };
        const signature = await identity.sign(signedPayload('pair', nonce, subject));
        return JSON.stringify({ type: 'auth.pair', ...subject, report, signature });
      }
      const machineId = identity.stored.machineId;
      if (machineId === null) throw new Error('this machine is not paired yet: run the pair command first');
      const signature = await identity.sign(signedPayload('connect', nonce, { machineId }));
      return JSON.stringify({ type: 'auth.connect', machineId, report, signature });
    };
    ws.on('message', onMessage);
  });
}

/** Refusals no retry can fix. */
const FATAL: readonly string[] = ['revoked', 'unknown_machine', 'bad_signature', 'bad_code', 'pin_mismatch'];

/**
 * Stays connected: `onSocket` gets each new socket (the worker wire attaches it); resolves when stopped, rejects on a
 * refusal no retry can fix.
 */
export async function stayConnected(
  options: DialOptions & {
    readonly onSocket: (socket: WorkerSocket) => void;
    readonly onState?: (state: 'connected' | 'waiting', delayMs?: number) => void;
    readonly signal?: AbortSignal;
  },
): Promise<void> {
  let attempt = 0;
  const stopped = (): boolean => options.signal?.aborted === true;
  while (!stopped()) {
    try {
      const { socket } = await dial(options);
      attempt = 0;
      options.onState?.('connected');
      const closed = new Promise<void>((resolve) => {
        socket.onClose(resolve);
      });
      options.onSocket(socket);
      const abort = (): void => {
        socket.close();
      };
      options.signal?.addEventListener('abort', abort, { once: true });
      await closed;
      options.signal?.removeEventListener('abort', abort);
    } catch (error) {
      if (error instanceof WorkerRefused && FATAL.includes(error.reason)) throw error;
    }
    if (stopped()) return;
    const delayMs = reconnectDelay(attempt, Math.random());
    attempt += 1;
    options.onState?.('waiting', delayMs);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}
