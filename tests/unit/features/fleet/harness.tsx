/**
 * The Machines page against the in-process MockBackend, inside a memory router (`/fleet/:machineId?`, as the app routes
 * it), at a chosen layout class. Helpers find the ONE list's rows and the open machine's details by their names.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { paths } from '../../../../src/app/route-paths.ts';
import type { LayoutClass } from '../../../../src/app/shell/index.ts';
import { t } from '../../../../src/copy/index.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { MACHINE_PARAM } from '../../../../src/features/fleet/params.ts';
import { Component as FleetRoute } from '../../../../src/features/fleet/route.tsx';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

export interface RenderMachinesOptions {
  readonly path?: string;
  readonly layout?: LayoutClass;
  readonly endpoints?: MockScenario['endpoints'];
}

/** Renders the page and waits for its list region to settle. */
export async function renderMachines(options: RenderMachinesOptions = {}) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: options.endpoints ?? {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const rendered = renderRoutes([{ path: `${paths.route('fleet')}/:${MACHINE_PARAM}?`, element: <FleetRoute /> }], {
    services,
    layout: createFakeLayoutController(options.layout ?? 'expanded'),
    initialEntries: [options.path ?? paths.route('fleet')],
  });
  const region = await screen.findByRole('region', { name: t('fleet.regionLabel') });
  await waitFor(() => {
    expect(region).toHaveAttribute('aria-busy', 'false');
  });
  return Object.assign(rendered, { region, handle, api: handle.client });
}

/** The ONE list (absent while a phone shows one machine's details). */
export const machineList = (): HTMLElement => screen.getByRole('list', { name: t('fleet.list.label') });

/** A row of the list, by the machine's name. */
export function machineRow(name: string): HTMLElement {
  const button = within(machineList()).getByRole('button', { name });
  const row = button.closest('li');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
}

/** The open machine's details (a region named by the machine), opening it from its row first when it is not shown. */
export async function machineDetail(name: string): Promise<HTMLElement> {
  const shown = screen.queryByRole('region', { name });
  if (shown !== null) return shown;
  await userEvent.click(within(machineRow(name)).getByRole('button', { name }));
  return screen.findByRole('region', { name });
}

/** The same, synchronously, for a test that already opened it (or the first machine on a wide layout). */
export function shownDetail(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}
