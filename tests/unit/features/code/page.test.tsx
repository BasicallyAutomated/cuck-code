/** The Code tab's project picker in its four states (loading, error, empty, populated) against the in-process MockBackend. */
import { MemoryRouter } from 'react-router';
import { t } from '../../../../src/copy/index.ts';
import { CodePage } from '../../../../src/features/code/CodePage.tsx';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';

describePageStates({
  name: 'code',
  // Opening a project sets `?project=`, so the page needs a router around it.
  Page: () => (
    <MemoryRouter>
      <CodePage />
    </MemoryRouter>
  ),
  title: pageTitle('code'),
  region: t('code.projects.regionLabel'),
  emptyTitle: t('code.projects.empty.title'),
  errorTitle: t('code.projects.errorTitle'),
  content: 'listitem',
});
