/**
 * The Forks tab in the Code tab's side bar (A5.7, A5.13). Dormant until the server's contract endpoints for it land
 * (docs/openapi.json is the integrator's): the tab shows once `forksServed()` answers true, and a source is provided from the api.
 */
import type { CodePanel } from '../../panels/registry.ts';
import { LazyWorkTogetherView } from './lazy.ts';
import { forksServed } from './served.ts';

export const panel: CodePanel = {
  id: 'forks',
  slot: 'sidebar',
  order: 48,
  icon: 'agent',
  label: (t) => t('code.forks.label'),
  available: ({ backend }) => forksServed() && backend.kind === 'server',
  Panel: LazyWorkTogetherView,
};
