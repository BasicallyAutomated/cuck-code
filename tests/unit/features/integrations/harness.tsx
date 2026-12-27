/** The Integrations page at a URL, against the in-process MockBackend (no latency). */
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { resetPluginStore } from '../../../../src/app/plugins/store.ts';
import { paths } from '../../../../src/app/route-paths.ts';
import { IntegrationsPage } from '../../../../src/features/integrations/IntegrationsPage.tsx';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
  resetPluginStore();
  vi.restoreAllMocks();
});

export function renderIntegrations(
  search = '',
  scenario: MockScenario = { global: 'populated', endpoints: {} },
): ReturnType<typeof renderRoutes> & { readonly handle: ApiClientHandle } {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const rendered = renderRoutes([{ path: paths.route('integrations'), element: <IntegrationsPage /> }], {
    services,
    layout: createFakeLayoutController('expanded'),
    initialEntries: [`${paths.route('integrations')}${search}`],
  });
  return Object.assign(rendered, { handle });
}
