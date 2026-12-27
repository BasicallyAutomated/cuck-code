/**
 * The fleet page's policy section (A3.15-A3.17): its own region in all four states, light and dark, desktop and phone
 * (axe and the data-ui check included), through the shared matrix.
 */
import { describeRouteStates } from './route-states.ts';
import { en } from './support.ts';

describeRouteStates({
  id: 'fleet',
  title: en.shell.routes.fleet,
  region: en.fleetPolicy.regionLabel,
  emptyText: en.fleetPolicy.empty.title,
  errorTitle: en.fleetPolicy.errorTitle,
  populatedRole: 'listitem',
});
