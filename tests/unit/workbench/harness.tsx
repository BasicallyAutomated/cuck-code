/**
 * Workbench host pages at a URL — whichever a test passes (the Lab at `/lab/:module?`, an owner's page, the admin
 * console), each with the modules placed as the test says — against the in-process MockBackend. Any other path
 * renders nothing, so a redirect's target is just the router's location. Generic on purpose: each feature's tests
 * pass its own page, so removing a feature takes its host tests with it.
 */
import { cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach } from 'vitest';
import { createInProcessApiClient, type ApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { LayoutClass } from '../../../src/app/shell/index.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

/** One host page: its route pattern and what renders there. */
export interface HostPage {
  readonly path: string;
  readonly element: ReactNode;
}

export interface HostOptions {
  readonly pages: readonly HostPage[];
  readonly layout?: LayoutClass;
  readonly scenario?: MockScenario;
  /** Adjusts the client before the page renders (spy an answer). */
  readonly prepare?: (client: ApiClient) => void;
}

export function renderHosts(url: string, { pages, layout = 'expanded', scenario, prepare }: HostOptions) {
  const handle = createInProcessApiClient({
    scenario: scenario ?? { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  prepare?.(handle.client);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const rendered = renderRoutes([...pages, { path: '*', element: null }], {
    services,
    layout: createFakeLayoutController(layout),
    initialEntries: [url],
  });
  return Object.assign(rendered, { handle });
}

/** Where the router is now: path and search. */
export const here = (router: ReturnType<typeof renderHosts>['router']): string =>
  `${router.state.location.pathname}${router.state.location.search}`;
