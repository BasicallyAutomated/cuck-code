/**
 * The Lab page at a section (`/lab/<module>`, the lab feature's own modules placed in it, its navigation in a sidebar
 * slot), against the in-process MockBackend AND the in-process markdown engine (the reply streams' deltas go from the
 * backend straight into it, as api.worker → markdown.worker does in the app).
 */
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { createInProcessMarkdownClient, type InProcessMarkdownClient } from '../../../../src/app/markdown/index.ts';
import { paths } from '../../../../src/app/route-paths.ts';
import { LabPage } from '../../../../src/features/lab/LabPage.tsx';
import { LAB_MODULES } from '../../../../src/features/lab/modules.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { STRINGS } from '../../markdown/helpers.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';
import { WithShellSlots } from '../../workbench/shell-slots.tsx';
import { placeAll } from '../../workbench/support.ts';

const handles: ApiClientHandle[] = [];
const clients: InProcessMarkdownClient[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
  for (const client of clients.splice(0)) client.dispose();
});

/** `at`: what follows `/lab` (`/compare`, `?view=compare`). */
export function renderLab(
  at = '',
  scenario: MockScenario = { global: 'populated', endpoints: {} },
): ReturnType<typeof renderRoutes> & { readonly handle: ApiClientHandle; readonly markdown: InProcessMarkdownClient } {
  const markdown = createInProcessMarkdownClient({ strings: STRINGS, catalogHash: 'test' });
  clients.push(markdown);
  const handle = createInProcessApiClient({
    scenario,
    seed: 1,
    deltaSink: (message) => {
      markdown.acceptDelta(message);
    },
    latencyScale: 0,
  });
  handles.push(handle);
  const services = { ...createTestServices({ api: handle.client, apiHandle: handle }), markdown };
  const workbench = placeAll([{ owner: 'lab', modules: LAB_MODULES }], 'lab');
  const rendered = renderRoutes(
    [
      {
        path: `${paths.route('lab')}/:module?`,
        element: (
          <WithShellSlots>
            <LabPage workbench={workbench} />
          </WithShellSlots>
        ),
      },
    ],
    { services, layout: createFakeLayoutController('expanded'), initialEntries: [`${paths.route('lab')}${at}`] },
  );
  return Object.assign(rendered, { handle, markdown });
}
