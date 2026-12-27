/**
 * Transports: the same two backends the app's api.worker runs, used directly.
 *
 *  - `httpTransport`: HttpBackend — fetch + the SSE parser (replies, agent turns) + the realtime WebSocket, every
 *    answer validated by the contract's zod schemas, the engine's launch token (its attach file's, L.10) as the
 *    bearer of every request. There is no sign-in and nothing to refresh (L.13). Works in Node 24 (global fetch and
 *    WebSocket) and in browsers.
 *  - `mockTransport`: MockBackend in process — the whole mock server, the coding workspace and mock agent included
 *    (the CLI's `--mock`, tests, demos).
 */
import type { ApiEvent } from '../../../src/api/contract/index.ts';
import { HttpBackend } from '../../../src/api/worker/http-backend.ts';
import { MockBackend } from '../../../src/api/worker/mock-backend.ts';
import { DEFAULT_SCENARIO, parseMockScenario } from '../../../src/mocks/scenario.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';
import type { Transport } from './client.ts';
import { loggingFetch, type SdkLogger } from './log.ts';

/** Sinks the client connects after the backend exists. */
function sinks() {
  let events: (event: ApiEvent) => void = () => undefined;
  let deltas: (message: DeltaPortMessage) => void = () => undefined;
  return {
    events: (event: ApiEvent) => {
      events(event);
    },
    deltas: (message: DeltaPortMessage) => {
      deltas(message);
    },
    connectEvents: (sink: (event: ApiEvent) => void) => {
      events = sink;
    },
    connectDeltas: (sink: (message: DeltaPortMessage) => void) => {
      deltas = sink;
    },
  };
}

export interface HttpTransportOptions {
  /** The engine's origin (`http://127.0.0.1:<port>`, from its attach file). */
  readonly baseUrl: string;
  /**
   * The engine's per-launch token (the attach file's `token`), sent as `Authorization: Bearer` and in the realtime
   * hello. It lives as long as the engine; a restarted engine has a new one, read again from the attach file.
   */
  readonly token?: string;
  /** One redacted line per request (method, path, status, duration). */
  readonly logger?: SdkLogger;
  /** Default: the global fetch. */
  readonly fetch?: (input: URL, init: RequestInit) => Promise<Response>;
}

export function httpTransport(options: HttpTransportOptions): Promise<Transport> {
  const hub = sinks();
  const baseFetch = options.fetch ?? ((input: URL, init: RequestInit) => fetch(input, init));
  const backend = new HttpBackend({
    baseUrl: options.baseUrl,
    fetch: options.logger ? loggingFetch(baseFetch, options.logger) : baseFetch,
    events: hub.events,
    deltaSink: hub.deltas,
    // The socket goes to the API's own origin (the app's CSP check, satisfied by construction).
    allowedOrigins: [new URL(options.baseUrl).origin],
    bearer: options.token ?? null,
  });
  return Promise.resolve({ backend, connectEvents: hub.connectEvents, connectDeltas: hub.connectDeltas });
}

export interface MockTransportOptions {
  /** Multiplies the mock's simulated latencies (default 0: immediate; 1: as in the app). */
  readonly latencyScale?: number;
  /** The `?mock=` grammar (`sendCodeMessage:errorMidStream`, `empty`, …). */
  readonly scenario?: string;
  readonly seed?: number;
}

export function mockTransport(options: MockTransportOptions = {}): Transport {
  const hub = sinks();
  const backend = new MockBackend({
    scenario: options.scenario === undefined ? DEFAULT_SCENARIO : parseMockScenario(options.scenario).scenario,
    seed: options.seed ?? 1,
    latencyScale: options.latencyScale ?? 0,
    events: hub.events,
    deltaSink: hub.deltas,
  });
  return { backend, connectEvents: hub.connectEvents, connectDeltas: hub.connectDeltas };
}
