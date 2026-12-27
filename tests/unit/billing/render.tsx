/** Renders billing pieces against an in-process MockBackend (populated, no latency), inside a memory router. */
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { DEFAULT_SCENARIO, type MockScenario } from '../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders, type FakePlatform } from '../shell/harness.tsx';

export interface BillingRender {
  readonly handle: ApiClientHandle;
  readonly platform: FakePlatform;
  /** The router's current search string. */
  readonly search: () => string;
}

export function renderBilling(
  ui: ReactNode,
  { url = '/', scenario = DEFAULT_SCENARIO }: { readonly url?: string; readonly scenario?: MockScenario } = {},
): BillingRender {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const location = { search: '' };
  function Spy() {
    location.search = useLocation().search;
    return null;
  }
  render(
    <TestProviders services={services}>
      <MemoryRouter initialEntries={[url]}>
        {ui}
        <Spy />
      </MemoryRouter>
    </TestProviders>,
  );
  return { handle, platform: services.platform, search: () => location.search };
}

/** The endpoint ids the page has requested so far. */
export async function requested(handle: ApiClientHandle): Promise<readonly string[]> {
  return (await handle.requestLog()).map((entry) => entry.endpoint);
}
