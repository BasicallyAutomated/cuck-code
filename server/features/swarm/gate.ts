/**
 * The swarm's prelude on a worker socket (L.23). After the device-key handshake both ends exchange ONE pair of
 * frames before the worker wire starts: the instance that dialled says who it is (`swarm.hello`), the one serving
 * answers with its report, its folders and its ceiling for that peer (`swarm.welcome`). Everything after that is
 * the worker wire, unchanged.
 *
 * Every frame is held here from the start: the prelude reads from the front (`next`), and `release` hands the rest,
 * in order, to whoever now listens (the worker wire). Nothing that arrives while the prelude is being answered is
 * lost, however the frames were split across TCP chunks.
 */
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';

export const PRELUDE_TIMEOUT_MS = 10_000;

type Held = { readonly text: string } | { readonly bytes: Uint8Array };

export interface GatedSocket {
  /** The socket the worker wire attaches to (its listeners hear nothing until `release`). */
  readonly socket: WorkerSocket;
  /** The next held text frame, parsed as JSON (rejects on close, a binary frame or the timeout). */
  next(timeoutMs?: number): Promise<Record<string, unknown>>;
  /** From now on frames go to the socket's listeners; the ones held so far first, in order. */
  release(): void;
}

export function gate(raw: WorkerSocket): GatedSocket {
  const texts: ((frame: string) => void)[] = [];
  const binaries: ((bytes: Uint8Array) => void)[] = [];
  const held: Held[] = [];
  let open = false;
  let closed = false;
  let waiter: { resolve: (frame: Held) => void; reject: (error: Error) => void } | null = null;

  const deliver = (frame: Held): void => {
    if ('text' in frame) for (const listener of texts) listener(frame.text);
    else for (const listener of binaries) listener(frame.bytes);
  };
  const arrive = (frame: Held): void => {
    if (open) {
      deliver(frame);
      return;
    }
    if (waiter !== null) {
      const w = waiter;
      waiter = null;
      w.resolve(frame);
      return;
    }
    held.push(frame);
  };
  raw.onText((text) => {
    arrive({ text });
  });
  raw.onBinary((bytes) => {
    arrive({ bytes });
  });
  raw.onClose(() => {
    closed = true;
    waiter?.reject(new Error('the peer closed the connection'));
    waiter = null;
  });

  return {
    socket: {
      sendText: (frame) => raw.sendText(frame),
      sendBinary: (bytes) => raw.sendBinary(bytes),
      onText: (listener) => void texts.push(listener),
      onBinary: (listener) => void binaries.push(listener),
      onClose: (listener) => {
        raw.onClose(listener);
      },
      close: () => {
        raw.close();
      },
    },
    async next(timeoutMs = PRELUDE_TIMEOUT_MS) {
      const first = held.shift();
      const frame =
        first ??
        (await new Promise<Held>((resolve, reject) => {
          if (closed) {
            reject(new Error('the peer closed the connection'));
            return;
          }
          const timer = setTimeout(() => {
            waiter = null;
            reject(new Error('the peer did not answer in time'));
          }, timeoutMs);
          waiter = {
            resolve: (value) => {
              clearTimeout(timer);
              resolve(value);
            },
            reject: (error) => {
              clearTimeout(timer);
              reject(error);
            },
          };
        }));
      if (!('text' in frame)) throw new Error('the peer sent a binary frame before the worker wire');
      const parsed: unknown = JSON.parse(frame.text);
      if (typeof parsed !== 'object' || parsed === null) throw new Error('the peer sent a malformed frame');
      return parsed as Record<string, unknown>;
    },
    release() {
      open = true;
      for (const frame of held.splice(0)) deliver(frame);
    },
  };
}
