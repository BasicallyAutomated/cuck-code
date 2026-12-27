/**
 * The integrations page in its four states (loading, error, empty, populated) against the in-process MockBackend: the
 * first view (the directory, pinned on) is what the tab opens on.
 */
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { IntegrationsPage } from '../../../../src/features/integrations/IntegrationsPage.tsx';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { integrations: { directory: true } }),
);

describePageStates({
  name: 'integrations',
  Page: () => (
    <MemoryRouter>
      <IntegrationsPage />
    </MemoryRouter>
  ),
  title: pageTitle('integrations'),
  region: t('integrations.directory.regionLabel'),
  emptyTitle: t('integrations.directory.empty.title'),
  errorTitle: t('integrations.directory.errorTitle'),
  content: 'listitem',
});
