/**
 * The Agents page at a URL, against the in-process MockBackend (no latency: background work settles at once). By
 * default every agents module is placed on the page itself (`'owner'`), so its views test each module's panel; the
 * Lab and other placements have their own tests (tests/unit/workbench).
 */
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { paths } from '../../../../src/app/route-paths.ts';
import type { PlacedModule } from '../../../../src/app/workbench/placement.ts';
import { AgentsPage } from '../../../../src/features/agents/AgentsPage.tsx';
import { AGENT_MODULES } from '../../../../src/features/agents/modules.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';
import { placeAll } from '../../workbench/support.ts';

/** Every agents module on the Agents page. */
export const ON_THE_PAGE = (): PlacedModule[] => placeAll([{ owner: 'agents', modules: AGENT_MODULES }], 'owner');

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
  vi.restoreAllMocks();
});

export function renderAgents(
  search = '',
  scenario: MockScenario = { global: 'populated', endpoints: {} },
  workbench: readonly PlacedModule[] = ON_THE_PAGE(),
): ReturnType<typeof renderRoutes> & { readonly handle: ApiClientHandle } {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const rendered = renderRoutes([{ path: paths.route('agents'), element: <AgentsPage workbench={workbench} /> }], {
    services,
    layout: createFakeLayoutController('expanded'),
    initialEntries: [`${paths.route('agents')}${search}`],
  });
  return Object.assign(rendered, { handle });
}
