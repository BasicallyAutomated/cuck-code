/** RPC surface of the browser-test fixture worker (types only; shared by the test and the worker). */
import type { RpcSchema } from '../../../src/workers/rpc/protocol.ts';

export interface EchoInit {
  readonly greeting: string;
  /** Make onInit throw (exercises the init-failure → Worker 'error' → respawn path). */
  readonly failInit: boolean;
  /** Optional side channel, transferred with hello (like markdown.worker's delta port). */
  readonly sidePort?: MessagePort;
}

export interface EchoReady {
  /** Random per worker instance, so tests can tell a respawned worker from the original. */
  readonly instance: string;
  readonly greeting: string;
}

export interface EchoSchema extends RpcSchema {
  readonly init: EchoInit;
  readonly ready: EchoReady;
  readonly methods: {
    readonly echo: { readonly params: unknown; readonly result: unknown };
    /** Resolves after `ms` unless cancelled. */
    readonly slow: { readonly params: { readonly ms: number }; readonly result: 'done' };
    /** How many requests this instance has seen cancelled. */
    readonly cancelledCount: { readonly params: null; readonly result: number };
    /** Emits `count` tick events, then resolves with `count`. */
    readonly ticks: { readonly params: { readonly count: number }; readonly result: number };
    /** Busy-loops the worker thread for `ms` (a genuinely wedged worker: it cannot even see a cancel). */
    readonly spin: { readonly params: { readonly ms: number }; readonly result: 'spun' };
    /** Long request kept alive by progress pings every `intervalMs`. */
    readonly progressing: {
      readonly params: { readonly steps: number; readonly intervalMs: number };
      readonly result: number;
    };
    /** Schedules an uncaught exception in the worker (→ Worker 'error' event). */
    readonly crash: { readonly params: null; readonly result: 'scheduled' };
    /** Returns a transferred buffer of `size` bytes. */
    readonly buffer: { readonly params: { readonly size: number }; readonly result: ArrayBuffer };
  };
  readonly events: {
    readonly tick: { readonly n: number };
  };
}
