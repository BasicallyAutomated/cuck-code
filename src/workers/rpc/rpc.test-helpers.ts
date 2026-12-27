/**
 * Test doubles for the RPC runtime (imported by *.test.ts only; never by app code).
 *
 * FakePort is an in-memory MessagePort pair that delivers on the microtask queue, so it cooperates with
 * Vitest fake timers (which leave queueMicrotask alone) — unlike Node's real MessageChannel, whose
 * delivery runs on the libuv loop. Messages are structured-cloned like the real thing (so
 * non-cloneable payloads throw DataCloneError synchronously), except when a transfer list is given: then
 * the payload is passed by reference and `event.ports` lists the transferred MessagePorts.
 */
import type { RpcPort } from './protocol.ts';
import type { WorkerLike } from './managed.ts';

type Listener = (event: MessageEvent) => void;

export class FakePort implements RpcPort {
  peer: FakePort | undefined;
  closed = false;
  started = false;
  /** Every message posted FROM this port, in order (inspection only). */
  readonly sent: { data: unknown; transfer: readonly Transferable[] }[] = [];
  readonly #listeners = { message: new Set<Listener>(), messageerror: new Set<Listener>() };

  postMessage(data: unknown, transfer: Transferable[] = []): void {
    if (this.closed) return;
    const payload = transfer.length > 0 ? data : structuredClone(data);
    this.sent.push({ data: payload, transfer });
    const peer = this.peer;
    if (!peer) return;
    const ports = transfer.filter((item): item is MessagePort => item instanceof MessagePort);
    queueMicrotask(() => {
      peer.#deliver('message', payload, ports);
    });
  }

  /** Simulates a message from the peer that could not be deserialized. */
  emitMessageError(): void {
    this.#deliver('messageerror', null, []);
  }

  /** Delivers raw data as if the peer had posted it (malformed-message tests). */
  receive(data: unknown): void {
    this.#deliver('message', data, []);
  }

  start(): void {
    this.started = true;
  }

  close(): void {
    this.closed = true;
  }

  addEventListener(type: 'message' | 'messageerror', listener: Listener): void {
    this.#listeners[type].add(listener);
  }

  removeEventListener(type: 'message' | 'messageerror', listener: Listener): void {
    this.#listeners[type].delete(listener);
  }

  listenerCount(): number {
    return this.#listeners.message.size + this.#listeners.messageerror.size;
  }

  #deliver(type: 'message' | 'messageerror', data: unknown, ports: readonly MessagePort[]): void {
    if (this.closed) return;
    const event = { data, ports } as unknown as MessageEvent;
    for (const listener of [...this.#listeners[type]]) listener(event);
  }
}

export function createFakePortPair(): [FakePort, FakePort] {
  const a = new FakePort();
  const b = new FakePort();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

/** Messages a port has posted, as plain envelopes. */
export function sentKinds(port: FakePort): string[] {
  return port.sent.map((entry) => String((entry.data as { kind?: unknown }).kind));
}

export interface FakeWorker extends WorkerLike {
  readonly port: FakePort;
  /** The worker-global side (what createRpcServer receives). */
  readonly scope: FakePort;
  terminated: boolean;
  /** Fires the Worker 'error' event (uncaught exception / script load failure). */
  fireError(): void;
}

/**
 * A Worker double: `setup(scope)` plays the worker script (typically `createRpcServer(scope, …)`).
 * `terminate()` closes both ends, so a wedged "worker" stops answering exactly like a killed one.
 */
export function createFakeWorker(setup: (scope: FakePort) => void): FakeWorker {
  const [port, scope] = createFakePortPair();
  const errorListeners = new Set<(event: Event) => void>();
  setup(scope);
  const worker = {
    port,
    scope,
    terminated: false,
    postMessage: (data: unknown, transfer?: Transferable[]) => {
      port.postMessage(data, transfer);
    },
    addEventListener: (type: string, listener: (event: never) => void) => {
      if (type === 'error') errorListeners.add(listener as (event: Event) => void);
      else port.addEventListener(type as 'message', listener as Listener);
    },
    removeEventListener: (type: string, listener: (event: never) => void) => {
      if (type === 'error') errorListeners.delete(listener as (event: Event) => void);
      else port.removeEventListener(type as 'message', listener as Listener);
    },
    terminate: () => {
      worker.terminated = true;
      port.close();
      scope.close();
    },
    fireError: () => {
      for (const listener of [...errorListeners]) listener(new Event('error'));
    },
  };
  return worker;
}

/** Lets queued microtask deliveries (and the async handlers they trigger) run to completion. */
export async function flush(rounds = 25): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}
