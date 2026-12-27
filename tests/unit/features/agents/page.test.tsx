/**
 * The agents page in its four states (loading, error, empty, populated) against the in-process MockBackend: the
 * first view (Runs, pinned on and placed on the page whatever config/workbench.ts says) is what the tab opens on.
 */
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AgentsPage } from '../../../../src/features/agents/AgentsPage.tsx';
import { AGENT_MODULES } from '../../../../src/features/agents/modules.ts';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';
import { placeAll } from '../../workbench/support.ts';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { agents: { runs: true } }),
);

// Runs on the page, the rest elsewhere: the page opens on Runs.
const RUNS = placeAll([{ owner: 'agents', modules: AGENT_MODULES }], 'lab', { runs: 'owner' });

describePageStates({
  name: 'agents',
  // The current view is in the URL (`?view=`), so the page needs a router around it.
  Page: () => (
    <MemoryRouter>
      <AgentsPage workbench={RUNS} />
    </MemoryRouter>
  ),
  title: pageTitle('agents'),
  region: t('agents.runs.regionLabel'),
  emptyTitle: t('agents.runs.empty.title'),
  errorTitle: t('agents.runs.errorTitle'),
  content: 'listitem',
});
