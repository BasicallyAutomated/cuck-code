/**
 * api.worker — the API layer's thread. Spawned from the main thread only (src/api/index.ts); speaks the
 * typed RPC envelope (ApiSchema) and hosts one backend chosen by `init.mode`:
 *   mock → MockBackend over the stub data in src/mocks (the skeleton's default),
 *   http → HttpBackend (fetch + SSE + zod validation) against config/app.config.ts API_BASE_URL, or the desktop
 *          app's own engine when the init carries one (local mode, ./local-engine.ts).
 * A build ships only the backend its `__API_MODE__` names (vite.config.ts): the other one's import is dead code, so a
 * mock build carries no zod and no schemas, an http build no mock data. Dev servers and tests keep both.
 * Each backend loads its features' fragments on demand (./fragments.ts).
 * Stream deltas leave through the delta relay (./delta-relay.ts) straight to markdown.worker, over
 * `init.deltaPort` until `attachDeltaPort` replaces it (markdown.worker respawned: every active stream is
 * re-opened on the new port); the main thread only gets lifecycle events (`stream.event`) and results.
 *
 * Hardening (./hardening.ts): once the backend exists, request-capable and script-loading APIs it does
 * not use are removed from the worker scope (`fetch` too in mock mode); the ready payload lists what was
 * removed. That narrows the attack surface but is not a network boundary (see hardening.ts).
 */
import { brand } from '#brand';
import { API_BASE_URL, API_ORIGINS } from '../../../config/app.config.ts';
import type { ApiEvent } from '../contract/index.ts';
import type { ApiSchema } from '../protocol.ts';
import { RpcError } from '../../workers/rpc/client.ts';
import type { RpcPort } from '../../workers/rpc/protocol.ts';
import { createRpcServer } from '../../workers/rpc/server.ts';
import type { Backend } from './backend.ts';
import { createDeltaRelay } from './delta-relay.ts';
import { createApiHandlers } from './handlers.ts';
import { globalsToSeal, sealGlobals } from './hardening.ts';
import { HttpBackend, type EngineTarget } from './http-backend.ts';
import {
  localEngineBase,
  localEngineBearer,
  localEngineHeaders,
  localEnginePress,
  type LocalEngineInit,
  resolveApiBase,
} from './local-engine.ts';
import { MockBackend } from './mock-backend.ts';

const WORKER_NAME = 'api' as const;

/** Developer-facing messages of programming errors (never served). */
const DIAGNOSTIC = { notBundled: 'api.worker: this build does not carry the backend for mode ' } as const;

const scope = self as unknown as RpcPort & typeof globalThis;
const deltas = createDeltaRelay();
let backend: Backend | undefined;
/**
 * The HttpBackend's open questions to the main thread (`engine.lost { reason, id }`, at most one per reason), each
 * answered by the `retargetEngine` that names its id.
 */
const engineAnswers = new Map<number, (target: EngineTarget | null) => void>();
let engineQuestions = 0;
/** How long a request waits for the main thread to say where the engine is now. */
const ENGINE_REASK_MS = 5000;

/** The checked target of a handed-over engine address; null when it is not a well-formed one. */
function engineTarget(init: LocalEngineInit | null): EngineTarget | null {
  const baseUrl = init ? localEngineBase(init, scope.location.origin) : null;
  if (!init || baseUrl === null) return null;
  return {
    baseUrl,
    bearer: localEngineBearer(init),
    press: localEnginePress(init),
    extraHeaders: localEngineHeaders(init),
    ...(init.renewed === true ? { renewed: true } : {}),
  };
}

/**
 * The spawning page's clock, read here: this worker's clock moved by how far the page's read when it sent a reading
 * (`ApiWorkerInit.pageClockMs`, then `syncClock`). It flows like the worker's own. The init's reading reaches the
 * worker only once it has started, so that start-up time is its error (hundreds of ms on a loaded engine, measured);
 * `syncClock`, sent when the worker is ready, replaces it with a reading whose error is one message's transit.
 */
let clockSkew = 0;
function setPageClock(pageClockMs: number): void {
  clockSkew = pageClockMs - Date.now();
}
const pageClock = (): number => Date.now() + clockSkew;

function requireBackend(): Backend {
  // Unreachable in practice: the RPC server answers requests only after onInit resolved.
  if (!backend) throw new Error('api.worker: request before init');
  return backend;
}

const server = createRpcServer<ApiSchema>(scope, {
  name: WORKER_NAME,
  onInit: (init) => {
    if (init.deltaPort) deltas.attach(init.deltaPort);
    if (init.pageClockMs !== undefined) setPageClock(init.pageClockMs);
    const events = (event: ApiEvent): void => {
      server.emit('api.event', event);
    };
    // Each condition is a build-time constant in a production build (`import.meta.env.DEV`, `__API_MODE__`): the
    // other backend is unused there, so the bundler leaves it out. Written inline so it folds.
    if (init.mode === 'http' && (import.meta.env.DEV || __API_MODE__ === 'http')) {
      // Created before sealGlobals: it captures the WebSocket constructor the seal then removes.
      // VITE_API_BASE_URL (a build-time env var, like VITE_API_MODE) points one dev or test build at another server
      // (staging, the code module's walk against a local server); its origin joins the allowed ones.
      const override: unknown = import.meta.env.VITE_API_BASE_URL;
      // The desktop app's own engine (local mode), when the main thread handed one over: it replaces the base URL,
      // and its launch token is the bearer of every request (./local-engine.ts).
      // A page the engine's LAN gateway serves hands over a relative base: this worker's own origin, and no bearer
      // (its session cookie; the gateway adds the token, L.17).
      const engineBase = init.localEngine ? localEngineBase(init.localEngine, scope.location.origin) : null;
      const configured = typeof override === 'string' && override !== '' ? override : API_BASE_URL;
      const baseUrl = engineBase ?? resolveApiBase(configured, scope.location.origin) ?? API_BASE_URL;
      backend = new HttpBackend({
        baseUrl,
        deltaSink: deltas.sink,
        events,
        allowedOrigins: baseUrl === API_BASE_URL ? API_ORIGINS : [...API_ORIGINS, new URL(baseUrl).origin],
        selfOrigin: scope.location.origin,
        ...(engineBase !== null && init.localEngine
          ? {
              bearer: localEngineBearer(init.localEngine),
              press: localEnginePress(init.localEngine),
              // The hub page's CSRF header (none on any other path).
              extraHeaders: localEngineHeaders(init.localEngine),
            }
          : {}),
        // The organisation this device chose (accounts phase 2e): every request and the realtime socket name it.
        ...(init.account === undefined ? {} : { account: init.account }),
        ...(engineBase !== null
          ? {
              reacquire: (reason) =>
                new Promise<EngineTarget | null>((resolve) => {
                  engineQuestions += 1;
                  const id = engineQuestions;
                  const timer = setTimeout(() => {
                    engineAnswers.get(id)?.(null);
                  }, ENGINE_REASK_MS);
                  engineAnswers.set(id, (target) => {
                    clearTimeout(timer);
                    engineAnswers.delete(id);
                    resolve(target);
                  });
                  server.emit('engine.lost', { reason, id });
                }),
            }
          : {}),
      });
    } else if (init.mode === 'mock' && (import.meta.env.DEV || __API_MODE__ === 'mock')) {
      backend = new MockBackend({
        scenario: init.scenario,
        seed: init.seed,
        deltaSink: deltas.sink,
        events,
        ...(init.latencyScale === undefined ? {} : { latencyScale: init.latencyScale }),
        ...(init.pageClockMs === undefined ? {} : { now: pageClock }),
        placeholders: { appName: brand.app.name },
        ...(init.account === undefined ? {} : { account: init.account }),
      });
    } else throw new Error(DIAGNOSTIC.notBundled + init.mode);
    return { mode: init.mode, sealedGlobals: sealGlobals(scope, globalsToSeal(init.mode)) };
  },
  handlers: {
    ...createApiHandlers(requireBackend),
    retargetEngine: ({ engine, answers }) => {
      const target = engineTarget(engine);
      const engineAnswer = answers === undefined ? undefined : engineAnswers.get(answers);
      if (engineAnswer) engineAnswer(target);
      // Folds like onInit's condition, or a mock build keeps HttpBackend (and zod with it) for this one check.
      else if ((import.meta.env.DEV || __API_MODE__ === 'http') && target && backend instanceof HttpBackend) {
        backend.retarget(target);
      }
      return null;
    },
    syncClock: ({ pageClockMs }) => {
      setPageClock(pageClockMs);
      return null;
    },
    attachDeltaPort: ({ port }) => {
      if (!(port instanceof MessagePort)) throw new RpcError('bad-request', 'attachDeltaPort: not a MessagePort');
      deltas.attach(port);
      return null;
    },
  },
});
