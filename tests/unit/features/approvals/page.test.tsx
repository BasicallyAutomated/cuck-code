/** The approvals page in its four states (loading, error, empty, populated) against the in-process MockBackend. */
import { MemoryRouter } from 'react-router';
import { t } from '../../../../src/copy/index.ts';
import { ApprovalsPage } from '../../../../src/features/approvals/ApprovalsPage.tsx';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';

describePageStates({
  name: 'approvals',
  // The view and the open request live in the URL, so the page needs a router around it.
  Page: () => (
    <MemoryRouter>
      <ApprovalsPage />
    </MemoryRouter>
  ),
  title: pageTitle('approvals'),
  region: t('approvals.regionLabel'),
  emptyTitle: t('approvals.empty.title'),
  errorTitle: t('approvals.errorTitle'),
  content: 'listitem',
});
