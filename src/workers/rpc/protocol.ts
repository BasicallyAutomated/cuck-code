/**
 * Typed worker RPC envelope (shared by main thread and workers; environment-neutral).
 *
 * Lifecycle: main posts `hello` (init payload, optional transferred ports) → worker answers `ready`
 * (the handshake; a missing `ready` within the timeout = the worker is broken, e.g. the packaged-WebView2
 * silent-hang class) → requests/responses/cancels/events flow.
 *
 * Guards: both sides DROP (and log in dev) any message whose `kind` is unknown, whose request id is not
 * pending, or whose method/topic is not in the schema. Payloads are plain structured-cloneable objects;
 * large buffers may be transferred.
 */

export const RPC_VERSION = 1;

/** Describes one worker's surface. */
export interface RpcSchema {
  readonly init: unknown;
  readonly ready: unknown;
  readonly methods: Readonly<Record<string, { readonly params: unknown; readonly result: unknown }>>;
  readonly events: Readonly<Record<string, unknown>>;
}

export type MethodName<S extends RpcSchema> = keyof S['methods'] & string;
export type EventTopic<S extends RpcSchema> = keyof S['events'] & string;
export type ParamsOf<S extends RpcSchema, M extends MethodName<S>> = S['methods'][M]['params'];
export type ResultOf<S extends RpcSchema, M extends MethodName<S>> = S['methods'][M]['result'];

export interface RpcErrorBody {
  /** 'cancelled' | 'timeout' | 'worker-crashed' | 'handler-error' | 'bad-request' | app-defined */
  readonly code: string;
  readonly message: string;
  /** Optional structured payload (e.g. an ApiErrorBody). */
  readonly data?: unknown;
}

export type RpcEnvelope =
  | { readonly kind: 'hello'; readonly v: typeof RPC_VERSION; readonly init: unknown }
  | { readonly kind: 'ready'; readonly v: typeof RPC_VERSION; readonly info: unknown }
  | { readonly kind: 'req'; readonly id: number; readonly method: string; readonly params: unknown }
  | { readonly kind: 'res'; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly kind: 'res'; readonly id: number; readonly ok: false; readonly error: RpcErrorBody }
  | { readonly kind: 'cancel'; readonly id: number }
  /** Liveness signal for long requests: resets that request's watchdog budget. */
  | { readonly kind: 'progress'; readonly id: number }
  /** Worker → main push (stream patches, lifecycle events, per-item results). */
  | { readonly kind: 'event'; readonly topic: string; readonly payload: unknown };

export type RpcKind = RpcEnvelope['kind'];

export const RPC_KINDS: readonly RpcKind[] = ['hello', 'ready', 'req', 'res', 'cancel', 'progress', 'event'];

/** Narrowing guard used on every incoming message (both directions). */
export function isRpcEnvelope(value: unknown): value is RpcEnvelope {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false;
  const kind: unknown = value.kind;
  return typeof kind === 'string' && (RPC_KINDS as readonly string[]).includes(kind);
}

/** Minimal port surface satisfied by Worker, DedicatedWorkerGlobalScope and MessagePort. */
export interface RpcPort {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message' | 'messageerror', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'messageerror', listener: (event: MessageEvent) => void): void;
}
