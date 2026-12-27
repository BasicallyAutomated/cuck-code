/**
 * The policy panel (A3.15-A3.17) in its four states (loading, error, empty, populated) on the fleet page that mounts
 * it, against the in-process MockBackend: a lazy chunk with its own region and its own catalog.
 */
import { MemoryRouter } from 'react-router';
import { t } from '../../../../src/copy/index.ts';
import { FleetPage } from '../../../../src/features/fleet/FleetPage.tsx';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';

describePageStates({
  name: 'fleet policy panel',
  Page: () => (
    <MemoryRouter>
      <FleetPage />
    </MemoryRouter>
  ),
  title: pageTitle('fleet'),
  region: t('fleetPolicy.regionLabel'),
  emptyTitle: t('fleetPolicy.empty.title'),
  errorTitle: t('fleetPolicy.errorTitle'),
  content: 'listitem',
});
