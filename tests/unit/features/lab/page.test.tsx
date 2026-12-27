/**
 * The Lab page in its four states (loading, error, empty, populated) against the in-process MockBackend, opened on
 * its first module of the lab feature's own (Traces: the snapshot's figures and traces). `workbench.access` is pinned off
 * here (the gate has its own test: ./access.test.tsx).
 */
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { LabPage } from '../../../../src/features/lab/LabPage.tsx';
import { LAB_MODULES } from '../../../../src/features/lab/modules.ts';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';
import { placeAll } from '../../workbench/support.ts';

// The Lab's evals, experiments and traces are placed off in config/workbench.ts (cc/shake 5341ec8e: their engine
// side was stripped); these tests exercise them, so they pin them on (AGENTS.md rule 7: a test pins its switches).
vi.mock('../../../../config/workbench.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../config/workbench.ts')>();
  return { ...actual, WORKBENCH: { ...actual.WORKBENCH, evals: 'lab', experiments: 'lab', traces: 'lab' } };
});

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {}),
);

// Traces only: the page opens on it.
const TRACES = placeAll([{ owner: 'lab', modules: LAB_MODULES }], 'off', { traces: 'lab' });

describePageStates({
  name: 'lab',
  // The module is the URL's segment, so the page needs a router around it.
  Page: () => (
    <MemoryRouter>
      <LabPage workbench={TRACES} />
    </MemoryRouter>
  ),
  title: pageTitle('lab'),
  region: t('lab.regions.traces'),
  emptyTitle: t('lab.empty.title'),
  errorTitle: t('lab.errorTitle'),
  // The traces table.
  content: 'row',
});
