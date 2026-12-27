/**
 * Composition root (frozen; Phase 1). Creates the platform adapter, the two workers (both spawned from
 * the main thread — never nested) joined by a MessageChannel so stream deltas flow api.worker →
 * markdown.worker without touching the UI thread, and the QueryClient.
 * The React provider lives in ./ServicesProvider.tsx (component-only file for Fast Refresh).
 *
 * The delta channel survives either worker's respawn (createWorkerServices): a port dies with the worker
 * holding it, so each respawn gets a fresh channel — one end to the new worker, the other to the survivor.
 */
import { QueryClient } from '@tanstack/react-query';
import { createContext, use } from 'react';
import { ApiRequestError, createApiClient, type ApiClient, type ApiClientHandle } from '../api/index.ts';
import { catalogHash, t } from '../copy/index.ts';
import { createMarkdownClient, type MarkdownClient } from './markdown/index.ts';
import { DEFAULT_SCENARIO, parseMockScenario, type MockScenario, type ParseResult } from '../mocks/scenario.ts';
import { getPlatform, type Platform } from '../platform/index.ts';
import type { MarkdownStrings } from '../workers/markdown/protocol.ts';
import type { WorkerLike } from '../workers/rpc/managed.ts';
import type { EngineLossReason, LocalEngineInit } from '../api/worker/local-engine.ts';
import { chooseLocalEngine, hubEngineChanges, reaskLocalEngine, type LocalEngineState } from './local-engine.ts';
import { readAccountChoice } from './shell/account/account-choice.ts';

export interface AppServices {
  readonly platform: Platform;
  readonly api: ApiClient;
  readonly apiHandle: ApiClientHandle;
  readonly markdown: MarkdownClient;
  readonly queryClient: QueryClient;
  /** Desktop local mode: whether the API worker talks to the app's own engine (./local-engine.ts); absent: off. */
  readonly localEngine?: LocalEngineState;
}

export const ServicesContext = createContext<AppServices | null>(null);

export function useServices(): AppServices {
  const services = use(ServicesContext);
  if (!services) throw new Error('useServices() outside <ServicesProvider>');
  return services;
}

/** Dev/e2e only: the `?mock=` scenario. Production builds always use the default scenario. */
function readScenario(): ParseResult {
  if (!__DEV_SURFACES__) return { scenario: DEFAULT_SCENARIO, ignored: [] };
  return parseMockScenario(new URLSearchParams(window.location.search).get('mock'));
}

/**
 * Retry once, and only errors the contract marks retryable. Never retry while a dev/e2e mock scenario is
 * active: scenarios like `error@page2` or `errorOnce` must surface deterministically.
 */
function retryPolicy(scenarioActive: boolean): (failureCount: number, error: unknown) => boolean {
  return (failureCount, error) =>
    !scenarioActive && failureCount < 1 && error instanceof ApiRequestError && error.body.retryable;
}

function isEngineUnreachable(error: unknown): boolean {
  return error instanceof ApiRequestError && error.body.code === 'engine_unreachable';
}

export function createQueryClient(scenarioActive = false): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        retry: retryPolicy(scenarioActive),
        refetchOnWindowFocus: false,
        // Only a query that failed because the engine did not answer comes back when the network does.
        refetchOnReconnect: (query) => isEngineUnreachable(query.state.error),
      },
    },
  });
}

export interface WorkerServicesOptions {
  readonly scenario: MockScenario;
  readonly seed: number;
  readonly strings: MarkdownStrings;
  readonly catalogHash: string;
  /** Mock latency multiplier (tests). */
  readonly latencyScale?: number;
  /** Test hooks: spawn the workers (default: the real modules). */
  readonly spawnApi?: () => WorkerLike;
  readonly spawnMarkdown?: () => WorkerLike;
  /** The desktop app's own engine (local mode), handed to api.worker's HttpBackend. */
  readonly localEngine?: LocalEngineInit;
  /** Where the engine listens now (see ApiClientOptions.reaskEngine). */
  readonly reaskEngine?: (reason: EngineLossReason) => Promise<LocalEngineInit | null>;
  /** The hub page: its endpoint again whenever its business view changes (src/app/local-engine.ts). */
  readonly engineChanges?: (listener: (engine: LocalEngineInit) => void) => () => void;
  /** The organisation this device acts in (./shell/account/account-choice.ts), handed to api.worker. */
  readonly account?: string;
}

export interface WorkerServices {
  readonly apiHandle: ApiClientHandle;
  readonly markdown: MarkdownClient;
}

/**
 * The two workers and the delta channel between them, kept connected across respawns:
 *  - api.worker respawned (`connectDeltaPort`): its first port died with it. A new channel: one end goes
 *    to the new worker in its init, the other to `markdown.attachDeltaPort`. The streams it was serving
 *    died with it (their `done` settles as an error and the chat ends them); new streams flow as usual.
 *  - markdown.worker respawned (`requestDeltaPort`, also when its circuit opens and the main thread reads
 *    deltas instead): a new channel, one end returned to the markdown client, the other to
 *    `apiHandle.attachDeltaPort`, where api.worker re-opens every active stream in full and continues.
 * Both hooks run only after a respawn, long after both clients exist.
 */
export function createWorkerServices(options: WorkerServicesOptions): WorkerServices {
  const clients: { apiHandle?: ApiClientHandle; markdown?: MarkdownClient } = {};
  const channel = new MessageChannel();
  const apiHandle = createApiClient({
    scenario: options.scenario,
    seed: options.seed,
    deltaPort: channel.port1,
    connectDeltaPort: () => {
      const fresh = new MessageChannel();
      if (clients.markdown?.attachDeltaPort) clients.markdown.attachDeltaPort(fresh.port2);
      else fresh.port2.close();
      return fresh.port1;
    },
    ...(options.latencyScale === undefined ? {} : { latencyScale: options.latencyScale }),
    ...(options.spawnApi ? { spawn: options.spawnApi } : {}),
    ...(options.localEngine ? { localEngine: options.localEngine } : {}),
    ...(options.reaskEngine ? { reaskEngine: options.reaskEngine } : {}),
    ...(options.engineChanges ? { engineChanges: options.engineChanges } : {}),
    ...(options.account === undefined ? {} : { account: options.account }),
  });
  const markdown = createMarkdownClient({
    deltaPort: channel.port2,
    catalogHash: options.catalogHash,
    strings: options.strings,
    requestDeltaPort: () => {
      if (!clients.apiHandle?.attachDeltaPort) return undefined;
      const fresh = new MessageChannel();
      clients.apiHandle.attachDeltaPort(fresh.port1);
      return fresh.port2;
    },
    ...(options.spawnMarkdown ? { spawn: options.spawnMarkdown } : {}),
  });
  clients.apiHandle = apiHandle;
  clients.markdown = markdown;
  return { apiHandle, markdown };
}

export async function createServices(): Promise<AppServices> {
  const platform = await getPlatform();
  const { scenario, ignored } = readScenario();
  if (ignored.length > 0) platform.log('warn', 'mock.scenario.ignored', { tokens: ignored.join(',') });
  const engine = await chooseLocalEngine(platform);
  const engineChanges = hubEngineChanges(platform);
  // The organisation this device chose (accounts phase 2e): read once per load; choosing another reloads the app.
  const account = readAccountChoice();
  const { apiHandle, markdown } = createWorkerServices({
    scenario,
    seed: 1,
    ...(engine.endpoint ? { localEngine: engine.endpoint } : {}),
    ...(engine.endpoint ? { reaskEngine: (reason: EngineLossReason) => reaskLocalEngine(platform, reason) } : {}),
    ...(engine.endpoint && engineChanges ? { engineChanges } : {}),
    ...(account === null ? {} : { account }),
    catalogHash: catalogHash(),
    strings: {
      footnoteLabel: t('markdown.footnoteLabel'),
      // Keep the `{n}` placeholder for the worker to fill per footnote.
      footnoteBackLabel: t('markdown.footnoteBackLabel', { n: '{n}' }),
    },
  });
  const scenarioActive = scenario.global !== null || Object.keys(scenario.endpoints).length > 0;
  return {
    platform,
    api: apiHandle.client,
    apiHandle,
    markdown,
    queryClient: createQueryClient(scenarioActive),
    localEngine: engine.state,
  };
}
