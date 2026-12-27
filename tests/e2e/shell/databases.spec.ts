/** The databases page: route × {loading, empty, error, populated} × {light, dark}, axe and the data-ui check. */
import { describeRouteStates } from './route-states.ts';
import { en } from './support.ts';

describeRouteStates({
  id: 'databases',
  title: en.shell.routes.databases,
  region: en.databases.regionLabel,
  emptyText: en.databases.empty.title,
  errorTitle: en.databases.errorTitle,
  populatedRole: 'listitem',
});
