/** The fleet page: route × {loading, empty, error, populated} × {light, dark}, axe and the data-ui check. */
import { describeRouteStates } from './route-states.ts';
import { en } from './support.ts';

describeRouteStates({
  id: 'fleet',
  title: en.shell.routes.fleet,
  region: en.fleet.regionLabel,
  emptyText: en.fleet.empty.title,
  errorTitle: en.fleet.errorTitle,
  populatedRole: 'listitem',
});
