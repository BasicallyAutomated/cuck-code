/** The Starters tab (A5.8). Dormant like the Forks tab until the server's contract endpoints land. */
import type { CodePanel } from '../../panels/registry.ts';
import { LazyStartersView } from './lazy.ts';
import { startersServed } from './served.ts';

export const panel: CodePanel = {
  id: 'starters',
  slot: 'sidebar',
  order: 49,
  icon: 'archive',
  label: (t) => t('code.starters.label'),
  available: ({ backend }) => startersServed() && backend.kind === 'server',
  Panel: LazyStartersView,
};
