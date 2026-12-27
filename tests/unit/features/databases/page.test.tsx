/**
 * The Databases page in its four states (loading, error, empty, populated) against the in-process MockBackend: the
 * Databases view is what the tab opens on.
 */
import { MemoryRouter } from 'react-router';
import { t } from '../../../../src/copy/index.ts';
import { DatabasesPage } from '../../../../src/features/databases/DatabasesPage.tsx';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';

describePageStates({
  name: 'databases',
  Page: () => (
    <MemoryRouter>
      <DatabasesPage />
    </MemoryRouter>
  ),
  title: pageTitle('databases'),
  region: t('databases.regionLabel'),
  emptyTitle: t('databases.empty.title'),
  errorTitle: t('databases.errorTitle'),
  content: 'listitem',
});
