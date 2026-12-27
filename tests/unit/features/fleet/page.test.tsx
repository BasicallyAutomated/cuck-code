/** The Machines page in its four states (loading, error, empty, populated) against the in-process MockBackend. */
import { MemoryRouter } from 'react-router';
import { t } from '../../../../src/copy/index.ts';
import { FleetPage } from '../../../../src/features/fleet/FleetPage.tsx';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';

describePageStates({
  name: 'fleet',
  // The open machine lives in the URL (`/fleet/<id>`), so the page needs a router around it.
  Page: () => (
    <MemoryRouter>
      <FleetPage />
    </MemoryRouter>
  ),
  title: pageTitle('fleet'),
  region: t('fleet.regionLabel'),
  emptyTitle: t('fleet.empty.title'),
  errorTitle: t('fleet.errorTitle'),
  content: 'listitem',
});
