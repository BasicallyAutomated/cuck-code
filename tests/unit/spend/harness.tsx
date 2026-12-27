/**
 * The Spending tab in a test: its panel at `/spend` (and a stand-in page for any other path, so a link can be
 * followed) against the in-process MockBackend, with the clock at the mock epoch (the sample calls are the thirty
 * days before it). Returns the router, the request log and the fake platform's file saver.
 */
import { vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { GlobalState } from '../../../src/mocks/scenario.ts';
import { MOCK_EPOCH_MS } from '../../../src/mocks/chat.mock.ts';
import { SpendPanel } from '../../../src/app/spend/SpendPanel.tsx';
import { SpendParkedBanner } from '../../../src/app/spend/SpendParkedBanner.tsx';
import type { SaveFileRequest } from '../../../src/platform/types.ts';
import { createFakePlatform, createTestServices, renderRoutes } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
export function disposeSpendHandles(): void {
  for (const handle of handles.splice(0)) handle.dispose();
}

export interface SpendRenderOptions {
  readonly state?: GlobalState;
  readonly url?: string;
  /** Render a session's paused banner instead of the panel. */
  readonly bannerFor?: string;
}

export function renderSpend({ state = 'populated', url = '/spend', bannerFor }: SpendRenderOptions = {}) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: state, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  const saveFile = vi.fn((_file: SaveFileRequest) => Promise.resolve(true));
  const platform = createFakePlatform({ saveFile });
  // Every client call with its arguments (the mock's request log keeps no mutation bodies).
  const sent: { readonly method: string; readonly args: readonly unknown[] }[] = [];
  const api = new Proxy(apiHandle.client, {
    get: (target, property): unknown => {
      const value: unknown = Reflect.get(target, property);
      if (typeof value !== 'function' || typeof property !== 'string') return value;
      return (...args: unknown[]): unknown => {
        sent.push({ method: property, args });
        return (value as (...given: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const services = createTestServices({ api, apiHandle, platform });
  const now = () => MOCK_EPOCH_MS;
  const result = renderRoutes(
    [
      {
        path: '/spend',
        element: <SpendPanel now={now} />,
      },
      { path: '/session', element: bannerFor === undefined ? null : <SpendParkedBanner sessionId={bannerFor} /> },
      { path: '*', element: null },
    ],
    { services, initialEntries: [url] },
  );
  const endpoints = async () => (await apiHandle.requestLog()).map((entry) => entry.endpoint);
  /** The arguments of every call of one client method, as JSON. */
  const sentTo = (method: string): string[] =>
    sent.filter((call) => call.method === method).map((call) => JSON.stringify(call.args));
  return {
    ...result,
    apiHandle,
    saveFile,
    endpoints,
    sentTo,
    search: () => new URLSearchParams(result.router.state.location.search),
  };
}
