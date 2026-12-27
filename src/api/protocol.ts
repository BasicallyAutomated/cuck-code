/**
 * api.worker protocol (environment-neutral; shared by the main-thread facade and the worker).
 *
 * Methods: one per `request` endpoint, named like it and derived from the endpoint table (so adding an
 * endpoint never touches this file), plus the core methods below. Streams are started by `streamStart` and
 * report lifecycle events through `stream.event` (deltas go to markdown.worker over the delta port
 * instead); uploads by `uploadStart` with `upload.progress`; realtime events, connection status and
 * session changes arrive as `api.event`.
 */
import type { RpcSchema } from '../workers/rpc/protocol.ts';
import type {
  ApiErrorBody,
  ApiEvent,
  CallMedia,
  EndpointParams,
  EndpointResult,
  Id,
  Presence,
  RealtimeAction,
  RequestEndpointId,
  StreamLifecycleEvent,
  StreamOutcome,
  StreamRequest,
  UploadOutcome,
  UploadProgress,
} from './contract/index.ts';
import type { MockScenario } from '../mocks/scenario.ts';
import type { EngineLossReason, LocalEngineInit } from './worker/local-engine.ts';

export interface ApiWorkerInit {
  readonly mode: 'mock' | 'http';
  /** Dev/e2e mock scenario (parsed from `?mock=` on the main thread); ignored in http mode. */
  readonly scenario: MockScenario;
  /** Deterministic seed for generated mock data. */
  readonly seed: number;
  /** Port to markdown.worker for stream deltas (transferred in `hello`; replaced by `attachDeltaPort`). */
  readonly deltaPort?: MessagePort;
  /** Multiplies the mock backend's simulated latencies (tests; default 1, 0 = immediate). Mock mode only. */
  readonly latencyScale?: number;
  /**
   * The spawning page's `Date.now()` as it sent this init. The mock backend keeps its clock in step with the page's
   * (a worker has a clock of its own, which a page whose `Date` is pinned, as in e2e, does not move), so "now" means
   * the same moment on both sides. Mock mode only; the http backend's server has its own clock. Read while the worker
   * may still be starting (the init waits for it), so `syncClock` re-reads it once the worker answers.
   */
  readonly pageClockMs?: number;
  /**
   * The desktop app's own engine (local mode): HttpBackend talks to it instead of the build's base URL, with the
   * launch token as its bearer (./worker/local-engine.ts checks it is plain http on 127.0.0.1). Http mode only.
   */
  readonly localEngine?: LocalEngineInit;
  /**
   * The organisation this device chose to act in (accounts phase 2e; src/app/shell/account/account-choice.ts): the
   * http backend sends it with every request and on the realtime socket, the mock backend answers in it. Absent: none.
   */
  readonly account?: string;
}

export interface ApiWorkerReady {
  readonly mode: 'mock' | 'http';
  /** Global APIs api.worker verifiably removed from its scope (hardening diagnostics; tests assert it). */
  readonly sealedGlobals?: readonly string[];
}

export type StreamStartParams = StreamRequest & { readonly streamId: string };

export interface UploadStartParams {
  /** Client-chosen id (UUIDv7) that progress events and cancel refer to. */
  readonly uploadId: string;
  readonly file: Blob;
  readonly name: string;
  readonly mimeType: string;
  readonly conversationId?: Id;
}

/** One RPC method per `request` endpoint: `{ path?, query?, body? }` in, the endpoint's result out. */
export type EndpointMethods = {
  readonly [K in RequestEndpointId]: { readonly params: EndpointParams<K>; readonly result: EndpointResult<K> };
};

export interface ApiSchema extends RpcSchema {
  readonly init: ApiWorkerInit;
  readonly ready: ApiWorkerReady;
  /** The generated endpoint methods, then the core ones. */
  readonly methods: EndpointMethods & {
    /** Resolves with the terminal outcome; lifecycle events are pushed meanwhile. */
    readonly streamStart: { readonly params: StreamStartParams; readonly result: StreamOutcome };
    readonly streamCancel: { readonly params: { readonly streamId: string }; readonly result: null };
    /** Resolves with the outcome (never rejects for a failed upload); progress is pushed meanwhile. */
    readonly uploadStart: { readonly params: UploadStartParams; readonly result: UploadOutcome };
    readonly uploadCancel: { readonly params: { readonly uploadId: string }; readonly result: null };
    /** Opens or closes the realtime connection (the facade opens it while anyone subscribes). */
    readonly realtimeSet: { readonly params: { readonly active: boolean }; readonly result: null };
    readonly realtimeSend: { readonly params: RealtimeAction; readonly result: null };
    /**
     * Replaces the delta port (transferred with the call): markdown.worker respawned and the old port
     * died with it. Every active stream is re-opened on the new port with its text so far
     * (`stream.open`), then its appends continue there.
     */
    readonly attachDeltaPort: { readonly params: { readonly port: MessagePort }; readonly result: null };
    /**
     * Local mode (L.10): the engine's current address, answering the worker's `engine.lost` (or pushed unasked). Null
     * means no engine could be found. Checked in the worker as at init (./worker/local-engine.ts).
     */
    readonly retargetEngine: {
      /** `answers`: the id of the `engine.lost` this answers (absent: pushed unasked, the engine moved by itself). */
      readonly params: { readonly engine: LocalEngineInit | null; readonly answers?: number };
      readonly result: null;
    };
    /**
     * The page's `Date.now()` again, sent as soon as the worker is ready: the init's reading was taken before the
     * worker started, and the time it took to start (hundreds of ms on a loaded engine) would otherwise put the mock
     * backend's clock behind the page's. A ready worker reads this one within a few ms. api.worker's own; mock mode.
     */
    readonly syncClock: { readonly params: { readonly pageClockMs: number }; readonly result: null };
    /** Dev/e2e request log (endpoint ids + params), used by perf/laziness assertions. */
    readonly requestLog: { readonly params: null; readonly result: readonly RequestLogEntry[] };
    /** Dev/e2e (mock mode): replace a conversation's thread with `count` generated messages (perf runs). */
    readonly preloadMessages: {
      readonly params: { readonly conversationId: Id; readonly count: number };
      readonly result: null;
    };
    /** Dev/e2e (mock mode): someone else types, then sends a message (null = the mock direct conversation). */
    readonly simulateIncoming: { readonly params: { readonly conversationId: Id | null }; readonly result: null };
    /** Dev/e2e (mock mode): someone's presence changes (null = MockRealtime's defaults: Sam, the next state). */
    readonly simulatePresence: {
      readonly params: { readonly personId: Id | null; readonly presence: Presence | null };
      readonly result: null;
    };
    /** Dev/e2e (mock mode): someone calls the user (null = the mock direct conversation); it rings until answered. */
    readonly simulateCall: {
      readonly params: { readonly conversationId: Id | null; readonly media: CallMedia };
      readonly result: null;
    };
    /** Dev/e2e (mock mode): the connection goes down (`online: false`: requests fail) or comes back. */
    readonly simulateConnection: { readonly params: { readonly online: boolean }; readonly result: null };
  };
  readonly events: {
    readonly 'stream.event': { readonly streamId: string; readonly event: StreamLifecycleEvent };
    readonly 'upload.progress': UploadProgress;
    readonly 'api.event': ApiEvent;
    /**
     * Local mode: a request got a 401 (or the hub's CSRF refusal) or could not reach the engine, and why; the main
     * thread answers with `retargetEngine`.
     */
    readonly 'engine.lost': { readonly reason: EngineLossReason; readonly id: number };
  };
}

export interface RequestLogEntry {
  readonly endpoint: string;
  readonly params: unknown;
  readonly at: number;
  readonly outcome: 'ok' | 'error' | 'cancelled';
  readonly error?: ApiErrorBody;
}
